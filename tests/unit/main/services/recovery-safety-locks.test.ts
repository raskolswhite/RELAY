import { describe, expect, it } from 'vitest'
import { ActionTargetLocks } from '../../../../src/main/services/action-locks.service'
import { findRuleConflicts } from '../../../../src/main/services/conflicts.service'
import { executeElevatedRequest, ElevationRequestSchema, parseElevatedCommandResult } from '../../../../src/main/services/elevation-helper.service'
import { isProtectedTarget, summarizePermissions } from '../../../../src/main/services/safety.service'
import { currentBootId, processArguments } from '../../../../src/main/services/recovery.service'
import type { RuleAction, RuleRow } from '../../../../src/shared/types/domain'

function rule(id: string, actions: RuleAction[], onCloseActions: RuleAction[] = []): RuleRow {
  return {
    schema_version: 6,
    id,
    name: `Rule ${id}`,
    enabled: true,
    status: 'ok',
    trigger: { type: 'appOpens', exeName: `${id}.exe` },
    actions,
    undo_when_closed: false,
    reverse_close_mode: 'graceful',
    close_even_if_not_started: false,
    on_close_actions: onCloseActions,
    run_if_already_open: false,
    approval_mode: 'automatic',
    priority: 0,
    notification_override: null,
    source: 'manual',
    source_ref: null,
    folder_id: null,
    tags: [],
    icon: null,
    color: null,
    pinned: false,
    sort_order: 0,
    consecutive_failures: 0,
    enabled_at: null,
    active_since: null,
    last_fired_at: null,
    created_at: 0,
    updated_at: 0,
    deleted_at: null
  }
}

describe('engine safety foundations', () => {
  it('warns when another rule acts on the same target, including its close actions', () => {
    const existing = rule('existing', [], [{ type: 'closeApp', exeName: 'browser.exe', mode: 'graceful', runAsAdmin: false }])
    const candidate = rule('candidate', [{ type: 'startApp', exePath: 'C:\\Apps\\browser.exe', windowMode: 'normal', runAsAdmin: false }])

    expect(findRuleConflicts({ id: candidate.id, actions: candidate.actions }, [existing])).toEqual([
      { ruleId: existing.id, ruleName: existing.name, target: 'browser.exe' }
    ])
  })

  it('serializes target operations and grants higher-priority waiters first', async () => {
    const locks = new ActionTargetLocks()
    const order: string[] = []
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
    const first = locks.run('app:editor.exe', 0, async () => {
      order.push('first')
      await firstGate
    })
    await Promise.resolve()
    const low = locks.run('app:editor.exe', -1, async () => { order.push('low') })
    const high = locks.run('app:editor.exe', 10, async () => { order.push('high') })
    releaseFirst()
    await Promise.all([first, low, high])
    expect(order).toEqual(['first', 'high', 'low'])
  })

  it('protects Relay, Explorer, security tools, and System32 executables', () => {
    expect(isProtectedTarget('explorer.exe')).toBe(true)
    expect(isProtectedTarget('MsMpEng.exe')).toBe(true)
    expect(isProtectedTarget('vendor-helper.exe', 'C:\\Windows\\System32\\vendor-helper.exe')).toBe(true)
    expect(isProtectedTarget('editor.exe', 'C:\\Apps\\editor.exe', 'C:\\Apps\\Relay.exe')).toBe(false)
  })

  it('summarizes the effects a rule can perform', () => {
    expect(summarizePermissions([
      { type: 'closeApp', exeName: 'game.exe', mode: 'force', runAsAdmin: true },
      { type: 'startApp', exePath: 'C:\\Apps\\chat.exe', windowMode: 'normal', runAsAdmin: false },
      { type: 'runCommand', exePath: 'C:\\Tools\\sync.exe', args: [], windowMode: 'hidden', runAsAdmin: false },
      { type: 'notify', text: 'done' }
    ])).toEqual([
      'Closes 1 app: game.exe',
      'Starts 1 app: chat.exe',
      'Runs 1 program: sync.exe',
      'Requests administrator access: Closes game.exe',
      'Shows 1 notification'
    ])
  })

  it('labels webhook permission summaries as network use and names the host', () => {
    expect(summarizePermissions([{ type: 'fileWebAction', operation: 'webhook', sourcePath: 'https://hooks.example.test/relay', text: '{}', method: 'POST' }]))
      .toContain('Uses network: sends webhook requests (POST to hooks.example.test)')
  })

  it('validates administrator operations against the fixed allow-list', async () => {
    const arbitraryScript = { operation: 'powershell', script: 'Remove-Item C:\\Users' }
    expect(ElevationRequestSchema.safeParse(arbitraryScript).success).toBe(false)
    await expect(executeElevatedRequest(arbitraryScript as never, 'not-used.ps1')).resolves.toMatchObject({ ok: false, message: expect.stringContaining('allow-list') })
  })

  it('accepts only bounded radio identifiers for elevated Wi-Fi and Bluetooth changes', () => {
    expect(ElevationRequestSchema.safeParse({ operation: 'setWifi', adapterName: 'Wi-Fi', enabled: false }).success).toBe(true)
    expect(ElevationRequestSchema.safeParse({ operation: 'setBluetooth', instanceId: 'USB\\VID_1234&PID_5678', enabled: true }).success).toBe(true)
    expect(ElevationRequestSchema.safeParse({ operation: 'setWifi', adapterName: 'Wi-Fi\nDisable-NetAdapter -Name *', enabled: false }).success).toBe(false)
    expect(ElevationRequestSchema.safeParse({ operation: 'setBluetooth', instanceId: 'x'.repeat(1025), enabled: true }).success).toBe(false)
  })

  it('preserves elevated command exit status and caps captured output at the Activity limit', () => {
    const output = 'x'.repeat(70_000)
    const result = parseElevatedCommandResult(JSON.stringify({ exitCode: 1, timedOut: false, output, error: 'The elevated command returned exit code 1.' }), 1)
    expect(result).toMatchObject({ ok: false, exitCode: 1, message: 'The elevated command returned exit code 1.' })
    expect(Buffer.byteLength(result?.output ?? '')).toBe(64 * 1024)
    expect(result?.output).toBe('x'.repeat(64 * 1024))
    expect(parseElevatedCommandResult('not json', 0)).toBeNull()
  })

  it('retains a stable boot identifier and extracts process arguments', () => {
    expect(currentBootId()).toBe(currentBootId())
    expect(processArguments('"C:\\Apps\\Editor.exe" "file with spaces.txt" /safe', 'C:\\Apps\\Editor.exe')).toEqual(['file with spaces.txt', '/safe'])
    expect(processArguments('other.exe --flag', 'C:\\Apps\\Editor.exe')).toEqual([])
  })
})
