import type { RuleAction, RuleTrigger } from '../types/domain'
import type {
  ActionDefinition,
  ActionExecutionResult,
  ActionOf,
  ActionSimulation,
  ActionSimulationContext,
  ActionType,
  ActionUndoResult,
  AnyActionDefinition,
  AnyTriggerDefinition,
  ConditionDefinition,
  RegistryDefinition,
  TriggerDefinition,
  TriggerEvent,
  TriggerOf,
  TriggerType,
  ValidationIssue,
  ValidationResult
} from './contracts'

/** Stable registry errors let callers and tests report duplicate plug-ins consistently. */
export function duplicateDefinitionError(registry: string, type: string): Error {
  return new Error(`Duplicate registry entry: ${registry}.${type}`)
}

export class DefinitionRegistry<Definition extends RegistryDefinition> {
  private readonly definitions = new Map<string, Definition>()

  constructor(private readonly name: string) {}

  register(definition: Definition): Definition {
    if (this.definitions.has(definition.type)) throw duplicateDefinitionError(this.name, definition.type)
    this.definitions.set(definition.type, definition)
    return definition
  }

  get(type: string): Definition | undefined {
    return this.definitions.get(type)
  }

  has(type: string): boolean {
    return this.definitions.has(type)
  }

  list(): Definition[] {
    return [...this.definitions.values()]
  }
}

export class ActionRegistry<Context = unknown> {
  private readonly definitions = new Map<ActionType, AnyActionDefinition<Context>>()

  register<Type extends ActionType>(definition: ActionDefinition<Type, Context>): ActionDefinition<Type, Context> {
    if (this.definitions.has(definition.type)) throw duplicateDefinitionError('actions', definition.type)
    this.definitions.set(definition.type, definition as AnyActionDefinition<Context>)
    return definition
  }

  get<Type extends ActionType>(type: Type): ActionDefinition<Type, Context> | undefined {
    return this.definitions.get(type) as ActionDefinition<Type, Context> | undefined
  }

  has(type: string): type is ActionType {
    return this.definitions.has(type as ActionType)
  }

  list(): AnyActionDefinition<Context>[] {
    return [...this.definitions.values()]
  }

  validate<Type extends ActionType>(type: Type, input: unknown): ValidationResult<ActionOf<Type>> {
    const definition = this.get(type)
    if (!definition) return invalidDefinitionResult(type) as ValidationResult<ActionOf<Type>>
    return definition.validate(input)
  }

  simulate(action: RuleAction, context?: ActionSimulationContext): ActionSimulation {
    const definition = this.get(action.type)
    if (!definition) throw new Error(`No action definition registered for "${action.type}"`)
    return definition.simulate(action as never, context)
  }

  execute(action: RuleAction, context: Context): Promise<ActionExecutionResult> | ActionExecutionResult {
    const definition = this.get(action.type)
    if (!definition) return { ok: false, message: `No action handler registered for "${action.type}"` }
    return definition.execute(action as never, context)
  }

  undo(action: RuleAction, context: Context, token?: unknown): Promise<ActionUndoResult> | ActionUndoResult {
    const definition = this.get(action.type)
    if (!definition) {
      return { status: 'notSupported', message: `No undo handler registered for "${action.type}"` }
    }
    return definition.undo(action as never, context, token)
  }
}

export class TriggerRegistry {
  private readonly definitions = new Map<TriggerType, AnyTriggerDefinition>()

  register<Type extends TriggerType>(definition: TriggerDefinition<Type>): TriggerDefinition<Type> {
    if (this.definitions.has(definition.type)) throw duplicateDefinitionError('triggers', definition.type)
    this.definitions.set(definition.type, definition as AnyTriggerDefinition)
    return definition
  }

  get<Type extends TriggerType>(type: Type): TriggerDefinition<Type> | undefined {
    return this.definitions.get(type) as TriggerDefinition<Type> | undefined
  }

  has(type: string): type is TriggerType {
    return this.definitions.has(type as TriggerType)
  }

  list(): AnyTriggerDefinition[] {
    return [...this.definitions.values()]
  }

  validate<Type extends TriggerType>(type: Type, input: unknown): ValidationResult<TriggerOf<Type>> {
    const definition = this.get(type)
    if (!definition) return invalidDefinitionResult(type) as ValidationResult<TriggerOf<Type>>
    return definition.validate(input)
  }

  matches(trigger: RuleTrigger, event: TriggerEvent): boolean {
    const definition = this.get(trigger.type)
    return definition ? definition.matches(trigger as never, event) : false
  }
}

type AnyConditionDefinition = ConditionDefinition<unknown, unknown>

export class ConditionRegistry {
  private readonly definitions = new Map<string, AnyConditionDefinition>()

  register<Condition, Context>(definition: ConditionDefinition<Condition, Context>): ConditionDefinition<Condition, Context> {
    if (this.definitions.has(definition.type)) throw duplicateDefinitionError('conditions', definition.type)
    this.definitions.set(definition.type, definition as AnyConditionDefinition)
    return definition
  }

  get<Condition = unknown, Context = unknown>(type: string): ConditionDefinition<Condition, Context> | undefined {
    return this.definitions.get(type) as ConditionDefinition<Condition, Context> | undefined
  }

  has(type: string): boolean {
    return this.definitions.has(type)
  }

  list(): AnyConditionDefinition[] {
    return [...this.definitions.values()]
  }
}

export class AutomationRegistry<ActionContext = unknown> {
  readonly actions = new ActionRegistry<ActionContext>()
  readonly triggers = new TriggerRegistry()
  readonly conditions = new ConditionRegistry()
}

function invalidDefinitionResult(type: string): ValidationResult<never> {
  const issue: ValidationIssue = {
    path: 'type',
    code: 'unregistered',
    message: `No definition registered for "${type}"`
  }
  return { success: false, issues: [issue] }
}

