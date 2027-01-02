import { ActionSchema, TriggerSchema } from '@shared/ipc/schemas'
import type { RuleAction, RuleCondition, RuleTrigger } from '@shared/types/domain'
import type { BuilderState, WizardStepId } from './rule-builder-types'

export interface StepValidationResult {
  valid: boolean
  reason: string | null
}

const OK: StepValidationResult = { valid: true, reason: null }

function fail(reason: string): StepValidationResult {
  return { valid: false, reason }
}

const EXE_NAME_REGEX = /^[A-Za-z0-9 ._()\-[\]]+\.exe$/i

export function validateTriggerStep(trigger: RuleTrigger, labelPrefix = ''): StepValidationResult {
  const prefix = labelPrefix ? `${labelPrefix}: ` : ''

  if (trigger.type === 'appOpens' || trigger.type === 'appCloses') {
    const mode = trigger.match?.mode
    if (mode === 'group') {
      return trigger.match?.pattern?.trim()
        ? OK
        : fail(`${prefix}Choose a saved app group before continuing.`)
    }
    if (mode === 'windowTitle') {
      return trigger.match?.pattern?.trim()
        ? OK
        : fail(`${prefix}Enter a window title pattern before continuing.`)
    }
    if (mode === 'commandLine') {
      return trigger.match?.pattern?.trim()
        ? OK
        : fail(`${prefix}Enter a command-line pattern before continuing.`)
    }
    if (mode === 'appId') {
      return trigger.match?.pattern?.trim()
        ? OK
        : fail(`${prefix}Choose a Store app or enter its app ID before continuing.`)
    }
    const exeName = trigger.exeName.trim()
    if (!exeName) {
      return fail(`${prefix}Choose an app to watch before continuing.`)
    }
    if (!EXE_NAME_REGEX.test(exeName)) {
      return fail(`${prefix}Executable name must end with .exe (for example, notepad.exe).`)
    }
    return OK
  }

  if (trigger.type === 'fileEvent') {
    if (!trigger.folderPath.trim()) {
      return fail(`${prefix}Enter a folder path to watch before continuing.`)
    }
    if (!trigger.events.length) {
      return fail(`${prefix}Select at least one file event (created, changed, or deleted).`)
    }
    return OK
  }

  if (trigger.type === 'battery') {
    if (!trigger.thresholds.length) {
      return fail(`${prefix}Add at least one battery condition before continuing.`)
    }
  }

  if (trigger.type === 'systemEvent') {
    if (trigger.event === 'idle' && (!trigger.idleMinutes || trigger.idleMinutes < 1)) {
      return fail(`${prefix}Enter how many minutes the PC must be idle (at least 1).`)
    }
    if ((trigger.event === 'wifiTrusted' || trigger.event === 'wifiUntrusted') && !trigger.trustedNetworkNames?.length) {
      return fail(`${prefix}Add at least one trusted Wi-Fi network name.`)
    }
  }

  if (trigger.type === 'pluginEvent') {
    if (!trigger.pluginId.trim() || !trigger.triggerId.trim()) {
      return fail(`${prefix}Choose a plug-in and event trigger before continuing.`)
    }
  }

  const parsed = TriggerSchema.safeParse(trigger)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return fail(`${prefix}${issue?.message || 'Complete all required trigger fields before continuing.'}`)
  }

  return OK
}

export function validateActionItem(action: RuleAction, stepNumber: number, groupLabel = 'Step'): StepValidationResult {
  const prefix = `${groupLabel} ${stepNumber}`

  if (action.type === 'startApp') {
    if (!action.exePath.trim()) {
      return fail(`${prefix} (Start app): Choose an app to open or enter its .exe path.`)
    }
    return OK
  }

  if (action.type === 'closeApp') {
    if (action.appGroupId) return OK
    const exeName = action.exeName.trim()
    if (!exeName) {
      return fail(`${prefix} (Close app): Choose an app to close or enter its .exe name.`)
    }
    if (!EXE_NAME_REGEX.test(exeName)) {
      return fail(`${prefix} (Close app): Executable name must end with .exe (for example, discord.exe).`)
    }
    return OK
  }

  if (action.type === 'runCommand') {
    if (!action.exePath.trim()) {
      return fail(`${prefix} (Program / script): Choose a program or script file.`)
    }
  }

  if (action.type === 'notify' && !action.text.trim()) {
    return fail(`${prefix} (Notify): Enter a notification message.`)
  }

  if (action.type === 'wait' && (!Number.isFinite(action.seconds) || action.seconds < 1)) {
    return fail(`${prefix} (Wait): Enter at least 1 second.`)
  }

  if (action.type === 'pluginAction' && (!action.pluginId.trim() || !action.actionId.trim())) {
    return fail(`${prefix} (Plug-in action): Select a plug-in and action.`)
  }

  if (action.type === 'fileWebAction') {
    if (['openUrl', 'openPath', 'copy', 'move', 'recycle', 'backup', 'webhook'].includes(action.operation) && !action.sourcePath?.trim()) {
      return fail(`${prefix} (File / web): Enter a source path or URL.`)
    }
    if (['copy', 'move', 'backup'].includes(action.operation) && !action.destinationPath?.trim()) {
      return fail(`${prefix} (File / web): Enter a destination folder.`)
    }
  }

  if (action.type === 'windowAction' && action.operation === 'openOnMonitor' && !action.exePath?.trim()) {
    return fail(`${prefix} (Window / desktop): Choose an app path to open on the selected display.`)
  }

  if (action.type === 'processAction' && !action.exeName?.trim() && !action.pid) {
    return fail(`${prefix} (Process control): Enter an executable name or process ID.`)
  }

  if (action.type === 'promptAction' && !action.text.trim()) {
    return fail(`${prefix} (Prompt / input): Enter the message or text to use.`)
  }

  if (action.type === 'flowAction') {
    if (action.operation === 'runRule' && !action.ruleId?.trim()) {
      return fail(`${prefix} (Flow control): Enter or choose a rule ID to run.`)
    }
    if ((action.operation === 'enterMode' || action.operation === 'leaveMode') && !action.modeId?.trim()) {
      return fail(`${prefix} (Flow control): Enter or choose a mode ID.`)
    }
    if (action.operation === 'repeat' && (!action.repeatCount || action.repeatCount < 1)) {
      return fail(`${prefix} (Flow control): Enter a repeat count of at least 1.`)
    }
  }

  const parsed = ActionSchema.safeParse(action)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return fail(`${prefix}: ${issue?.message || 'Complete all required fields for this action.'}`)
  }

  return OK
}

