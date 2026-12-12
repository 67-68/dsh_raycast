// @ts-check
import { randomUUID } from 'node:crypto'

export const name = 'dsh-raycast-bridge'
export const inject = ['webServer', 'sessionController']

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
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  ctx.inject(['webServer', 'sessionController'], (boundCtx) => {
    // 注册 /raycast/new-chat 路由
    boundCtx.effect(() => {
      return boundCtx.webServer.register({
        kind: 'exact',
        path: '/raycast/new-chat',
        handler: async (req, res) => {
          // 仅允许本机回环访问
          if (!isLoopbackRequest(req)) {
            res.writeHead(403, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ error: 'Forbidden: loopback access only' }))
            return
          }

          // OPTIONS 预检跨域支持
          if (req.method === 'OPTIONS') {
            res.writeHead(204, {
              'Access-Control-Allow-Origin': '*',
              'Access-Control-Allow-Methods': 'POST, OPTIONS',
              'Access-Control-Allow-Headers': 'Content-Type',
            })
            res.end()
            return
          }

          if (req.method !== 'POST') {
            res.writeHead(405, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ error: 'Method Not Allowed' }))
            return
          }

          // 1. 读取请求体
          let body = ''
          try {
            for await (const chunk of req) {
              body += chunk
            }
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ error: 'Failed to read request body' }))
            return
          }

          let parsed = {}
          try {
            parsed = JSON.parse(body || '{}')
          } catch {
            res.writeHead(400, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ error: 'Invalid JSON body' }))
            return
          }

          const promptText = (parsed.prompt || '').trim()
          if (!promptText) {
            res.writeHead(400, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ error: 'prompt is required' }))
            return
          }

          const agentPreset = parsed.agentPreset || undefined
          const workspaceId = parsed.workspaceId || undefined
          const timeoutMs = parsed.timeoutMs || 45000

          try {
            // 2. 在 DSH 中创建真实会话
            const createResult = await boundCtx.sessionController.create({
              workspaceId,
              agentPreset,
            })
            const sessionId = createResult.sessionId

            // 3. 投递 Prompt 到 Agent
            const requestId = /** @type {any} */ (`req-${randomUUID()}`)
            await boundCtx.sessionController.prompt(
              {
                sessionId,
                requestId,
                mode: 'queue',
                content: [{ type: 'text', text: promptText }],
              },
              new AbortController().signal
            )

            // 4. 等待 Agent 响应或产生输出 (通过 sessionController.wait)
            const waitResult = await boundCtx.sessionController.wait(
              {
                sessionId,
                timeoutMs,
                maxMessages: 5,
              },
              new AbortController().signal
            )

            // 5. 提取助手回复纯文本
            const records = waitResult.output?.records || []
            let replyText = ''

            for (const rec of records) {
              const event = rec.event
              if (event?.type === 'assistant/message') {
                const data = /** @type {any} */ (event.data)
                // DSH 的事件结构为 data.message.content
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

            res.writeHead(200, {
              'Content-Type': 'application/json; charset=utf-8',
              'Access-Control-Allow-Origin': '*',
            })
            res.end(
              JSON.stringify({
                ok: true,
                sessionId,
                reason: waitResult.reason,
                reply: replyText || (waitResult.reason === 'timeout' ? '（正在思考或执行中，请在 DSH 窗口查看进度）' : '（已收到，无文本返回）'),
                dshUrl: `http://127.0.0.1:3080/session/${sessionId}`,
              })
            )
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error)
            res.writeHead(500, {
              'Content-Type': 'application/json',
              'Access-Control-Allow-Origin': '*',
            })
            res.end(JSON.stringify({ ok: false, error: msg }))
          }
        },
      })
    }, 'dsh-raycast-bridge: /raycast/new-chat route')
  })
}
