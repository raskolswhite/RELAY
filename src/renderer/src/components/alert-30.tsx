import { Alert, AlertTitle, AlertDescription } from '@renderer/components/base-ui/alert'
import { AlertCircle } from 'lucide-react'

interface Alert30Props {
  title?: string
  description: string
  className?: string
}

/** Error alert (registry alert-30, adapted per spec §10.2). */
function Alert30({ title = 'Something went wrong', description, className }: Alert30Props): React.ReactElement {
  return (
    <Alert className={`bg-destructive dark:bg-destructive/80 border-none text-white ${className ?? ''}`} role="alert">
      <AlertCircle className="size-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="text-white/80">{description}</AlertDescription>
    </Alert>
  )
}

export default Alert30
export { Alert30 }
