import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocalApiService } from '../../../../src/main/services/local-api.service'

const TOKEN = 'a'.repeat(64)
const RULE_ID = '123e4567-e89b-42d3-a456-426614174000'

function makeService() {
  const rule = { id: RULE_ID, name: 'Test rule', enabled: false, status: 'ok', trigger: { type: 'manual' }, actions: [] }
  const settingsState = { apiToken: TOKEN }
  const rules = {
    list: vi.fn(() => [rule]),
    get: vi.fn((id: string) => id === rule.id ? rule : null)
  }
  const settings = {
    getAll: vi.fn(() => settingsState),
    update: vi.fn((patch: { apiToken: string }) => Object.assign(settingsState, patch))
  }
  const run = vi.fn(async () => true)
  const engine = { getRunner: () => ({ run }) }
  const activity = { log: vi.fn() }
  const service = new LocalApiService(rules as never, settings as never, engine as never, activity as never, 0)
  return { service, rule, settingsState, rules, run, activity }
}

async function apiRequest(port: number, route: string, options: RequestInit = {}): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}${route}`, options)
}

describe('opt-in loopback API', () => {
  const active: LocalApiService[] = []
  afterEach(async () => { await Promise.all(active.splice(0).map((service) => service.stop())) })

  it('binds only after opt-in, requires a bearer token, and exposes rule inspection routes', async () => {
    const { service } = makeService()
    active.push(service)
    expect(service.listeningPort).toBeNull()

    await service.sync(true)
    const port = service.listeningPort
    expect(port).not.toBeNull()
    const unauthorized = await apiRequest(port!, '/v1/rules')
    expect(unauthorized.status).toBe(401)

    const headers = { Authorization: `Bearer ${TOKEN}` }
    const list = await apiRequest(port!, '/v1/rules', { headers })
    expect(list.status).toBe(200)
    await expect(list.json()).resolves.toMatchObject({ rules: [{ id: RULE_ID, name: 'Test rule', enabled: false }] })

    const detail = await apiRequest(port!, `/v1/rules/${RULE_ID}`, { headers })
    expect(detail.status).toBe(200)
    expect((await detail.json() as { rule: { id: string } }).rule.id).toBe(RULE_ID)

    await service.sync(false)
    expect(service.listeningPort).toBeNull()
  })

  it('refuses disabled rules and runs only enabled rules through the engine', async () => {
    const { service, rule, run } = makeService()
    active.push(service)
    await service.sync(true)
    const port = service.listeningPort!
    const options = { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` } }

    const disabled = await apiRequest(port, `/v1/rules/${RULE_ID}/run`, options)
    expect(disabled.status).toBe(409)
    expect(run).not.toHaveBeenCalled()

    rule.enabled = true
    const enabled = await apiRequest(port, `/v1/rules/${RULE_ID}/run`, options)
    expect(enabled.status).toBe(200)
    expect(run).toHaveBeenCalledWith(rule, 'Manual run from the authenticated local API')
  })

  it('rebinds with a rotated token and rejects the previous token immediately', async () => {
    const { service, settingsState } = makeService()
    active.push(service)
    await service.sync(true)
    const port = service.listeningPort!
    settingsState.apiToken = 'b'.repeat(64)
    await service.sync(true)
    const rotatedPort = service.listeningPort!

    const oldToken = await apiRequest(rotatedPort, '/v1/rules', { headers: { Authorization: `Bearer ${TOKEN}` } })
    const newToken = await apiRequest(rotatedPort, '/v1/rules', { headers: { Authorization: `Bearer ${settingsState.apiToken}` } })
    expect(oldToken.status).toBe(401)
    expect(newToken.status).toBe(200)
    expect(port).not.toBe(rotatedPort)
  })
})
