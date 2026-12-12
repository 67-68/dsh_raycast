// @ts-check
import { randomUUID } from 'node:crypto'

export const name = 'dsh-raycast-bridge'
export const inject = ['webServer', 'sessionController', 'workspaceRegistry']

/** 进程内正文索引：sessionId -> { updatedAt, lower }（只存小写全文，命中后再回读原文取片段） */
const messageIndex = new Map()
/** 命中片段缓存：`${sessionId}\u0000${query}` -> snippet */
const snippetCache = new Map()
/** 索引构建状态 */
let indexState = { started: false, building: false, done: 0, total: 0, at: 0 }
/** 单会话索引文本上限，防止超大会话吃满内存 */
const PER_SESSION_TEXT_CAP = 1_000_000
/** 全局索引字符预算 */
const GLOBAL_TEXT_BUDGET = 200_000_000
/** 已索引字符总量 */
let indexedChars = 0

/**
 * 校验请求是否来自回环地址（保护本机安全性）
 * @param {import('node:http').IncomingMessage} req
 */
function isLoopbackRequest(req) {
  const remote = req.socket?.remoteAddress || ''
  return (
    remote === '127.0.0.1' ||
    remote === '::1' ||
    remote === '::ffff:127.0.0.1' ||
    remote.startsWith('fe80::')
  )
}

/** @param {import('node:http').ServerResponse} res */
function sendCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @returns {Promise<any>}
 */
async function readJsonBody(req) {
  let body = ''
  for await (const chunk of req) {
    body += chunk
  }
  return JSON.parse(body || '{}')
}

/**
 * 从事件里抽取纯文本（user/message 与 assistant/message）
 * @param {any} ev
 * @returns {{ role: 'user' | 'assistant'; text: string } | null}
 */
function textOfEvent(ev) {
  const data = ev?.data
  if (!data) return null
  if (ev.type === 'user/message') {
    const parts = data.content
    if (Array.isArray(parts)) {
      let text = ''
      for (const p of parts) {
        if (p?.type === 'text' && typeof p.text === 'string') text += p.text
      }
      return text ? { role: 'user', text } : null
    }
    if (typeof data.text === 'string') return { role: 'user', text: data.text }
    return null
  }
  if (ev.type === 'assistant/message') {
    const content = data.message?.content ?? data.content
    if (Array.isArray(content)) {
      let text = ''
      for (const p of content) {
        if (p?.type === 'text' && typeof p.text === 'string') text += p.text
      }
      return text ? { role: 'assistant', text } : null
    }
    if (typeof data.message?.text === 'string') return { role: 'assistant', text: data.message.text }
    if (typeof data.text === 'string') return { role: 'assistant', text: data.text }
    return null
  }
  return null
}

/**
 * 为一个会话构建正文索引（走 sessionQuery.filterEvents，不依赖 FTS / SQLite）
 * @param {any} sessionQuery
 * @param {string} sessionId
 * @param {number} updatedAt
 */
async function indexOneSession(sessionQuery, sessionId, updatedAt) {
  const docs = await sessionQuery.filterEvents(sessionId, [
    { kind: 'type', values: ['user/message', 'assistant/message'] },
    { kind: 'surface', values: ['current'] },
  ])
  const pieces = []
  let used = 0
  for (const doc of docs) {
    const text = typeof doc?.text === 'string' ? doc.text : ''
    if (!text) continue
    pieces.push(text.toLowerCase())
    used += text.length
    if (used > PER_SESSION_TEXT_CAP) break
  }
  const lower = pieces.join('\n')
  if (indexedChars + lower.length > GLOBAL_TEXT_BUDGET) return
  const previous = messageIndex.get(sessionId)
  if (previous) indexedChars -= previous.lower.length
  indexedChars += lower.length
  messageIndex.set(sessionId, { updatedAt, lower })
}

/**
 * 命中后回读原文，生成精确片段
 * @param {any} ctx
 * @param {string} sessionId
 * @param {string} query
 * @returns {Promise<string | null>}
 */
