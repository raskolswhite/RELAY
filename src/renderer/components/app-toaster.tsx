import { Toaster } from 'sonner'
import { useAppStore } from '../stores/app.store'

/** Sonner host wired to the in-app theme; toast surfaces map onto the tokens in styles/index.css. */
export function AppToaster(): JSX.Element {
  const resolvedTheme = useAppStore((s) => s.resolvedTheme)

  return <Toaster theme={resolvedTheme} position="bottom-right" gap={10} />
}
