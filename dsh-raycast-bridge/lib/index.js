// @ts-check
import { randomUUID } from 'node:crypto'

export const name = 'dsh-raycast-bridge'
export const inject = ['webServer', 'sessionController', 'workspaceRegistry']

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

/**
 * 跨域预检与通用头设置
 * @param {import('node:http').ServerResponse} res
 */
function sendCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
}

/**
 * 读取请求 body JSON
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
 * 分析单个 session event 或 records 推导当前/最新状态
 * @param {any[]} events
 * @param {boolean} isRunning
 * @returns {{ stateKind: 'generating' | 'writing' | 'searching' | 'executing' | 'idle' | 'unknown'; detail: string }}
 */
function deriveAgentStatus(events, isRunning) {
  if (!isRunning && (!events || events.length === 0)) {
    return { stateKind: 'idle', detail: '已完成 / 等待输入' }
  }

  // 倒序寻找最近的执行状态事件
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
          detail: cmd ? `执行命令: ${cmd.slice(0, 80)}` : '正在执行 bash 命令...',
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
        const query = input.query || input.queries?.[0] || input.pattern || input.question || ''
        return {
          stateKind: 'searching',
          detail: query ? `检索/搜索: ${String(query).slice(0, 60)}` : '正在检索资料/代码...',
        }
      }
      return {
        stateKind: 'executing',
        detail: `调用工具: ${toolName}`,
      }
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
 * 从 session events 列表中提取格式化的结构化对话消息
 * @param {any[]} events
 * @returns {Array<{ role: 'user' | 'assistant' | 'tool'; content: string; time?: number; images?: string[] }>}
 */
