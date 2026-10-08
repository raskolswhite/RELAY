import { useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { Button } from '../../components/ui/button'
import { useAppStore } from '../../stores/app.store'

const STEPS = [
  {
    title: 'Welcome to Relay',
    body: 'Relay watches your apps and runs actions when they open, close, or when a scheduled time arrives. For example: when your browser opens, start your VPN.'
  },
  {
    title: 'Rules are sentences',
    body: 'Every rule reads like a sentence — "When Brave opens, start Cloudflare WARP." Create rules in the builder or start from a template.'
  },
  {
    title: 'Relay stays out of the way',
    body: 'Closing the window keeps Relay running in the tray. Rules keep working, and you can pause everything anytime from the tray.'
  }
]

export function Onboarding(): JSX.Element | null {
  const [step, setStep] = useState(0)
  const completeOnboarding = useAppStore((s) => s.completeOnboarding)
  const onboardingDone = useAppStore((s) => s.onboardingDone)

  if (onboardingDone) return null

  const finish = (): void => {
    void completeOnboarding()
  }

  return (
    <Dialog open>
      <DialogContent className="max-w-md" aria-label="Onboarding">
        <DialogHeader>
          <DialogTitle>{STEPS[step].title}</DialogTitle>
          <DialogDescription>{STEPS[step].body}</DialogDescription>
        </DialogHeader>
        <div className="flex justify-center gap-1" aria-hidden>
          {STEPS.map((_, i) => (
            <span key={i} className={i === step ? 'h-1.5 w-6 rounded-full bg-primary' : 'h-1.5 w-1.5 rounded-full bg-muted'} />
          ))}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={finish}>Skip</Button>
          {step < STEPS.length - 1 ? (
            <Button onClick={() => setStep((s) => s + 1)}>Next</Button>
          ) : (
            <Button onClick={finish}>Get started</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}