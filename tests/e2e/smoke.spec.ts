import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { _electron as electron, type ElectronApplication, type Locator, type Page } from 'playwright'
import type { WindowApi } from '../../src/shared/ipc/contract'

/**
 * Smoke test for the built app (run `npm run build` first): the real preload
 * bridge, the shell, first-run onboarding persisted through IPC, routing, and
 * the Sonner toast host styled by the app theme.
 *
 * It launches with a throwaway user-data dir (RELAY_TEST_USER_DATA), so the app
 * gets its own SQLite database and single-instance lock and never touches the
 * developer's real Relay data. The explicit env var is required because Windows
 * resolves userData through the Known Folder API, not the APPDATA env var.
 */
const projectRoot = fileURLToPath(new URL('../..', import.meta.url))
const userDataDir = mkdtempSync(join(tmpdir(), 'relay-smoke-'))

let app: ElectronApplication
let page: Page
const rendererErrors: string[] = []

/** Wait for a locator to appear, then assert it did — Vitest has no Playwright matchers. */
async function expectVisible(locator: Locator, what: string): Promise<void> {
  await locator.waitFor({ state: 'visible' })
  expect(await locator.isVisible(), `${what} should be visible`).toBe(true)
}

describe('Relay desktop shell', () => {
  beforeAll(async () => {
    const appEnv = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined)) as Record<string, string>
    appEnv.RELAY_TEST_USER_DATA = userDataDir
    // The E2E runner uses Electron as Node for the native SQLite test ABI;
    // the desktop-under-test must still launch in normal GUI mode.
    delete appEnv.ELECTRON_RUN_AS_NODE
    app = await electron.launch({
      args: ['--disable-gpu', '.'],
      cwd: projectRoot,
      env: appEnv
    })
    page = await app.firstWindow()
    page.setDefaultTimeout(20_000)
    page.on('pageerror', (error) => rendererErrors.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error') rendererErrors.push(message.text())
    })
    await page.waitForLoadState('domcontentloaded')
  }, 90_000)

  afterAll(async () => {
    await app?.close()
    try {
      rmSync(userDataDir, { recursive: true, force: true })
    } catch {
      // Electron may still hold the database file on Windows; the temp dir is disposable.
    }
  })

  it('exposes the typed preload bridge to the renderer', async () => {
    const bridge = await page.evaluate(() => typeof (window as { api?: unknown }).api)
    expect(bridge, 'window.api should be injected by the preload script').toBe('object')
  })

  it('walks the first-run onboarding tour, advances via real actions, and persists skip/completion through IPC', async () => {
    const dialog = page.getByRole('dialog')
    await expectVisible(dialog, 'welcome onboarding card')
    await expectVisible(page.getByRole('heading', { name: 'Welcome to Relay' }), 'welcome heading')
    await expectVisible(page.getByRole('button', { name: 'Start tour' }), 'start tour button')
    await expectVisible(page.getByRole('button', { name: 'Skip' }), 'skip button')

    await page.getByRole('button', { name: 'Start tour' }).click()
    await expectVisible(page.getByRole('heading', { name: 'Automation engine' }), 'step 1 spotlight')

    await page.getByRole('button', { name: 'Next' }).click()
    await expectVisible(page.getByRole('heading', { name: 'Create a rule' }), 'step 2 spotlight')

    // Real-action advancement: clicking the spotlighted "New rule" button navigates and advances to step 3
    await page.locator('[data-tour="new-rule-action"]').click()
    await expectVisible(page.getByRole('heading', { name: 'Name and preview' }), 'step 3 spotlight after clicking New rule')

    await page.getByRole('button', { name: 'Back' }).click()
    await expectVisible(page.getByRole('heading', { name: 'Create a rule' }), 'back to step 2')

    await page.getByRole('button', { name: 'Skip', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await expectVisible(page.getByRole('heading', { name: 'Dashboard', exact: true }), 'dashboard title')

    // Skipped state was persisted in SQLite, so reloading never re-prompts.
    await page.reload()
    await expectVisible(page.getByRole('heading', { name: 'Dashboard', exact: true }), 'dashboard title after reload')
    expect(await page.getByRole('dialog').count()).toBe(0)
  }, 60_000)

  it('renders the shell with every navigation destination', async () => {
    for (const label of ['Dashboard', 'Rules', 'Templates', 'Activity', 'Imported Files', 'Settings']) {
      await expectVisible(page.getByRole('link', { name: label, exact: true }), `${label} nav link`)
    }
    await expectVisible(page.getByRole('button', { name: /^Notifications/ }), 'notification button')
    // The sidebar action renders as a link (Button asChild), so it has link role.
    await expectVisible(page.getByRole('link', { name: 'Create a new rule' }), 'new-rule action')
  }, 30_000)

  it('routes to a screen from the sidebar', async () => {
    const navigation = page.getByRole('complementary', { name: 'Main navigation' })
    await navigation.getByRole('link', { name: 'Rules', exact: true }).click()
    await expectVisible(page.getByRole('heading', { name: 'Rules', exact: true }), 'rules title')
    await expectVisible(page.getByRole('link', { name: 'New rule', exact: true }), 'new-rule link')
  }, 30_000)

  it('opens the command palette with its shortcut and navigates from a search result', async () => {
    await page.keyboard.press('Control+k')
    const palette = page.getByRole('dialog')
    await expectVisible(palette.getByRole('heading', { name: 'Command palette' }), 'command palette dialog')
    const search = palette.getByRole('combobox', { name: 'Search commands' })
    await search.fill('open settings')
    await search.press('Enter')
    await palette.waitFor({ state: 'detached' })
    await expectVisible(page.getByRole('heading', { name: 'Settings', exact: true }), 'settings opened from the command palette')
  }, 30_000)

  it('saves dashboard widget visibility through settings', async () => {
    const navigation = page.getByRole('complementary', { name: 'Main navigation' })
    await navigation.getByRole('link', { name: 'Dashboard', exact: true }).click()
    await page.getByRole('button', { name: 'Customize' }).click()
    await page.getByRole('button', { name: '✓ Battery' }).click()
    await expectVisible(page.getByRole('button', { name: '+ Battery' }), 'battery widget visibility toggle after save')

    const widgets = await page.evaluate(async () => {
      const api = (window as Window & { api?: WindowApi }).api
      if (!api) throw new Error('The preload bridge is unavailable')
      const result = await api.settingsGet()
      if (!result.ok || !result.data) throw new Error(result.error ?? 'Could not read dashboard settings')
      return result.data.dashboardWidgets
    })
    expect(widgets).not.toContain('battery')

    await page.getByRole('button', { name: '+ Battery' }).click()
    await page.getByRole('button', { name: 'Done' }).click()
  }, 30_000)

  it('previews without effects and requires confirmation from rules, builder, and templates', async () => {
    const ruleName = 'Preview safety check'
    const ruleId = await page.evaluate(async (name) => {
      const api = (window as Window & { api?: WindowApi }).api
      if (!api) throw new Error('The preload bridge is unavailable')
      const result = await api.rulesCreate({
        name,
        enabled: false,
        trigger: { type: 'appOpens', exeName: 'example.exe', exePath: null, displayName: null },
        actions: [{ type: 'notify', text: 'Only after confirmation' }],
        undoWhenClosed: false,
        reverseCloseMode: 'graceful',
        closeEvenIfNotStarted: false,
        onCloseActions: [],
        runIfAlreadyOpen: false
      })
      if (!result.ok || !result.data) throw new Error(result.error ?? 'Could not create the E2E fixture rule')
      return result.data.id
    }, ruleName)

    const navigation = page.getByRole('complementary', { name: 'Main navigation' })
    await navigation.getByRole('link', { name: 'Dashboard', exact: true }).click()
    await navigation.getByRole('link', { name: 'Rules', exact: true }).click()
    await page.getByRole('button', { name: `Preview ${ruleName}` }).click()
    const previewDialog = page.getByRole('dialog')
    await expectVisible(previewDialog.getByRole('heading', { name: 'Preview actions' }), 'rule preview')
    await expectVisible(previewDialog.getByText('This is a simulation. Relay will not run actions, send notifications, or change app state.'), 'no-effect preview notice')
    await expectVisible(previewDialog.getByText('Would show notification: Only after confirmation'), 'simulated notification step')
    await previewDialog.getByRole('button', { name: 'Close', exact: true }).first().click()

    await page.getByRole('button', { name: `Run ${ruleName} for real` }).click()
    const ruleConfirmation = page.getByRole('alertdialog')
    await expectVisible(ruleConfirmation.getByRole('heading', { name: 'Run these actions for real?' }), 'rule confirmation')
    await ruleConfirmation.getByRole('button', { name: 'Cancel' }).click()

    await page.getByRole('link', { name: 'New rule', exact: true }).click()
    await page.getByRole('radio', { name: /On a schedule/ }).click()
    await page.getByRole('button', { name: /Next: Choose actions/ }).click()
    await page.getByRole('button', { name: /Notify Show a desktop notification/ }).click()
    await page.getByRole('button', { name: /Skip extras/ }).click()
    await page.getByRole('button', { name: 'Preview', exact: true }).click()
    const builderPreview = page.getByRole('dialog')
    await expectVisible(builderPreview.getByRole('heading', { name: 'Preview actions' }), 'builder preview')
    await builderPreview.getByRole('button', { name: 'Run for real' }).click()
    const builderConfirmation = page.getByRole('alertdialog')
    await expectVisible(builderConfirmation.getByRole('heading', { name: 'Run these actions for real?' }), 'builder confirmation')
    await builderConfirmation.getByRole('button', { name: 'Cancel' }).click()

    await page.evaluate(async (id) => {
      const api = (window as Window & { api?: WindowApi }).api
      if (!api) throw new Error('The preload bridge is unavailable')
      const rule = await api.rulesGet(id)
      if (!rule.ok || !rule.data) throw new Error(rule.error ?? 'The E2E fixture rule disappeared')
      const template = await api.templatesCreate({
        name: 'Gallery preview safety',
        description: 'E2E preview fixture',
        definition: {
          trigger: rule.data.trigger,
          actions: rule.data.actions,
          undoWhenClosed: rule.data.undo_when_closed,
          reverseCloseMode: rule.data.reverse_close_mode,
          closeEvenIfNotStarted: rule.data.close_even_if_not_started,
          onCloseActions: rule.data.on_close_actions,
          runIfAlreadyOpen: rule.data.run_if_already_open
        }
      })
      if (!template.ok) throw new Error(template.error ?? 'Could not create the E2E template fixture')
    }, ruleId)

    await navigation.getByRole('link', { name: 'Templates', exact: true }).click()
    await expectVisible(page.getByRole('heading', { name: 'Templates', exact: true }), 'templates gallery')
    await page.getByRole('button', { name: 'Preview template Gallery preview safety' }).click()
    const templatePreview = page.getByRole('dialog')
    await expectVisible(templatePreview.getByRole('heading', { name: 'Preview actions' }), 'template preview')
    await templatePreview.getByRole('button', { name: 'Close', exact: true }).first().click()
    await page.getByRole('button', { name: 'Run template Gallery preview safety for real' }).click()
    const templateConfirmation = page.getByRole('alertdialog')
    await expectVisible(templateConfirmation.getByRole('heading', { name: 'Run these actions for real?' }), 'template confirmation')
    await templateConfirmation.getByRole('button', { name: 'Cancel' }).click()

    const effects = await page.evaluate(async (id) => {
      const api = (window as Window & { api?: WindowApi }).api
      if (!api) throw new Error('The preload bridge is unavailable')
      const [rule, activity] = await Promise.all([api.rulesGet(id), api.activityList(1, 50, id)])
      if (!rule.ok || !rule.data || !activity.ok || !activity.data) throw new Error('Could not verify the preview state')
      return { enabled: rule.data.enabled, activityCount: activity.data.total }
    }, ruleId)
    expect(effects).toEqual({ enabled: false, activityCount: 0 })
  }, 60_000)

  it('shows an app toast through the Sonner host', async () => {
    await page.getByRole('link', { name: 'Activity', exact: true }).click()
    await expectVisible(page.getByRole('heading', { name: 'Activity', exact: true }), 'activity title')

    await page.getByRole('button', { name: 'Clear log' }).click()
    await expectVisible(page.getByText('Log cleared'), 'toast message')

    const toaster = page.locator('[data-sonner-toaster]')
    await toaster.waitFor({ state: 'attached' })
    // Our stylesheet overrides Sonner's defaults, so the surface follows the app tokens.
    const surface = await toaster.evaluate((el) => getComputedStyle(el).getPropertyValue('--normal-bg').trim())
    const theme = await toaster.getAttribute('data-sonner-theme')
    const appTheme = await page.evaluate(() => (document.documentElement.classList.contains('dark') ? 'dark' : 'light'))
    expect(surface.startsWith('hsl('), `toast surface should use the app tokens, got "${surface}"`).toBe(true)
    expect(theme).toBe(appTheme)
  }, 30_000)

  it('replays the refresher tour and manages tips from Settings > Onboarding', async () => {
    const navigation = page.getByRole('complementary', { name: 'Main navigation' })
    await navigation.getByRole('link', { name: 'Settings', exact: true }).click()
    await expectVisible(page.getByRole('heading', { name: 'Settings', exact: true }), 'settings page')

    const onboardingCard = page.locator('[data-tour="settings-onboarding"]')
    await expectVisible(onboardingCard, 'settings onboarding card')

    // Reset tips requires confirmation and preserves user data
    await onboardingCard.getByRole('button', { name: 'Reset tips' }).click()
    const resetDialog = page.getByRole('alertdialog')
    await expectVisible(resetDialog.getByRole('heading', { name: 'Reset contextual tips?' }), 'reset tips confirmation')
    await resetDialog.getByRole('button', { name: 'Reset tips' }).click()
    await resetDialog.waitFor({ state: 'detached' })

    // Replay tour opens refresher mode with advanced pro text
    await onboardingCard.getByRole('button', { name: 'Replay tour' }).click()
    const tourDialog = page.getByRole('dialog')
    await expectVisible(tourDialog, 'refresher tour dialog')
    await expectVisible(tourDialog.getByText('Refresher', { exact: true }), 'refresher badge')
    await expectVisible(tourDialog.getByText(/Ctrl\+Alt\+Escape/), 'pro shortcut copy')

    // Escape closes the tour cleanly
    await page.keyboard.press('Escape')
    await tourDialog.waitFor({ state: 'detached' })

    // Verify full completion, mid-tour resume, and narrow-screen layout
    await navigation.getByRole('link', { name: 'Settings', exact: true }).click()
    await onboardingCard.getByRole('button', { name: 'Replay tour' }).click()
    await expectVisible(tourDialog, 'replayed tour dialog')
    await tourDialog.getByRole('button', { name: 'Next' }).click()
    await expectVisible(tourDialog.getByRole('heading', { name: 'Create a rule' }), 'step 2 before reload')

    // Reload mid-tour and confirm it resumes on step 2
    await page.reload()
    await expectVisible(tourDialog.getByRole('heading', { name: 'Create a rule' }), 'resumed step 2 after reload')

    // Test narrow viewport positioning bounds and real-action input advancement
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize(360, 640)
    })
    await page.waitForFunction(() => window.innerWidth <= 400)
    await tourDialog.getByRole('button', { name: 'Next' }).click()
    await expectVisible(tourDialog.getByRole('heading', { name: 'Name and preview' }), 'step 3 on narrow viewport')
    await page.waitForTimeout(150)
    const viewportWidth = await page.evaluate(() => window.innerWidth)
    const box = await tourDialog.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewportWidth)

    await page.locator('[data-tour="builder-name-input"]').fill('Morning focus')
    await expectVisible(tourDialog.getByRole('heading', { name: 'Modes & Templates' }), 'step 4 after typing rule name')

    // Restore desktop width before step 5 (titlebar left controls are hidden below 400px)
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize(1100, 720)
    })
    await page.waitForFunction(() => window.innerWidth >= 1000)

    await tourDialog.getByRole('button', { name: 'Next' }).click()
    await expectVisible(tourDialog.getByRole('heading', { name: 'Command palette' }), 'step 5 command palette')
    await tourDialog.getByRole('button', { name: 'Next' }).click()
    await expectVisible(tourDialog.getByRole('heading', { name: "You're set" }), 'final step')
    await tourDialog.getByRole('button', { name: 'Done' }).click()
    await tourDialog.waitFor({ state: 'detached' })

    // Verify contextual hint appears once on Dashboard and persists dismissal
    await navigation.getByRole('link', { name: 'Dashboard', exact: true }).click()
    const hint = page.locator('[data-contextual-hint="hint-dashboard-customize"]')
    await expectVisible(hint, 'dashboard customize contextual hint')
    await hint.getByRole('button', { name: 'Got it' }).click()
    await hint.waitFor({ state: 'detached' })

    const persisted = await page.evaluate(async () => {
      const api = (window as Window & { api?: WindowApi }).api
      if (!api) throw new Error('The preload bridge is unavailable')
      const res = await api.settingsGet()
      if (!res.ok || !res.data) throw new Error('Could not read onboarding state')
      return res.data.onboarding
    })
    expect(persisted.status).toBe('completed')
    expect(persisted.completedAt).not.toBeNull()
    expect(persisted.seenHints).toContain('hint-dashboard-customize')
  }, 60_000)

  it('reports no renderer errors', () => {
    expect(rendererErrors).toEqual([])
  })
})
