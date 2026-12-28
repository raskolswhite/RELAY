import { describe, expect, it } from 'vitest'
import { parseExternalRuleRequest } from '../../../../src/main/utils/external-trigger'

describe('external rule trigger parsing', () => {
  it('parses a CLI rule name from the Electron argument vector', () => {
    expect(parseExternalRuleRequest(['C:\\Program Files\\Relay.exe', 'run', 'Deep Focus'])).toEqual({ kind: 'name', value: 'Deep Focus' })
  })

  it('parses stable rule IDs for Windows shortcuts', () => {
    expect(parseExternalRuleRequest(['Relay.exe', 'run', '--id', 'ba850ce3-8ca0-4a33-bcca-c100f5a7e901']))
      .toEqual({ kind: 'id', value: 'ba850ce3-8ca0-4a33-bcca-c100f5a7e901' })
  })

  it('parses an encoded relay://run URL', () => {
    expect(parseExternalRuleRequest(['relay://run/Deep%20Focus'])).toEqual({ kind: 'name', value: 'Deep Focus' })
    expect(parseExternalRuleRequest(['relay://run?rule=Deep%20Focus'])).toEqual({ kind: 'name', value: 'Deep Focus' })
  })

  it('ignores launch arguments that do not request a rule', () => {
    expect(parseExternalRuleRequest(['Relay.exe', '--hidden'])).toBeNull()
    expect(parseExternalRuleRequest(['Relay.exe', 'run', '  '])).toBeNull()
    expect(parseExternalRuleRequest(['relay://settings/general'])).toBeNull()
  })
})