function extractConversationMessages(events) {
  /** @type {Array<{ role: 'user' | 'assistant' | 'tool'; content: string; time?: number; images?: string[] }>} */
  const messages = []

  for (const ev of events) {
    if (ev.type === 'user/message') {
      const parts = ev.data?.content || []
      let text = ''
      const images = []
      if (Array.isArray(parts)) {
        for (const p of parts) {
          if (p.type === 'text') text += p.text
          if (p.type === 'image') {
            images.push(p.name || '[用户上传图片]')
          }
        }
      } else if (typeof ev.data?.text === 'string') {
        text = ev.data.text
      }
      if (text || images.length > 0) {
        messages.push({ role: 'user', content: text, time: ev.time, images })
      }
    } else if (ev.type === 'assistant/message') {
      const content = ev.data?.message?.content || ev.data?.content
      let text = ''
      if (Array.isArray(content)) {
        for (const p of content) {
          if (p.type === 'text') text += p.text
        }
      } else if (typeof ev.data?.message?.text === 'string') {
        text = ev.data.message.text
      } else if (typeof ev.data?.text === 'string') {
        text = ev.data.text
      }
      if (text) {
        messages.push({ role: 'assistant', content: text, time: ev.time })
      }
    }
  }

  return messages
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  ctx.inject(['webServer', 'sessionController'], (boundCtx) => {
    // 路由统一派发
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

          try {
            // 1. 列出与检索会话 /raycast/sessions
            // 支持参数：
            //   - filterMode: 'week_active' (默认: 一周内活跃 + 未归档) | 'all' (所有会话，包括归档)
            //   - q: 关键词（若提供，同时检索 sessionController.search 匹配内容并补充匹配 snippet）
            if (pathname === '/raycast/sessions' && req.method === 'GET') {
              const filterMode = parsedUrl.searchParams.get('filterMode') || 'week_active'
              const searchQuery = (parsedUrl.searchParams.get('q') || '').trim()

              const listRes = await controller.list({}, new AbortController().signal)
              
              // 取得已归档会话集合
              const archivedSet = new Set(workspaceRegistry?.archivedSessionIds || [])

              // 若有 search query，并行做 DSH 内容全文检索
              /** @type {Map<string, string>} */
              const contentMatchSnippets = new Map()
              if (searchQuery) {
                try {
                  const searchRes = await controller.search({ query: searchQuery }, new AbortController().signal)
                  for (const hit of searchRes.items || []) {
                    contentMatchSnippets.set(hit.sessionId, hit.snippet || '')
                  }
                } catch {
                  // 内容搜索失败时优雅降级，不阻断元数据搜索
                }
              }

              // 取得所有工作区信息，构建 session -> workspace 映射与 cwd -> workspace 映射
              const sessionToWorkspace = new Map()
              const cwdToWorkspace = new Map()

              if (workspaceRegistry?.list) {
                try {
                  const wsList = workspaceRegistry.list()
                  for (const ws of wsList) {
                    if (ws.path) {
                      cwdToWorkspace.set(ws.path, { id: ws.id, title: ws.title, path: ws.path })
                    }
                    for (const sId of ws.sessionIds || []) {
                      sessionToWorkspace.set(sId, { id: ws.id, title: ws.title, path: ws.path })
                    }
                  }
                } catch {
                  // ignore
                }
              }

              const oneWeekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
              const items = []

              for (const item of listRes.items || []) {
                const isArchived = archivedSet.has(item.sessionId)

                // 过滤器 1: 'week_active'（一周内活跃 + 未归档）
                if (filterMode === 'week_active') {
                  if (isArchived) continue
                  if (item.updatedAt && item.updatedAt < oneWeekAgo) continue
                }

                const title =
                  item.projections?.values?.title ||
                  item.sessionId.slice(0, 18)

                // 关联工作区
                const ws =
                  sessionToWorkspace.get(item.sessionId) ||
                  (item.cwd ? cwdToWorkspace.get(item.cwd) : undefined)

                const workspaceTitle = ws?.title || (item.cwd ? item.cwd.split('/').pop() : '未分组')

                // 匹配 snippet (来自内容搜索)
                const contentSnippet = contentMatchSnippets.get(item.sessionId) || null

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
                  matchedSnippet: contentSnippet,
                  dshUrl: `http://127.0.0.1:3080/session/${item.sessionId}`,
                })
              }

              // 按最近更新时间倒序排（保持扁平排序）
              items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify({ ok: true, items }))
              return
            }

            // 2. 获取模型列表 /raycast/models
            if (pathname === '/raycast/models' && req.method === 'GET') {
              const catalog = await controller.modelCatalog()
              const defaultModel = catalog.default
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
              res.end(JSON.stringify({ ok: true, defaultModel, models }))
              return
            }

            // 3. 切换模型 /raycast/select-model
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

            // 4. 会话详情与实时状态 /raycast/session-detail?sessionId=...
            if (pathname === '/raycast/session-detail' && req.method === 'GET') {
              const sessionId = parsedUrl.searchParams.get('sessionId')
              if (!sessionId) {
                res.writeHead(400, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify({ ok: false, error: 'sessionId is required' }))
                return
              }

              // 读取 session state
              const state = await controller.state({ sessionId }, new AbortController().signal)

              // 规范传入 SessionAddress: { kind: 'session', sessionId }
              const eventsPage = await controller.events(
                {
                  address: { kind: 'session', sessionId },
                  maxMessages: 50,
                },
                new AbortController().signal
              )
              const events = eventsPage.records?.map((r) => r.event) || []
              const messages = extractConversationMessages(events)
              const status = deriveAgentStatus(events, state.running)

              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(
                JSON.stringify({
                  ok: true,
                  sessionId,
                  running: state.running,
                  status,
                  messages,
                  dshUrl: `http://127.0.0.1:3080/session/${sessionId}`,
                })
              )
              return
            }

            // 5. 统一发送消息 /raycast/prompt (支持已有 session 或新建 session，支持图片)
            if (pathname === '/raycast/prompt' && req.method === 'POST') {
              const body = await readJsonBody(req)
              let sessionId = body.sessionId
              const promptText = (body.prompt || '').trim()
              const images = body.images || [] // [{ mediaType: 'image/png', data: base64, name?: string }]
              const agentPreset = body.agentPreset || undefined
              const modelSelection = body.modelSelection // { provider, model }

              // 如果没有 sessionId，先新建
              if (!sessionId) {
                const created = await controller.create({ agentPreset })
                sessionId = created.sessionId
              }

              // 如果指定了模型，先切换模型
              if (modelSelection?.provider && modelSelection?.model) {
                try {
                  await controller.selectModel({
                    sessionId,
                    provider: modelSelection.provider,
                    model: modelSelection.model,
                  })
                } catch (e) {
                  // 容错处理：不阻断主流程
                }
              }

              /** @type {any[]} */
              const content = []
              if (promptText) {
                content.push({ type: 'text', text: promptText })
              }
              for (const img of images) {
                if (img.data) {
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

              const requestId = `req-${randomUUID()}`
              await controller.prompt(
                {
                  sessionId,
                  requestId,
                  mode: 'queue',
                  content,
                },
                new AbortController().signal
              )

              // 立即返回 sessionId，后续 Raycast 通过轮询获取 status 与 reply
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(
                JSON.stringify({
                  ok: true,
                  sessionId,
                  dshUrl: `http://127.0.0.1:3080/session/${sessionId}`,
                })
              )
              return
            }

            // 保持兼容旧的 /raycast/new-chat（供快速测试或旧版本使用）
            if (pathname === '/raycast/new-chat' && req.method === 'POST') {
              const parsed = await readJsonBody(req)
              const promptText = (parsed.prompt || '').trim()
              const agentPreset = parsed.agentPreset || undefined
              const timeoutMs = parsed.timeoutMs || 45000

              const createResult = await controller.create({ agentPreset })
              const sessionId = createResult.sessionId

              const requestId = `req-${randomUUID()}`
              await controller.prompt(
                {
                  sessionId,
                  requestId,
                  mode: 'queue',
                  content: [{ type: 'text', text: promptText }],
                },
                new AbortController().signal
              )

              const waitResult = await controller.wait(
                {
                  sessionId,
                  timeoutMs,
                  maxMessages: 5,
                },
                new AbortController().signal
              )

              const records = waitResult.output?.records || []
              let replyText = ''
              for (const rec of records) {
                const event = rec.event
                if (event?.type === 'assistant/message') {
                  const data = /** @type {any} */ (event.data)
                  const content = data?.message?.content || data?.content
                  if (Array.isArray(content)) {
                    for (const part of content) {
                      if (part.type === 'text' && typeof part.text === 'string') {
                        replyText += part.text
                      }
                    }
                  } else if (typeof data?.message?.text === 'string') {
                    replyText += data.message.text
                  } else if (typeof data?.text === 'string') {
                    replyText += data.text
                  }
                }
              }

              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(
                JSON.stringify({
                  ok: true,
                  sessionId,
                  reason: waitResult.reason,
                  reply:
                    replyText ||
                    (waitResult.reason === 'timeout'
                      ? '（正在思考或执行中，请在 DSH 窗口查看进度）'
                      : '（已收到，无文本返回）'),
                  dshUrl: `http://127.0.0.1:3080/session/${sessionId}`,
                })
              )
              return
            }

            // 404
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
