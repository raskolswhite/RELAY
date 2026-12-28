import type { FileEventTrigger } from '../../src/shared/types/domain'
import type { FileEventSource, FileTriggerOccurrence, FileTriggerSubscription, SystemEventSource, SystemTriggerOccurrence, SystemTriggerSubscription } from '../../src/main/services/external-triggers.service'

export class FakeSystemEventSource implements SystemEventSource {
  private listener: ((event: SystemTriggerOccurrence) => void) | null = null
  private subscriptions: SystemTriggerSubscription[] = []

  start(listener: (event: SystemTriggerOccurrence) => void): void { this.listener = listener }
  configure(subscriptions: SystemTriggerSubscription[]): void { this.subscriptions = subscriptions }
  stop(): void { this.listener = null; this.subscriptions = [] }

  emit(event: SystemTriggerOccurrence): void {
    if (this.subscriptions.some(({ trigger }) => trigger.event === event.event)) this.listener?.(event)
  }
}

export class FakeFileEventSource implements FileEventSource {
  private listener: ((event: FileTriggerOccurrence) => void) | null = null
  private subscriptions: FileTriggerSubscription[] = []

  start(listener: (event: FileTriggerOccurrence) => void): void { this.listener = listener }
  configure(subscriptions: FileTriggerSubscription[]): void { this.subscriptions = subscriptions }
  stop(): void { this.listener = null; this.subscriptions = [] }

  emit(ruleId: string, triggerIndex: number, event: FileTriggerOccurrence['event'], filePath: string): void {
    const subscription = this.subscriptions.find((item) => item.ruleId === ruleId && item.triggerIndex === triggerIndex)
    if (!subscription || !(subscription.trigger as FileEventTrigger).events.includes(event)) return
    this.listener?.({ ruleId, triggerIndex, event, path: filePath })
  }
}
