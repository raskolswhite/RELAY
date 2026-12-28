import { Alert, AlertTitle, AlertDescription } from './ui/alert'
import { AlertCircle } from 'lucide-react'

interface AlertErrorProps {
  title?: string
  description: string
  className?: string
}

/** Error alert (registry alert-30, adapted per spec §10.2). */
function AlertError({ title = 'Something went wrong', description, className }: AlertErrorProps): React.ReactElement {
  return (
    <Alert className={`bg-destructive dark:bg-destructive/80 border-none text-destructive-foreground ${className ?? ''}`} role="alert">
      <AlertCircle className="size-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="text-destructive-foreground/80">{description}</AlertDescription>
    </Alert>
  )
}

export default AlertError
export { AlertError }
