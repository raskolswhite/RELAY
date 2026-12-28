import { Alert, AlertTitle, AlertDescription } from './ui/alert'
import { CheckCircle2 } from 'lucide-react'

interface AlertInfoProps {
  title?: string
  description: string
  action?: React.ReactNode
  className?: string
  variant?: 'default' | 'destructive'
}

/** Warning/info alert (registry alert-27, adapted per spec §10.2). */
function AlertInfo({ title = 'All good', description, action, className, variant = 'default' }: AlertInfoProps): React.ReactElement {
  const baseStyles = 'border-none bg-success text-success-foreground'
  const destructiveStyles = 'border-none bg-destructive dark:bg-destructive/80 text-destructive-foreground'
  return (
    <Alert className={`${variant === 'destructive' ? destructiveStyles : baseStyles} ${className ?? ''}`} role={variant === 'destructive' ? 'alert' : 'status'}>
      {variant === 'destructive' ? <AlertCircle className="size-4" /> : <CheckCircle2 className="size-4" />}
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className={variant === 'destructive' ? 'text-destructive-foreground/80' : 'text-success-foreground/80'}>{description}</AlertDescription>
      {action && <div className="ml-auto">{action}</div>}
    </Alert>
  )
}

import { AlertCircle } from 'lucide-react'

export default AlertInfo
export { AlertInfo }
