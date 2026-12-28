import type { AppGroup, BatteryThresholdEvent, RuleAction, RuleTrigger, SystemEventName } from '../types/domain'

/** Increment when the shared automation extension contracts make a breaking change. */
export const AUTOMATION_CONTRACT_VERSION = 1 as const

export interface ValidationIssue {
  path: string
  code: string
  message: string
}

export type ValidationResult<T> =
  | { success: true; value: T; issues: [] }
  | { success: false; issues: ValidationIssue[] }

export type ActionType = RuleAction['type']
export type ActionOf<T extends ActionType> = Extract<RuleAction, { type: T }>
export type AnyActionDefinition<Context = unknown> = {
  [Type in ActionType]: ActionDefinition<Type, Context>
}[ActionType]

export interface ActionSimulationContext {
  ruleId?: string
  ruleName?: string
}

export interface ActionSimulation {
  actionType: ActionType
  description: string
  changesSystemState: boolean
  reversible: boolean
}

export interface ActionExecutionResult {
  ok: boolean
  message?: string
  suggestedFix?: string | null
  undoToken?: unknown
}

export type ActionUndoStatus = 'undone' | 'notNeeded' | 'notSupported' | 'failed'

export interface ActionUndoResult {
  status: ActionUndoStatus
  message: string
  suggestedFix?: string | null
}

export type MaybePromise<T> = T | Promise<T>

/**
 * Versioned action plug-in contract. Simulations must describe effects without
 * performing them; execute is the only method that may change system state.
 */
export interface ActionDefinition<Type extends ActionType = ActionType, Context = unknown> {
  version: typeof AUTOMATION_CONTRACT_VERSION
  type: Type
  validate(input: unknown): ValidationResult<ActionOf<Type>>
  describe(action: ActionOf<Type>): string
  simulate(action: ActionOf<Type>, context?: ActionSimulationContext): ActionSimulation
  execute(action: ActionOf<Type>, context: Context): MaybePromise<ActionExecutionResult>
  undo(action: ActionOf<Type>, context: Context, token?: unknown): MaybePromise<ActionUndoResult>
}

export type TriggerType = RuleTrigger['type']
export type TriggerOf<Type extends TriggerType> = Type extends 'appOpens' | 'appCloses'
  ? Extract<RuleTrigger, { type: 'appOpens' | 'appCloses' }>
  : Extract<RuleTrigger, { type: Type }>
export type AnyTriggerDefinition = {
  [Type in TriggerType]: TriggerDefinition<Type>
}[TriggerType]

export type TriggerEvent =
  | { type: 'app'; state: 'open' | 'close'; exeName: string; path?: string | null; windowTitle?: string | null; commandLine?: string | null; appId?: string | null; appGroups?: AppGroup[] }
  | { type: 'schedule'; now: Date; lastFiredAt: number | null }
  | { type: 'battery'; thresholdId: string; event: BatteryThresholdEvent; percent: number; minutesRemaining: number | null; pluggedIn: boolean }
  | { type: 'system'; event: SystemEventName; networkName?: string | null; deviceName?: string | null; idleMinutes?: number }
  | { type: 'file'; event: 'created' | 'changed' | 'deleted'; path: string }
  | { type: 'plugin'; pluginId: string; triggerId: string; payload?: Record<string, unknown> }

export interface TriggerDefinition<Type extends TriggerType = TriggerType> {
  version: typeof AUTOMATION_CONTRACT_VERSION
  type: Type
  validate(input: unknown): ValidationResult<TriggerOf<Type>>
  describe(trigger: TriggerOf<Type>): string
  matches(trigger: TriggerOf<Type>, event: TriggerEvent): boolean
}

export interface ConditionEvaluation {
  satisfied: boolean
  reason?: string
}

export interface ConditionDefinition<Condition = unknown, Context = unknown> {
  version: typeof AUTOMATION_CONTRACT_VERSION
  type: string
  validate(input: unknown): ValidationResult<Condition>
  describe(condition: Condition): string
  evaluate(condition: Condition, context: Context): MaybePromise<ConditionEvaluation>
}

export interface RegistryDefinition {
  version: typeof AUTOMATION_CONTRACT_VERSION
  type: string
}

