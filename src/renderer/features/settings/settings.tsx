import { useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '../../components/ui/button'
import { HoldToDeleteButton } from '../../components/ui/hold-to-delete-button'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Switch } from '../../components/ui/switch'
import { Label } from '../../components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { Breadcrumbs } from '../../components/breadcrumbs'
import { PageHeader } from '../../components/page-header'
import { AlertInfo } from '../../components/alert-info'
import { Input } from '../../components/ui/input'
import { Copy, Eye, EyeOff, Plus, RefreshCw } from 'lucide-react'
import { NotificationPreferencesFields } from '../../components/notification-preferences-fields'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '../../components/ui/alert-dialog'
import type { AppGroup, AppMatchMode, AppSettings, NotificationOptions, RelayLanguage, ThemeSetting, UserVariable } from '@shared/types/domain'
import { useAppStore } from '../../stores/app.store'
import { translate } from '../../lib/i18n'

export function Settings(): JSX.Element {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [userVariables, setUserVariables] = useState<UserVariable[]>([])
  const [appGroups, setAppGroups] = useState<AppGroup[]>([])
  const [notificationDraft, setNotificationDraft] = useState<NotificationOptions | null>(null)
  const [panicOpen, setPanicOpen] = useState(false)
  const [resetTipsOpen, setResetTipsOpen] = useState(false)
  const [showApiToken, setShowApiToken] = useState(false)
  const [rotatingApiToken, setRotatingApiToken] = useState(false)
  const applyTheme = useAppStore((s) => s.applyTheme)
  const applyAppearance = useAppStore((s) => s.applyAppearance)
  const language = useAppStore((s) => s.language)
  const applyLanguage = useAppStore((s) => s.applyLanguage)
  const onboarding = useAppStore((s) => s.onboarding)
  const startTour = useAppStore((s) => s.startTour)
  const setShowTips = useAppStore((s) => s.setShowTips)
  const resetHints = useAppStore((s) => s.resetHints)
  const syncOnboarding = useAppStore((s) => s.syncOnboarding)

  useEffect(() => {
    void (async () => {
      const res = await window.api.settingsGet()
      if (res.ok && res.data) {
        setSettings(res.data)
        setUserVariables(res.data.userVariables)
        setAppGroups(res.data.appGroups ?? [])
        setNotificationDraft(res.data.notifications)
      }
    })()
  }, [])

  const save = async (patch: Partial<AppSettings>): Promise<void> => {
    const res = await window.api.settingsUpdate(patch)
    if (!res.ok || !res.data) {
      const title = 'launchAtLogin' in patch
        ? 'Could not update sign-in startup'
        : 'Could not save that setting'
      toast.error(title, { description: res.error ?? 'Relay could not store the change.' })
      return
    }
    setSettings(res.data)
    applyTheme(res.data.theme)
    applyAppearance(res.data.appearance)
    applyLanguage(res.data.language)
    syncOnboarding(res.data.onboarding)
  }

  const pauseFor = async (minutes: 0 | 15 | 60 | 480 | null): Promise<void> => {
    const result = await window.api.enginePauseFor(minutes)
    if (!result.ok || !result.data) {
      toast.error('Could not update global pause', { description: result.error ?? 'Relay could not change the pause state.' })
      return
    }
    const pausedUntil = result.data.pausedUntil
    setSettings((current) => current ? { ...current, allRulesPaused: minutes !== null, globalPauseUntil: pausedUntil } : current)
    toast.success(minutes === null ? 'Rules resumed' : minutes === 0 ? 'All rules paused' : `Rules paused for ${minutes === 60 ? '1 hour' : minutes === 480 ? '8 hours' : '15 minutes'}`)
  }

  const stopEverything = async (): Promise<void> => {
    const result = await window.api.enginePanic()
    if (!result.ok || !result.data) {
      toast.error('Stop Everything failed', { description: result.error ?? 'Relay could not finish restoring pending state.' })
      return
    }
    setSettings((current) => current ? { ...current, allRulesPaused: true, globalPauseUntil: null } : current)
    setPanicOpen(false)
    toast('Everything stopped', { description: `Rules are paused. ${result.data.restored} restore operation(s) ran.` })
  }

  const leaveSafeMode = async (): Promise<void> => {
    const result = await window.api.settingsUpdate({ safeMode: false, consecutiveCrashes: 0, uncleanShutdown: false })
    if (!result.ok || !result.data) {
      toast.error('Could not leave safe mode', { description: result.error ?? 'Relay could not update this setting.' })
      return
    }
    setSettings(result.data)
    await pauseFor(null)
    toast.success('Safe mode cleared', { description: 'All rules remain disabled. Review them and enable only the ones you trust.' })
  }

  const exportSettings = async (): Promise<void> => {
    const result = await window.api.settingsExport()
    if (!result.ok) { toast.error('Could not export settings', { description: result.error }); return }
    if (result.data?.savedPath) toast.success('Settings exported', { description: result.data.savedPath })
  }

  const importSettings = async (): Promise<void> => {
    const result = await window.api.settingsImport()
    if (!result.ok || !result.data) { toast.error('Could not import settings', { description: result.error }); return }
    setSettings(result.data)
    setUserVariables(result.data.userVariables)
    setAppGroups(result.data.appGroups)
    setNotificationDraft(result.data.notifications)
    applyTheme(result.data.theme)
    applyAppearance(result.data.appearance)
    applyLanguage(result.data.language)
    syncOnboarding(result.data.onboarding)
    toast.success('Settings imported', { description: 'All rules are paused. Review settings before resuming.' })
  }

  const persistShortcuts = (): void => {
    if (!settings) return
    const shortcuts = settings.shortcuts
    void save({ shortcuts })
    window.dispatchEvent(new CustomEvent('relay:shortcutsChanged', { detail: shortcuts }))
  }

  const copyApiToken = async (): Promise<void> => {
    if (!settings?.apiToken) return
    try {
      await navigator.clipboard.writeText(settings.apiToken)
      toast.success('API token copied')
    } catch {
      toast.error('Could not copy the API token', { description: 'Reveal it and copy it from the token field.' })
    }
  }

  const rotateApiToken = async (): Promise<void> => {
    setRotatingApiToken(true)
    try {
      const result = await window.api.settingsRotateApiToken()
      if (!result.ok || !result.data) {
        toast.error('Could not rotate the API token', { description: result.error ?? 'Relay could not save a new token.' })
        return
      }
      setSettings(result.data)
      setShowApiToken(true)
      toast.success('API token rotated', { description: 'The previous token no longer works.' })
    } finally { setRotatingApiToken(false) }
  }

  if (!settings) {
    return (
      <div>
        <Breadcrumbs items={[{ label: 'Settings' }]} />
        <PageHeader title="Settings" description="How Relay starts, watches, and reports." />
        <p className="text-sm text-muted-foreground">Loading settings…</p>
      </div>
    )
  }

  const row = (label: string, hint: string | null, control: ReactNode, id?: string): JSX.Element => (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <Label htmlFor={id}>{label}</Label>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  )

  return (
    <div>
      <Breadcrumbs items={[{ label: 'Settings' }]} />
      <PageHeader title="Settings" description="How Relay starts, watches, and reports." />

      <div className="stagger grid max-w-3xl gap-4">
        {settings.safeMode && (
          <AlertInfo
            title="Relay is in safe mode"
            description="Three consecutive unclean starts were detected. All rules were disabled so you can review the cause before enabling any automation."
            action={<Button size="sm" variant="outline" onClick={() => void leaveSafeMode()}>Leave safe mode</Button>}
          />
        )}
        {settings.allRulesPaused && (
          <AlertInfo
            title="All rules are paused"
            description="No triggers are being evaluated. Resume all rules to let them run again."
            action={
              <Button size="sm" variant="outline" onClick={() => void pauseFor(null)}>
                Resume all rules
              </Button>
            }
          />
        )}

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base tracking-tight">Global controls</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            <span className="mr-2 text-sm text-muted-foreground">Pause all rules:</span>
            <Button size="sm" variant="outline" onClick={() => void pauseFor(15)}>15 minutes</Button>
            <Button size="sm" variant="outline" onClick={() => void pauseFor(60)}>1 hour</Button>
            <Button size="sm" variant="outline" onClick={() => void pauseFor(480)}>8 hours</Button>
            <Button size="sm" variant="outline" onClick={() => void pauseFor(0)}>Until resumed</Button>
            <Button size="sm" variant="destructive" onClick={() => setPanicOpen(true)}>Stop Everything and restore</Button>
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base tracking-tight">Keyboard shortcuts</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {row('Command palette', 'Search rules and modes, or open a Relay page.', <Input aria-label="Command palette shortcut" className="w-44" value={settings.shortcuts.commandPalette ?? 'Control+K'} onChange={(event) => setSettings((current) => current ? { ...current, shortcuts: { ...current.shortcuts, commandPalette: event.target.value } } : current)} onBlur={persistShortcuts} />)}
            {row('Stop Everything and restore', 'Emergency pause and pending undo.', <Input aria-label="Stop Everything shortcut" className="w-44" value={settings.shortcuts.stopEverything ?? 'Control+Alt+Escape'} onChange={(event) => setSettings((current) => current ? { ...current, shortcuts: { ...current.shortcuts, stopEverything: event.target.value } } : current)} onBlur={persistShortcuts} />)}
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base tracking-tight">Settings backup and transfer</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-xl text-sm text-muted-foreground">Export preferences to a JSON file or import them on another device. Import creates a local database backup and pauses all rules.</p>
            <div className="flex gap-2"><Button variant="outline" onClick={() => void exportSettings()}>Export settings</Button><Button variant="outline" onClick={() => void importSettings()}>Import settings</Button></div>
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base tracking-tight">Startup</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {row(
              'Start Relay when I sign in to Windows',
              'Runs minimized in the tray.',
              <Switch id="launchAtLogin" checked={settings.launchAtLogin} onCheckedChange={(v) => void save({ launchAtLogin: v })} />,
              'launchAtLogin'
            )}
            {row(
              'Start minimized',
              'Start in the tray instead of showing the window.',
              <Switch id="startMinimized" checked={settings.startMinimized} onCheckedChange={(v) => void save({ startMinimized: v })} />,
              'startMinimized'
            )}
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base tracking-tight">Updates</CardTitle></CardHeader>
          <CardContent>
            {row(
              translate(language, 'settings.autoUpdates'),
              translate(language, 'settings.autoUpdatesHint'),
              <Switch id="autoUpdateEnabled" checked={settings.autoUpdateEnabled} onCheckedChange={(value) => void save({ autoUpdateEnabled: value })} />,
              'autoUpdateEnabled'
            )}
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base tracking-tight">Appearance</CardTitle></CardHeader>
          <CardContent>
            {row(translate(language, 'settings.language'), translate(language, 'settings.languageHint'), <Select value={settings.language} onValueChange={(value) => void save({ language: value as RelayLanguage })}><SelectTrigger className="w-40" aria-label={translate(language, 'settings.language')}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="en">English</SelectItem><SelectItem value="es">Español</SelectItem></SelectContent></Select>)}
            {row(
              'Theme',
              null,
              <Select value={settings.theme} onValueChange={(v) => void save({ theme: v as ThemeSetting })}>
                <SelectTrigger id="theme" className="w-40" aria-label="Theme"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="system">System</SelectItem>
                  <SelectItem value="light">Light</SelectItem>
                  <SelectItem value="dark">Dark</SelectItem>
                </SelectContent>
              </Select>
            )}
            <div className="mt-4 space-y-4">
              {row('Accent color', 'Used for buttons, focus rings and highlights.', <Input aria-label="Accent color" type="color" className="h-9 w-16 p-1" value={settings.appearance.accent} onChange={(event) => void save({ appearance: { ...settings.appearance, accent: event.target.value } })} />)}

              {row('Text size', 'Choose a comfortable reading size.', <Select value={settings.appearance.textScale} onValueChange={(value) => void save({ appearance: { ...settings.appearance, textScale: value as AppSettings['appearance']['textScale'] } })}><SelectTrigger className="w-40" aria-label="Text size"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="small">Small</SelectItem><SelectItem value="normal">Normal</SelectItem><SelectItem value="large">Large</SelectItem></SelectContent></Select>)}
              {row('High contrast', 'Strengthens borders and text contrast.', <Switch aria-label="High contrast" checked={settings.appearance.highContrast} onCheckedChange={(value) => void save({ appearance: { ...settings.appearance, highContrast: value } })} />)}
              {row('Reduce motion', 'Turns off nonessential interface movement.', <Switch aria-label="Reduce motion" checked={settings.appearance.reducedMotion} onCheckedChange={(value) => void save({ appearance: { ...settings.appearance, reducedMotion: value } })} />)}
              {row('Tray icon', 'Pause status appears in the tooltip and tray menu.', <span className="text-xs text-muted-foreground">Relay logo</span>)}
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base tracking-tight">Watching</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {row(
              'How often to check for app changes',
              'Lower is faster; 0.5–10 seconds.',
              <Select value={String(settings.checkInterval)} onValueChange={(v) => void save({ checkInterval: Number(v) })}>
                <SelectTrigger id="checkInterval" className="w-40" aria-label="Check interval"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="500">0.5 seconds</SelectItem>
                  <SelectItem value="1000">1 second</SelectItem>
                  <SelectItem value="2000">2 seconds</SelectItem>
                  <SelectItem value="5000">5 seconds</SelectItem>
                  <SelectItem value="10000">10 seconds</SelectItem>
                </SelectContent>
              </Select>
            )}
            {row(
              'How long to wait before an app counts as closed',
              '1–30 seconds. Shorter reacts faster; longer avoids false closes.',
              <Select value={String(settings.closeDelay)} onValueChange={(v) => void save({ closeDelay: Number(v) })}>
                <SelectTrigger id="closeDelay" className="w-40" aria-label="Close delay"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">1 second</SelectItem>
                  <SelectItem value="3">3 seconds</SelectItem>
                  <SelectItem value="5">5 seconds</SelectItem>
                  <SelectItem value="10">10 seconds</SelectItem>
                  <SelectItem value="30">30 seconds</SelectItem>
                </SelectContent>
              </Select>
            )}
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base tracking-tight">{translate(language, 'settings.networkTitle')}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <p className="text-xs text-muted-foreground">{translate(language, 'settings.networkHint')} The local API binds only to 127.0.0.1:47831; other devices on your network cannot connect. Keep the bearer token private. Settings exports omit the token and disable network features on import.</p>
            {row(translate(language, 'settings.localApi'), translate(language, 'settings.localApiHint'), <Switch id="apiEnabled" checked={settings.apiEnabled} onCheckedChange={(value) => void save({ apiEnabled: value })} />, 'apiEnabled')}
            {settings.apiToken && <div className="grid gap-2">
              <Label htmlFor="local-api-token">Bearer token</Label>
              <div className="flex min-w-0 gap-2">
                <Input id="local-api-token" aria-label="Local API bearer token" type={showApiToken ? 'text' : 'password'} readOnly value={settings.apiToken} autoComplete="off" className="min-w-0 font-mono text-xs" />
                <Button type="button" variant="outline" size="icon" aria-label={showApiToken ? 'Hide API token' : 'Reveal API token'} onClick={() => setShowApiToken((visible) => !visible)}>{showApiToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</Button>
                <Button type="button" variant="outline" size="icon" aria-label="Copy API token" onClick={() => void copyApiToken()}><Copy className="h-4 w-4" /></Button>
                <Button type="button" variant="outline" size="icon" aria-label="Rotate API token" disabled={rotatingApiToken} onClick={() => void rotateApiToken()}><RefreshCw className={`h-4 w-4 ${rotatingApiToken ? 'animate-spin' : ''}`} /></Button>
              </div>
              <p className="text-xs text-muted-foreground">Rotating the token immediately invalidates clients using the old value.</p>
            </div>}
            <div className="border-t pt-4">
              {row(translate(language, 'settings.webhooks'), translate(language, 'settings.webhooksHint'), <Switch id="webhookEnabled" checked={settings.webhookEnabled} onCheckedChange={(value) => void save({ webhookEnabled: value })} />, 'webhookEnabled')}
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base tracking-tight">Notifications</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {([
              ['notifyOnFire', 'Notify when a rule fires'],
              ['notifyOnFailure', 'Notify when an action fails'],
              ['notifyOnPause', 'Notify when a rule is paused']
            ] as const).map(([key, label]) =>
              row(
                label,
                null,
                <Switch id={key} checked={settings[key]} onCheckedChange={(v) => void save({ [key]: v })} />,
                key
              )
            )}
          </CardContent>
        </Card>

        {notificationDraft && (
          <Card className="rounded-xl shadow-sm">
            <CardHeader className="pb-2"><CardTitle className="text-base tracking-tight">Notification behavior</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <p className="text-xs text-muted-foreground">Windows may suppress system notifications during Focus Assist. Relay watches for a failed or missing display signal and falls back to an in-app alert. Custom sounds use WAV files.</p>
              <NotificationPreferencesFields options={notificationDraft} onChange={setNotificationDraft} />
              <div className="flex justify-end">
                <Button onClick={() => void save({ notifications: notificationDraft })}>Save notification behavior</Button>
              </div>
            </CardContent>
          </Card>
        )}

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base tracking-tight">App groups</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <p className="text-xs text-muted-foreground">Save named sets such as Games or Work apps. Use them in app triggers and app-running conditions. Patterns support * and ?.</p>
            {appGroups.map((group, groupIndex) => (
              <section key={group.id} className="space-y-3 rounded-lg border p-3" aria-label={`App group ${group.name || groupIndex + 1}`}>
                <div className="flex gap-2">
                  <Input value={group.name} aria-label={`App group ${groupIndex + 1} name`} placeholder="Games" onChange={(event) => setAppGroups((items) => items.map((item, index) => index === groupIndex ? { ...item, name: event.target.value } : item))} />
                  <HoldToDeleteButton aria-label={`Remove app group ${group.name || groupIndex + 1}`} onDelete={() => setAppGroups((items) => items.filter((_, index) => index !== groupIndex))} />
                </div>
                {group.selectors.map((selector, selectorIndex) => (
                  <div key={`${group.id}-${selectorIndex}`} className="settings-app-group-row grid min-w-0 grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto] gap-2">
                    <Select value={selector.mode} onValueChange={(mode) => setAppGroups((items) => items.map((item, index) => index !== groupIndex ? item : {
                      ...item,
                      selectors: item.selectors.map((member, memberIndex) => memberIndex === selectorIndex ? { ...member, mode: mode as Exclude<AppMatchMode, 'group'> } : member)
                    }))}>
                      <SelectTrigger aria-label={`App group ${groupIndex + 1} member ${selectorIndex + 1} match field`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="name">Executable name</SelectItem><SelectItem value="path">Full path</SelectItem>
                        <SelectItem value="windowTitle">Window title</SelectItem><SelectItem value="commandLine">Command line</SelectItem>
                        <SelectItem value="appId">Store app ID</SelectItem>
                      </SelectContent>
                    </Select>
                    <Input value={selector.pattern} aria-label={`App group ${groupIndex + 1} member ${selectorIndex + 1} pattern`} placeholder={selector.mode === 'appId' ? 'PackageFamilyName!AppId' : selector.mode === 'path' ? 'C:\\Games\\*.exe' : 'game*.exe'} onChange={(event) => setAppGroups((items) => items.map((item, index) => index !== groupIndex ? item : {
                      ...item,
                      selectors: item.selectors.map((member, memberIndex) => memberIndex === selectorIndex ? { ...member, pattern: event.target.value } : member)
                    }))} />
                    <HoldToDeleteButton aria-label={`Remove app group ${groupIndex + 1} member ${selectorIndex + 1}`} onDelete={() => setAppGroups((items) => items.map((item, index) => index !== groupIndex ? item : { ...item, selectors: item.selectors.filter((_, memberIndex) => memberIndex !== selectorIndex) }))} />
                  </div>
                ))}
                <Button variant="outline" size="sm" onClick={() => setAppGroups((items) => items.map((item, index) => index === groupIndex ? { ...item, selectors: [...item.selectors, { mode: 'name', pattern: '' }] } : item))}><Plus className="mr-1 h-4 w-4" />Add app</Button>
              </section>
            ))}
            <div className="flex justify-between gap-2">
              <Button variant="outline" size="sm" onClick={() => setAppGroups((items) => [...items, { id: globalThis.crypto.randomUUID(), name: '', selectors: [{ mode: 'name', pattern: '' }] }])}><Plus className="mr-1 h-4 w-4" />Add group</Button>
              <Button size="sm" onClick={() => void save({ appGroups })}>Save app groups</Button>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base tracking-tight">Variables</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">Use variables in notification text and action arguments. Built-ins: {'{trigger.app}'}, {'{trigger.pid}'}, {'{trigger.time}'}, {'{rule.name}'}, {'{file.path}'}, {'{battery.percent}'}, {'{battery.minutes}'}, {'{wifi.name}'}, and {'{mode.name}'}. Some values need their matching trigger.</p>
            {userVariables.map((variable, index) => (
              <div key={`${variable.name}-${index}`} className="settings-variable-row grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-2">
                <Input aria-label={`Variable ${index + 1} name`} value={variable.name}
                  onChange={(event) => setUserVariables((items) => items.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} />
                <Select value={variable.type} onValueChange={(value) => setUserVariables((items) => items.map((item, i) => i === index ? { ...item, type: value as UserVariable['type'], value: value === 'number' ? 0 : '' } : item))}>
                  <SelectTrigger aria-label={`Variable ${index + 1} type`}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="text">Text</SelectItem>
                    <SelectItem value="path">Path</SelectItem>
                    <SelectItem value="number">Number</SelectItem>
                  </SelectContent>
                </Select>
                <Input aria-label={`Variable ${index + 1} value`} type={variable.type === 'number' ? 'number' : 'text'} value={String(variable.value)}
                  onChange={(event) => setUserVariables((items) => items.map((item, i) => i === index ? { ...item, value: item.type === 'number' ? Number(event.target.value) : event.target.value } : item))} />
                <HoldToDeleteButton aria-label={`Remove variable ${variable.name || index + 1}`} onDelete={() => setUserVariables((items) => items.filter((_, i) => i !== index))} />
              </div>
            ))}
            <div className="flex justify-between gap-2">
              <Button variant="outline" size="sm" onClick={() => setUserVariables((items) => [...items, { name: '', type: 'text', value: '' }])}>
                <Plus className="mr-1 h-4 w-4" /> Add variable
              </Button>
              <Button size="sm" onClick={() => void save({ userVariables })}>Save variables</Button>
            </div>
            <p className="text-xs text-muted-foreground">Built-ins: {'{trigger.app}'}, {'{trigger.pid}'}, {'{trigger.time}'}, {'{rule.name}'}, {'{file.path}'}, {'{battery.percent}'}, {'{battery.minutes}'}, {'{wifi.name}'}, {'{mode.name}'}.</p>
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base tracking-tight">Activity log</CardTitle></CardHeader>
          <CardContent>
            {row(
              'Keep log entries for',
              'Older entries are removed automatically.',
              <Select value={String(settings.logRetentionDays)} onValueChange={(v) => void save({ logRetentionDays: Number(v) as 7 | 30 | 90 })}>
                <SelectTrigger id="logRetentionDays" className="w-40" aria-label="Log retention"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="7">7 days</SelectItem>
                  <SelectItem value="30">30 days</SelectItem>
                  <SelectItem value="90">90 days</SelectItem>
                </SelectContent>
              </Select>
            )}
          </CardContent>
        </Card>

        <Card data-tour="settings-onboarding" className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base tracking-tight">Onboarding</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {row(
              'Interactive tour',
              'Replay a fast refresher focused on shortcuts, workflows, and hidden features.',
              <Button type="button" variant="outline" size="sm" onClick={() => void startTour('refresher')}>
                Replay tour
              </Button>
            )}
            {row(
              'Show tips and hints',
              'Display brief feature tips the first time you visit an area.',
              <Switch
                id="showTips"
                aria-label="Show tips and hints"
                checked={onboarding.showTips}
                onCheckedChange={(checked) => void setShowTips(checked)}
              />,
              'showTips'
            )}
            {row(
              'Reset contextual tips',
              'Clear dismissed tips so they appear again without touching any rules, modes, or logs.',
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setResetTipsOpen(true)}
              >
                Reset tips
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
      <AlertDialog open={resetTipsOpen} onOpenChange={setResetTipsOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset contextual tips?</AlertDialogTitle>
            <AlertDialogDescription>
              Dismissed tips will appear again as you visit features. Your rules, modes, templates, settings, and activity log will not be deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault()
                void resetHints().then(() => {
                  setResetTipsOpen(false)
                  toast.success('Tips reset', { description: 'Contextual tips will appear again as you explore.' })
                })
              }}
            >
              Reset tips
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={panicOpen} onOpenChange={setPanicOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop all rules and restore pending changes?</AlertDialogTitle>
            <AlertDialogDescription>Relay will pause rules, stop active runs where possible, restore pending reversible changes, and deactivate active modes.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(event) => { event.preventDefault(); void stopEverything() }}>Stop and restore</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