async function buildSnippet(ctx, sessionId, query) {
  const sessionQuery = ctx.get('sessionQuery')
  if (!sessionQuery?.filterEvents) return null
  try {
    const docs = await sessionQuery.filterEvents(sessionId, [
      { kind: 'type', values: ['user/message', 'assistant/message'] },
      { kind: 'surface', values: ['current'] },
      { kind: 'text', text: query },
    ])
    const doc = docs[docs.length - 1]
    const text = typeof doc?.text === 'string' ? doc.text : ''
    if (!text) return null
    const at = text.toLowerCase().indexOf(query.toLowerCase())
    const start = Math.max(0, at - 40)
    const end = Math.min(text.length, (at === -1 ? 0 : at) + query.length + 60)
    const head = start > 0 ? '…' : ''
    const tail = end < text.length ? '…' : ''
    return head + text.slice(start, end).replace(/\s+/g, ' ') + tail
  } catch {
    return null
  }
}

/**
 * 增量构建索引（后台进行，不阻塞返回）
 * @param {any} ctx
 * @param {any[]} items
 */
function ensureIndex(ctx, items) {
  if (indexState.building) return
  const sessionQuery = ctx.get('sessionQuery')
  if (!sessionQuery?.filterEvents) return

  const pending = items.filter((item) => {
    const cached = messageIndex.get(item.sessionId)
    return !cached || cached.updatedAt !== item.updatedAt
  })
  if (pending.length === 0) {
    indexState.started = true
    indexState.at = Date.now()
    return
  }

  indexState.building = true
  indexState.total = pending.length
  indexState.done = 0
  indexState.started = true

  void (async () => {
    const concurrency = 4
    let cursor = 0
    const worker = async () => {
      while (cursor < pending.length) {
        const item = pending[cursor++]
        try {
          await indexOneSession(sessionQuery, item.sessionId, item.updatedAt)
        } catch {
          // 单个会话索引失败不影响整体
        }
        indexState.done++
      }
    }
    try {
      await Promise.all(Array.from({ length: concurrency }, worker))
    } finally {
      indexState.building = false
      indexState.at = Date.now()
    }
  })()
}

/**
 * 在索引里做字面匹配（只看是否命中，不取片段）
 * @param {string} sessionId
 * @param {string} query
 * @returns {boolean}
 */
function matchesIndex(sessionId, query) {
  const entry = messageIndex.get(sessionId)
  if (!entry) return false
  return entry.lower.includes(query.toLowerCase())
}

/**
 * 分析事件推导 Agent 状态
 * @param {any[]} events
 * @param {boolean} isRunning
 */
function deriveAgentStatus(events, isRunning) {
  if (!isRunning && (!events || events.length === 0)) {
    return { stateKind: 'idle', detail: '已完成 / 等待输入' }
  }
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i]
    const type = ev?.type
    if (type === 'turn/end' && !isRunning) {
      return { stateKind: 'idle', detail: '已完成 / 等待输入' }
    }
    if (type === 'tool/call') {
      const toolName = ev.data?.name || ''
      const input = ev.data?.input || {}
      if (toolName === 'bash') {
        const cmd = input.description || input.command || ''
        return {
          stateKind: 'executing',
          detail: cmd ? `执行命令: ${String(cmd).slice(0, 80)}` : '正在执行 bash 命令...',
        }
      }
      if (toolName === 'write' || toolName === 'edit') {
        const file = input.file_path || input.path || ''
        return {
          stateKind: 'writing',
          detail: file ? `写文件: ${file}` : '正在修改/编写文件...',
        }
      }
      if (
        toolName.includes('search') ||
        toolName.includes('fetch') ||
        toolName === 'grep' ||
        toolName === 'glob' ||
        toolName === 'research'
      ) {
        const q = input.query || input.queries?.[0] || input.pattern || input.question || ''
        return {
          stateKind: 'searching',
          detail: q ? `检索/搜索: ${String(q).slice(0, 60)}` : '正在检索资料/代码...',
        }
      }
      return { stateKind: 'executing', detail: `调用工具: ${toolName}` }
    }
    if (type === 'assistant/message' || type === 'assistant/attempt') {
      return {
        stateKind: 'generating',
        detail: isRunning ? '文字生成 / 思考中...' : '已完成输出',
      }
    }
  }
  return isRunning
    ? { stateKind: 'generating', detail: '思考或生成中...' }
    : { stateKind: 'idle', detail: '等待输入' }
}

/**
 * @param {any[]} events
 */
