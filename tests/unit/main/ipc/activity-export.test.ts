import { describe, expect, it } from 'vitest'
import { activityEntriesToCsv } from '../../../../src/main/ipc/activity.ipc'
import type { ActivityEntry } from '../../../../src/shared/types/domain'

describe('Activity CSV export', () => {
  it('includes action output and escapes spreadsheet formulas and CSV quotes', () => {
    const row = {
      id: 1, ts: Date.UTC(2026, 0, 1), rule_id: 'rule-id', rule_name: 'Export rule',
      event: 'action', action_type: 'runCommand', result: 'success', message: '=HYPERLINK("https://bad.example")',
      suggested_fix: null, is_test: false, schema_version: 18, duration_ms: 12,
      output: 'line 1\nline 2', exit_code: 0
    } as ActivityEntry

    const csv = activityEntriesToCsv([row])
    expect(csv).toContain('"Output"')
    expect(csv).toContain(`"'=HYPERLINK(""https://bad.example"")"`)
    expect(csv).toContain('"line 1\nline 2"')
    expect(csv).toContain('"0"')
  })
})
