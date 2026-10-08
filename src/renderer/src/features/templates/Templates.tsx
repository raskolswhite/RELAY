import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Button } from '../../components/ui/button'
import { Breadcrumbs } from '../../components/layout/Breadcrumbs'
import { AppPickerDialog } from '../builder/AppPickerDialog'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useToast } from '../../hooks/use-toast'

/** Built-in template data (spec §3, F10): exactly one, stored as data. */
const VPN_TEMPLATE = {
  name: 'Run a VPN only while a browser is open',
  description: 'When a browser opens, start your VPN; when the browser closes, the VPN is closed again.',
  defaults: {
    trigger: { type: 'appOpens' as const, exeName: '', exePath: null, displayName: null },
    actions: [] as never[],
    undoWhenClosed: true,
    reverseCloseMode: 'graceful' as const,
    closeEvenIfNotStarted: true,
    onCloseActions: [],
    runIfAlreadyOpen: false
  }
}

export function Templates(): JSX.Element {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [step, setStep] = useState<'idle' | 'pickBrowser' | 'pickVpn'>('idle')
  const [browser, setBrowser] = useState<{ name: string; path: string } | null>(null)
  const navigate = useNavigate()
  const { toast } = useToast()

  const pickBrowser = (picked: { name: string; path: string }): void => {
    setBrowser(picked)
    setStep('pickVpn')
  }

  const pickVpn = async (picked: { name: string; path: string }): Promise<void> => {
    setPickerOpen(false)
    setStep('idle')
    if (!browser) return
    const rule = {
      name: VPN_TEMPLATE.name,
      enabled: false,
      trigger: { type: 'appOpens', exeName: browser.name, exePath: browser.path, displayName: browser.name },
      actions: [{ type: 'startApp', exePath: picked.path, args: '', windowMode: 'normal', runAsAdmin: false }],
      undoWhenClosed: true,
      reverseCloseMode: 'graceful',
      closeEvenIfNotStarted: true,
      onCloseActions: [],
      runIfAlreadyOpen: false
    }
    try {
      const res = await window.api.rulesCreate(rule)
      const ruleId = res && typeof res === 'object' && 'data' in res && res.data ? (res.data as { id: string }).id : null
      toast({ title: 'Template applied', description: `${VPN_TEMPLATE.name} was created as a disabled rule. Review it and enable it when ready.` })
      if (ruleId) navigate(`/rules/${ruleId}`)
    } catch (e) {
      toast({ title: 'Could not apply template', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    }
  }

  return (
    <div>
      <Breadcrumbs items={[{ label: 'Templates' }]} />
      <h1 className="mb-4 text-2xl font-semibold">Templates</h1>
      <Card className="max-w-xl rounded-xl shadow-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{VPN_TEMPLATE.name}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-4 text-sm text-muted-foreground">{VPN_TEMPLATE.description}</p>
          {step === 'idle' && (
            <Button onClick={() => { setStep('pickBrowser'); setPickerOpen(true) }}>Use this template</Button>
          )}
          {step === 'pickBrowser' && <p className="text-sm text-muted-foreground">Choose your browser…</p>}
          {step === 'pickVpn' && <p className="text-sm text-muted-foreground">Now choose your VPN app…</p>}
        </CardContent>
      </Card>
      <AppPickerDialog open={pickerOpen} onOpenChange={(o) => { setPickerOpen(o); if (!o) setStep('idle') }} onPick={step === 'pickBrowser' ? pickBrowser : (p) => void pickVpn(p)} />
    </div>
  )
}
