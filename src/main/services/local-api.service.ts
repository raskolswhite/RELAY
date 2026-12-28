import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { Engine } from './engine.service'
import type { RuleRepository, SettingsRepository, ActivityRepository } from './repositories.service'

export const LOCAL_API_HOST = '127.0.0.1'
export const LOCAL_API_PORT = 47831

/** Authenticated API bound to IPv4 loopback only. It has no CORS or arbitrary proxy routes. */
export class LocalApiService {
  private server: Server | null = null
  private activeToken: string | null = null

  constructor(
    private readonly rules: RuleRepository,
    private readonly settings: SettingsRepository,
    private readonly engine: Engine,
    private readonly activity: ActivityRepository,
    private readonly port = LOCAL_API_PORT
  ) {}

  get listeningPort(): number | null {
    const address = this.server?.address()
    return address && typeof address === 'object' ? address.port : null
  }

  async sync(enabled: boolean): Promise<void> {
    if (!enabled) { await this.stop(); return }
    let token = this.settings.getAll().apiToken
    if (!token) token = this.settings.update({ apiToken: randomBytes(32).toString('hex') }).apiToken
    if (!token) throw new Error('Could not create an API token')
    if (this.server?.listening && this.activeToken === token) return
    if (this.server) await this.stop()
    const server = createServer((request, response) => {
      void this.handle(request, response, token!).catch((error) => {
        if (!response.headersSent) this.send(response, 500, { error: 'Local API request failed' })
        this.activity.log({ event: 'system', result: 'failed', message: `Local API request failed: ${error instanceof Error ? error.message : String(error)}` })
      })
    })
    this.server = server
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(this.port, LOCAL_API_HOST, () => { server.removeListener('error', reject); resolve() })
      })
      this.activeToken = token
      this.activity.log({ event: 'system', result: 'info', message: `Local API enabled at http://${LOCAL_API_HOST}:${this.listeningPort ?? this.port}; token authentication is required.` })
    } catch (error) {
      this.server = null
      this.activeToken = null
      server.close()
      throw error
    }
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    this.activeToken = null
    if (!server?.listening) return
    server.closeIdleConnections?.()
    server.closeAllConnections?.()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  private async handle(request: IncomingMessage, response: ServerResponse, token: string): Promise<void> {
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    response.setHeader('Cache-Control', 'no-store')
    const remote = request.socket.remoteAddress
    if (remote !== '127.0.0.1' && remote !== '::ffff:127.0.0.1') { this.send(response, 403, { error: 'Loopback access only' }); return }
    if (!constantTimeTokenMatch(request.headers.authorization, token)) { this.send(response, 401, { error: 'Bearer token required' }); return }

    let url: URL
    try { url = new URL(request.url ?? '/', `http://${LOCAL_API_HOST}:${this.port}`) }
    catch { this.send(response, 400, { error: 'Invalid request path' }); return }
    if (request.method === 'GET' && url.pathname === '/v1/rules') {
      this.send(response, 200, { rules: this.rules.list().map((rule) => ({ id: rule.id, name: rule.name, enabled: rule.enabled, status: rule.status, trigger: rule.trigger })) })
      return
    }
    const match = /^\/v1\/rules\/([0-9a-f-]{36})$/.exec(url.pathname)
    if (match && request.method === 'GET') {
      const rule = this.rules.get(match[1])
      if (!rule) { this.send(response, 404, { error: 'Rule not found' }); return }
      this.send(response, 200, { rule })
      return
    }
    const runMatch = /^\/v1\/rules\/([0-9a-f-]{36})\/run$/.exec(url.pathname)
    if (runMatch && request.method === 'POST') {
      const rule = this.rules.get(runMatch[1])
      if (!rule) { this.send(response, 404, { error: 'Rule not found' }); return }
      if (!rule.enabled) { this.send(response, 409, { error: 'Enable the rule in Relay before running it through the API' }); return }
      const success = await this.engine.getRunner().run(rule, 'Manual run from the authenticated local API')
      this.send(response, success ? 200 : 409, { success })
      return
    }
    this.send(response, 404, { error: 'Route not found' })
  }

  private send(response: ServerResponse, status: number, body: unknown): void {
    response.statusCode = status
    response.end(JSON.stringify(body))
  }
}

function constantTimeTokenMatch(header: string | string[] | undefined, expected: string): boolean {
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false
  const supplied = Buffer.from(header.slice(7))
  const known = Buffer.from(expected)
  return supplied.length === known.length && timingSafeEqual(supplied, known)
}
