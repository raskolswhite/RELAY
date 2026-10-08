import { Alert, AlertTitle, AlertDescription } from '@renderer/components/base-ui/alert'
import { CheckCircle2 } from 'lucide-react'

interface Alert27Props {
  title?: string
  description: string
  action?: React.ReactNode
  className?: string
}

/** Warning/info alert (registry alert-27, adapted per spec §10.2). */
function Alert27({ title = 'All good', description, action, className }: Alert27Props): React.ReactElement {
  return (
    <Alert className={`border-none bg-green-600 text-white dark:bg-green-400 dark:text-black ${className ?? ''}`} role="status">
      <CheckCircle2 className="size-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="text-white/80 dark:text-black/70">{description}</AlertDescription>
      {action && <div className="ml-auto">{action}</div>}
    </Alert>
  )
}

export default Alert27
export { Alert27 }
