import type { RuleAction, RuleTrigger } from '../../../shared/types/domain'

/** Keys are the complete action/trigger/condition editor surfaces in the rule builder. */
export const BUILDER_ACTION_EDITORS: Record<RuleAction['type'], true> = {
  startApp: true,
  closeApp: true,
  runCommand: true,
  wait: true,
  notify: true,
  systemAction: true,
  windowAction: true,
  processAction: true,
  fileWebAction: true,
  promptAction: true,
  flowAction: true,
  pluginAction: true
}

export const BUILDER_TRIGGER_EDITORS: Record<RuleTrigger['type'], true> = {
  appOpens: true,
  appCloses: true,
  time: true,
  battery: true,
  systemEvent: true,
  fileEvent: true,
  pluginEvent: true
}

/** Empty today; the same registry parity test requires an editor when conditions are added. */
export const BUILDER_CONDITION_EDITORS: Record<string, true> = {}