function extractConversationMessages(events) {
  /** @type {Array<{ role: string; content: string; time?: number; images?: string[] }>} */
  const messages = []
  for (const ev of events) {
    const picked = textOfEvent(ev)
    if (ev.type === 'user/message') {
      const parts = ev.data?.content
      const images = []
      if (Array.isArray(parts)) {
        for (const p of parts) {
          if (p?.type === 'image') images.push(p.name || '[图片]')
        }
      }
      if (picked || images.length > 0) {
        messages.push({ role: 'user', content: picked?.text ?? '', time: ev.time, images })
      }
    } else if (picked) {
      messages.push({ role: 'assistant', content: picked.text, time: ev.time })
    }
  }
  return messages
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  ctx.inject(['webServer', 'sessionController'], (boundCtx) => {
    boundCtx.effect(() => {
      return boundCtx.webServer.register({
        kind: 'prefix',
        path: '/raycast',
        handler: async (req, res) => {
          sendCors(res)

          if (req.method === 'OPTIONS') {
            res.writeHead(204)
            res.end()
            return
          }
          if (!isLoopbackRequest(req)) {
            res.writeHead(403, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ ok: false, error: 'Forbidden: loopback access only' }))
            return
          }

          const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1:3080')
          const pathname = parsedUrl.pathname
          const controller = boundCtx.sessionController
          const workspaceRegistry = ctx.get('workspaceRegistry')
          const host = req.headers.host || '127.0.0.1:3080'
          const baseUrl = `http://${host}`

          try {
            // ---------- 会话列表 / 检索 ----------
            if (pathname === '/raycast/sessions' && req.method === 'GET') {
              const filterMode = parsedUrl.searchParams.get('filterMode') || 'week_active'
              const searchQuery = (parsedUrl.searchParams.get('q') || '').trim()

              const listRes = await controller.list({}, new AbortController().signal)
              const archivedSet = new Set(workspaceRegistry?.archivedSessionIds || [])

              // 工作区映射
              const sessionToWorkspace = new Map()
              const cwdToWorkspace = new Map()
              if (workspaceRegistry?.list) {
                try {
                  for (const ws of workspaceRegistry.list()) {
                    if (ws.path) cwdToWorkspace.set(ws.path, { id: ws.id, title: ws.title })
                    for (const sId of ws.sessionIds || []) {
                      sessionToWorkspace.set(sId, { id: ws.id, title: ws.title })
                    }
                  }
                } catch {
                  // ignore
                }
              }

              // 依据筛选模式过滤
              const oneWeekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
              const visible = []
              for (const item of listRes.items || []) {
                const isArchived = archivedSet.has(item.sessionId)
                // 归档过滤：week_active 模式始终排除归档；all 模式包含
                if (filterMode !== 'all' && isArchived) continue
                // 时间窗口只在「无搜索词」时生效：一旦输入关键词，就在全部历史中检索
                if (!searchQuery && filterMode !== 'all' && item.updatedAt && item.updatedAt < oneWeekAgo) {
                  continue
                }
                visible.push({ item, isArchived })
              }

              // 触发增量索引（后台）
              if (searchQuery) {
                ensureIndex(ctx, visible.map((v) => v.item))
              }

              // 先判定内容命中，再只为命中项回读原文取片段（数量通常很少）
              const matchedIds = new Set()
              if (searchQuery) {
                for (const { item } of visible) {
                  if (matchesIndex(item.sessionId, searchQuery)) matchedIds.add(item.sessionId)
                }
              }
              /** @type {Map<string, string | null>} */
              const snippets = new Map()
              for (const id of matchedIds) {
                const key = `${id}\u0000${searchQuery}`
                if (snippetCache.has(key)) {
                  snippets.set(id, snippetCache.get(key) ?? null)
                  continue
                }
                const snip = await buildSnippet(ctx, id, searchQuery)
                if (snippetCache.size > 500) snippetCache.clear()
                snippetCache.set(key, snip)
                snippets.set(id, snip)
              }

              const items = []
              for (const { item, isArchived } of visible) {
                const title = item.projections?.values?.title || item.sessionId.slice(0, 18)
                const ws =
                  sessionToWorkspace.get(item.sessionId) ||
                  (item.cwd ? cwdToWorkspace.get(item.cwd) : undefined)
                const workspaceTitle = ws?.title || (item.cwd ? item.cwd.split('/').pop() : '未分组')

                const snippet = searchQuery ? (snippets.get(item.sessionId) ?? null) : null

                items.push({
                  sessionId: item.sessionId,
                  title: String(title),
                  updatedAt: item.updatedAt,
                  running: item.running,
                  blank: item.blank,
                  isArchived,
                  cwd: item.cwd,
                  workspaceId: ws?.id || null,
                  workspaceTitle,
                  matchedSnippet: snippet,
                  matched: matchedIds.has(item.sessionId),
                  dshUrl: baseUrl,
                })
              }

              // 有搜索词时，命中内容的排前面；其余按时间倒序
              items.sort((a, b) => {
                const am = a.matched ? 1 : 0
                const bm = b.matched ? 1 : 0
                if (am !== bm) return bm - am
                return (b.updatedAt || 0) - (a.updatedAt || 0)
              })

              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(
                JSON.stringify({
                  ok: true,
                  items,
                  indexing: indexState.building,
                  indexed: messageIndex.size,
                })
              )
              return
            }

            // ---------- 模型列表 ----------
            if (pathname === '/raycast/models' && req.method === 'GET') {
              const catalog = await controller.modelCatalog()
              const models = []
              for (const group of catalog.groups || []) {
                for (const m of group.models || []) {
                  models.push({
                    provider: group.id,
                    providerName: group.name,
                    model: m.id,
                    modelName: m.name || m.id,
                    description: m.description,
                  })
                }
              }
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify({ ok: true, defaultModel: catalog.default, models }))
              return
            }

            // ---------- 切换模型 ----------
            if (pathname === '/raycast/select-model' && req.method === 'POST') {
              const { sessionId, provider, model, reasoningEffort } = await readJsonBody(req)
              if (!sessionId || !provider || !model) {
                res.writeHead(400, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify({ ok: false, error: 'sessionId, provider and model are required' }))
                return
              }
              const selectResult = await controller.selectModel({
                sessionId,
                provider,
                model,
                reasoningEffort,
              })
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify({ ok: true, selected: selectResult.selected }))
              return
            }

            // ---------- 会话详情与实时状态 ----------
            if (pathname === '/raycast/session-detail' && req.method === 'GET') {
              const sessionId = parsedUrl.searchParams.get('sessionId')
              if (!sessionId) {
                res.writeHead(400, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify({ ok: false, error: 'sessionId is required' }))
                return
              }
              const state = await controller.state({ sessionId }, new AbortController().signal)
              const eventsPage = await controller.events(
                { address: { kind: 'session', sessionId }, maxMessages: 50 },
                new AbortController().signal
              )
              const events = (eventsPage.records || []).map((r) => r.event)
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(
                JSON.stringify({
                  ok: true,
                  sessionId,
                  running: state.running,
                  status: deriveAgentStatus(events, state.running),
                  messages: extractConversationMessages(events),
                  dshUrl: baseUrl,
                })
              )
              return
            }

            // ---------- 发送消息 ----------
            if (pathname === '/raycast/prompt' && req.method === 'POST') {
              const body = await readJsonBody(req)
              let sessionId = body.sessionId
              const promptText = (body.prompt || '').trim()
              const images = body.images || []
              const agentPreset = body.agentPreset || undefined
              const modelSelection = body.modelSelection

              if (!sessionId) {
                const created = await controller.create({ agentPreset })
                sessionId = created.sessionId
              }

              if (modelSelection?.provider && modelSelection?.model) {
                try {
                  await controller.selectModel({
                    sessionId,
                    provider: modelSelection.provider,
                    model: modelSelection.model,
                  })
                } catch {
                  // 不阻断主流程
                }
              }

              const content = []
              if (promptText) content.push({ type: 'text', text: promptText })
              for (const img of images) {
                if (img?.data) {
                  content.push({
                    type: 'image',
                    mediaType: img.mediaType || 'image/png',
                    data: img.data,
                    name: img.name || 'image.png',
                  })
                }
              }
              if (content.length === 0) {
                res.writeHead(400, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify({ ok: false, error: 'prompt or images required' }))
                return
              }

              await controller.prompt(
                { sessionId, requestId: `req-${randomUUID()}`, mode: 'queue', content },
                new AbortController().signal
              )
              // 让下次检索重建该会话索引
              messageIndex.delete(sessionId)

              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify({ ok: true, sessionId, dshUrl: baseUrl }))
              return
            }

            res.writeHead(404, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ ok: false, error: `Route not found: ${pathname}` }))
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error)
            res.writeHead(500, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ ok: false, error: msg }))
          }
        },
      })
    }, 'dsh-raycast-bridge: /raycast/* routes')
  })
}
