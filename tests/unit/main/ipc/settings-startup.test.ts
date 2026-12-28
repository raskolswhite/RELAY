import { describe, expect, it, vi } from 'vitest'
import type { AppSettings } from '../../../../src/shared/types/domain'
import {
  applyLoginItemSettings,
  makePortableSettingsSafe,
  updateSettingsWithLoginItemVerification,
  type LoginItemSettingsAdapter
} from '../../../../src/main/ipc/settings.ipc'

function makeSettingsStore(initial: Partial<AppSettings> = { launchAtLogin: false }) {
  let current = { ...initial } as AppSettings
  return {
    getAll: () => current,
    update: vi.fn((patch: Partial<AppSettings>) => {
      current = { ...current, ...patch }
      return current
    })
  }
}

function makeLoginItems(initial = false) {
  let actual = initial
  const setLoginItemSettings = vi.fn(({ openAtLogin }: { openAtLogin: boolean }) => {
    actual = openAtLogin
  })
  const getLoginItemSettings = vi.fn(() => ({ openAtLogin: actual }))
  const adapter: LoginItemSettingsAdapter = { setLoginItemSettings, getLoginItemSettings }
  return { adapter, setLoginItemSettings, getLoginItemSettings }
}

describe('launch at sign-in settings', () => {
  it('omits device credentials and network opt-ins from portable settings', () => {
    const portable = makePortableSettingsSafe({
      apiEnabled: true,
      apiToken: 'a'.repeat(64),
      webhookEnabled: true
    } as AppSettings)

    expect(portable).toMatchObject({ apiEnabled: false, apiToken: null, webhookEnabled: false })
  })

  it('applies and reads back the Windows login item before saving the preference', () => {
    const settings = makeSettingsStore()
    const loginItems = makeLoginItems()

    const result = updateSettingsWithLoginItemVerification(
      settings,
      { launchAtLogin: true },
      loginItems.adapter
    )

    expect(result.launchAtLogin).toBe(true)
    expect(settings.update).toHaveBeenCalledWith({ launchAtLogin: true })
    expect(loginItems.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true, args: ['--hidden'] })
    expect(loginItems.getLoginItemSettings).toHaveBeenCalledWith({ args: ['--hidden'] })
  })

  it('returns an actionable error and keeps the saved preference when read-back disagrees', () => {
    const settings = makeSettingsStore()
    const loginItems = makeLoginItems()
    loginItems.setLoginItemSettings.mockImplementation(() => undefined)

    expect(() => updateSettingsWithLoginItemVerification(
      settings,
      { launchAtLogin: true },
      loginItems.adapter
    )).toThrow(/Could not update sign-in startup.*reported disabled.*previous preference was kept/i)

    expect(settings.getAll().launchAtLogin).toBe(false)
    expect(settings.update).not.toHaveBeenCalled()
    expect(loginItems.setLoginItemSettings).toHaveBeenCalledTimes(2)
    expect(loginItems.setLoginItemSettings).toHaveBeenLastCalledWith({ openAtLogin: false, args: ['--hidden'] })
  })

  it('reports when the previous OS setting cannot be restored', () => {
    const settings = makeSettingsStore()
    const loginItems = makeLoginItems()
    loginItems.setLoginItemSettings.mockImplementation(({ openAtLogin }) => {
      if (openAtLogin === false) throw new Error('Access denied')
    })

    expect(() => updateSettingsWithLoginItemVerification(
      settings,
      { launchAtLogin: true },
      loginItems.adapter
    )).toThrow(/previous startup setting could not be restored: Access denied/i)
    expect(settings.getAll().launchAtLogin).toBe(false)
  })

  it('does not call the OS login-item API for unrelated settings', () => {
    const settings = makeSettingsStore()
    const loginItems = makeLoginItems()

    updateSettingsWithLoginItemVerification(settings, { notifyOnFire: false }, loginItems.adapter)

    expect(settings.getAll().notifyOnFire).toBe(false)
    expect(loginItems.setLoginItemSettings).not.toHaveBeenCalled()
    expect(loginItems.getLoginItemSettings).not.toHaveBeenCalled()
  })

  it('exposes the read-back check as a reusable startup operation', () => {
    const loginItems = makeLoginItems()

    applyLoginItemSettings(loginItems.adapter, true)

    expect(loginItems.setLoginItemSettings).toHaveBeenCalledTimes(1)
    expect(loginItems.getLoginItemSettings).toHaveBeenCalledTimes(1)
  })
})
