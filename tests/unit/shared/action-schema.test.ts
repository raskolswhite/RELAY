import { describe, expect, it } from 'vitest'
import { ActionSchema } from '../../../src/shared/ipc/schemas'

describe('Phase E action schemas', () => {
  it('accepts a default Recycle Bin temp cleanup action without a caller-supplied path', () => {
    expect(ActionSchema.safeParse({ type: 'fileWebAction', operation: 'clearTemp' }).success).toBe(true)
  })

  it('keeps keyboard input off by default and requires explicit opt-in', () => {
    const parsed = ActionSchema.safeParse({ type: 'promptAction', operation: 'message', text: 'Ready?' })
    expect(parsed.success).toBe(true)
    if (parsed.success && parsed.data.type === 'promptAction') expect(parsed.data.inputEnabled).toBe(false)
    expect(ActionSchema.safeParse({ type: 'promptAction', operation: 'typeText', text: 'Hello' }).success).toBe(false)
    expect(ActionSchema.safeParse({ type: 'promptAction', operation: 'typeText', text: 'Hello', inputEnabled: true }).success).toBe(true)
  })

  it('validates process priority and prevents affinity masks beyond supported core indexes', () => {
    expect(ActionSchema.safeParse({ type: 'processAction', operation: 'setPriority', exeName: 'game.exe', priority: 'high' }).success).toBe(true)
    expect(ActionSchema.safeParse({ type: 'processAction', operation: 'setCpuAffinity', exeName: 'game.exe', cpuCores: [64] }).success).toBe(false)
  })

  it('requires a safe HTTPS webhook endpoint and request body', () => {
    expect(ActionSchema.safeParse({ type: 'fileWebAction', operation: 'webhook', sourcePath: 'https://hooks.example.test/relay', text: 'payload' }).success).toBe(true)
    expect(ActionSchema.safeParse({ type: 'fileWebAction', operation: 'webhook', sourcePath: 'http://hooks.example.test/relay', text: 'payload' }).success).toBe(false)
    expect(ActionSchema.safeParse({ type: 'fileWebAction', operation: 'webhook', sourcePath: 'https://user:secret@hooks.example.test/relay', text: 'payload' }).success).toBe(false)
    expect(ActionSchema.safeParse({ type: 'fileWebAction', operation: 'webhook', sourcePath: 'https://hooks.example.test/relay' }).success).toBe(false)
  })

  it('keeps the local API and webhook permissions disabled in the settings defaults', async () => {
    const { SettingsSchema } = await import('../../../src/shared/ipc/schemas')
    expect(SettingsSchema.shape.apiEnabled.parse(undefined)).toBe(false)
    expect(SettingsSchema.shape.apiToken.parse(undefined)).toBeNull()
    expect(SettingsSchema.shape.webhookEnabled.parse(undefined)).toBe(false)
    expect(SettingsSchema.shape.language.parse(undefined)).toBe('en')
  })

  it('normalizes nested actions and rejects a flow tree deeper than eight levels', () => {
    let action: unknown = { type: 'notify', text: 'nested' }
    for (let depth = 0; depth < 9; depth++) action = { type: 'flowAction', operation: 'repeat', repeatCount: 1, thenActions: [action] }
    expect(ActionSchema.safeParse(action).success).toBe(false)

    const valid = ActionSchema.safeParse({
      type: 'flowAction', operation: 'ifElse',
      conditions: [{ type: 'wifi', connected: true }],
      thenActions: [{ type: 'notify', text: 'connected' }]
    })
    expect(valid.success).toBe(true)
  })
})