export function validateActionsStep(actions: RuleAction[]): StepValidationResult {
  if (actions.length === 0) {
    return fail('Add at least one action before continuing.')
  }
  for (let i = 0; i < actions.length; i++) {
    const result = validateActionItem(actions[i], i + 1, 'Action step')
    if (!result.valid) return result
  }
  return OK
}

function validateCondition(condition: RuleCondition, index: number): StepValidationResult {
  const prefix = `Condition ${index + 1}`
  if (condition.type === 'appRunning' && !condition.app.pattern.trim()) {
    return fail(`${prefix} (App running): Choose an app or enter a match pattern.`)
  }
  if (condition.type === 'modeActive' && !condition.modeId.trim()) {
    return fail(`${prefix} (Mode active): Enter the required mode name or ID.`)
  }
  if (condition.type === 'idle' && (!condition.minutes || condition.minutes < 1)) {
    return fail(`${prefix} (Idle time): Enter at least 1 minute.`)
  }
  if (condition.type === 'timeWindow' && (!condition.start || !condition.end)) {
    return fail(`${prefix} (Time window): Set both a start and end time.`)
  }
  return OK
}

export function validateGuardsStep(state: BuilderState): StepValidationResult {
  for (let i = 0; i < state.conditions.length; i++) {
    const result = validateCondition(state.conditions[i], i)
    if (!result.valid) return result
  }
  for (let i = 0; i < state.additionalTriggers.length; i++) {
    const result = validateTriggerStep(state.additionalTriggers[i], `Extra trigger ${i + 1}`)
    if (!result.valid) return result
  }
  return OK
}

export function validatePolishStep(state: BuilderState): StepValidationResult {
  for (let i = 0; i < state.onCloseActions.length; i++) {
    const result = validateActionItem(state.onCloseActions[i], i + 1, 'On-close step')
    if (!result.valid) return result
  }
  return OK
}

export function validateWizardStep(stepId: WizardStepId, state: BuilderState): StepValidationResult {
  switch (stepId) {
    case 'trigger': return validateTriggerStep(state.trigger)
    case 'actions': return validateActionsStep(state.actions)
    case 'guards': return validateGuardsStep(state)
    case 'polish': return validatePolishStep(state)
    case 'review': return OK
  }
}

export const WIZARD_STEP_ORDER: WizardStepId[] = ['trigger', 'actions', 'guards', 'polish', 'review']

/** Returns the first incomplete required step blocking navigation to `targetStep`, or OK if allowed. */
export function validateCanNavigateToStep(
  currentStep: WizardStepId,
  targetStep: WizardStepId,
  state: BuilderState
): { valid: boolean; reason: string | null; blockingStep: WizardStepId | null } {
  const currentIndex = WIZARD_STEP_ORDER.indexOf(currentStep)
  const targetIndex = WIZARD_STEP_ORDER.indexOf(targetStep)

  // Always allow navigating backwards or staying on the same step.
  if (targetIndex <= currentIndex) {
    return { valid: true, reason: null, blockingStep: null }
  }

  for (let i = 0; i < targetIndex; i++) {
    const stepId = WIZARD_STEP_ORDER[i]
    const check = validateWizardStep(stepId, state)
    if (!check.valid) {
      return { valid: false, reason: check.reason, blockingStep: stepId }
    }
  }

  return { valid: true, reason: null, blockingStep: null }
}
