import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Switch } from '../../components/ui/switch'
import { Label } from '../../components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { Button } from '../../components/ui/button'
import { Breadcrumbs } from '../../components/breadcrumbs'
import { AlertInfo } from '../../components/alert-info'
import type { AppSettings, ThemeSetting } from '../../../shared/types/domain'
import { useAppStore } from '../../stores/app.store'

export function Settings(): JSX.Element {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const applyTheme = useAppStore((s) => s.applyTheme)

  useEffect(() => {
    void window.api.settingsGet().then((s) => setSettings(s))
  }, [])

  const save = async (patch: Partial<AppSettings>): Promise<void> => {
    const updated = await window.api.settingsUpdate(patch)
    if (updated && typeof updated === 'object' && 'data' in updated && updated.data) {
      setSettings(updated.data as AppSettings)
      const t = (updated.data as AppSettings).theme
      applyTheme(t)
    }
  }

  if (!settings) {
    return <div className="p-6 text-sm text-muted-foreground">Loading settings…</div>
  }

  return (
    <div>
      <Breadcrumbs items={[{ label: 'Settings' }]} />
      <h1 className="mb-4 text-2xl font-semibold">Settings</h1>

      <div className="grid max-w-3xl gap-4">
        {settings.allRulesPaused && (
          <AlertInfo
            title="All rules are paused"
            description="No triggers are being evaluated. Resume all rules to let them run again."
            action={
              <Button size="sm" variant="outline" onClick={() => void save({ allRulesPaused: false })}>
                Resume all rules
              </Button>
            }
          />
        )}

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base">Startup</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <Label htmlFor="launchAtLogin">Start Relay when I sign in to Windows</Label>
                <p className="text-xs text-muted-foreground">Runs minimized in the tray.</p>
              </div>
              <Switch id="launchAtLogin" checked={settings.launchAtLogin} onCheckedChange={(v) => void save({ launchAtLogin: v })} />
            </div>
            <div className="flex items-center justify-between">
              <div>
                <Label htmlFor="startMinimized">Start minimized</Label>
                <p className="text-xs text-muted-foreground">Start in the tray instead of showing the window.</p>
              </div>
              <Switch id="startMinimized" checked={settings.startMinimized} onCheckedChange={(v) => void save({ startMinimized: v })} />
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base">Appearance</CardTitle></CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <Label htmlFor="theme">Theme</Label>
              <Select value={settings.theme} onValueChange={(v) => void save({ theme: v as ThemeSetting })}>
                <SelectTrigger id="theme" className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="system">System</SelectItem>
                  <SelectItem value="light">Light</SelectItem>
                  <SelectItem value="dark">Dark</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base">Watching</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <Label htmlFor="checkInterval">How often to check for app changes</Label>
                <p className="text-xs text-muted-foreground">Lower is faster; 0.5–10 seconds.</p>
              </div>
              <Select value={String(settings.checkInterval)} onValueChange={(v) => void save({ checkInterval: Number(v) })}>
                <SelectTrigger id="checkInterval" className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="500">0.5 seconds</SelectItem>
                  <SelectItem value="1000">1 second</SelectItem>
                  <SelectItem value="2000">2 seconds</SelectItem>
                  <SelectItem value="5000">5 seconds</SelectItem>
                  <SelectItem value="10000">10 seconds</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between">
              <div>
                <Label htmlFor="closeDelay">How long to wait before an app counts as closed</Label>
                <p className="text-xs text-muted-foreground">1–30 seconds. Shorter reacts faster; longer avoids false closes.</p>
              </div>
              <Select value={String(settings.closeDelay)} onValueChange={(v) => void save({ closeDelay: Number(v) })}>
                <SelectTrigger id="closeDelay" className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">1 second</SelectItem>
                  <SelectItem value="3">3 seconds</SelectItem>
                  <SelectItem value="5">5 seconds</SelectItem>
                  <SelectItem value="10">10 seconds</SelectItem>
                  <SelectItem value="30">30 seconds</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base">Notifications</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {([
              ['notifyOnFire', 'Notify when a rule fires'],
              ['notifyOnFailure', 'Notify when an action fails'],
              ['notifyOnPause', 'Notify when a rule is paused']
            ] as const).map(([key, label]) => (
              <div key={key} className="flex items-center justify-between">
                <Label htmlFor={key}>{label}</Label>
                <Switch id={key} checked={settings[key]} onCheckedChange={(v) => void save({ [key]: v })} />
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base">Activity log</CardTitle></CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <div>
                <Label htmlFor="logRetentionDays">Keep log entries for</Label>
                <p className="text-xs text-muted-foreground">Older entries are removed automatically.</p>
              </div>
              <Select value={String(settings.logRetentionDays)} onValueChange={(v) => void save({ logRetentionDays: Number(v) as 7 | 30 | 90 })}>
                <SelectTrigger id="logRetentionDays" className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="7">7 days</SelectItem>
                  <SelectItem value="30">30 days</SelectItem>
                  <SelectItem value="90">90 days</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}