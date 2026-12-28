import { XMLParser } from 'fast-xml-parser'
import type { RuleAction, RuleTrigger } from '../../shared/types/domain'
import type { ImportSummary } from '../../shared/types/domain'
import { splitLegacyArgumentString } from '../../shared/utils/arguments'

/** Task Scheduler XML import (spec §9). */

interface ConvertedTask {
  name: string
  trigger: RuleTrigger | null
  actions: RuleAction[]
  runAsAdmin: boolean
}

export interface ParseResult {
  tasks: ConvertedTask[]
  summary: Omit<ImportSummary, 'createdRuleIds'>
}

interface TsTrigger {
  TimeTrigger?: TsNode
  CalendarTrigger?: TsNode | TsNode[]
  BootTrigger?: unknown
  LogonTrigger?: unknown
  IdleTrigger?: unknown
  EventTrigger?: unknown
  RegistrationTrigger?: unknown
  SessionStateChangeTrigger?: unknown
  [k: string]: unknown
}

interface TsNode {
  StartBoundary?: string
  DaysInterval?: number | string
  ScheduleByDay?: TsNode
  ScheduleByWeek?: TsNode
  WeeksInterval?: number | string
  DaysOfWeek?: string
  Enabled?: string | boolean
  [k: string]: unknown
}

interface TsAction {
  Exec?: { Command?: string; Arguments?: string }
  ComHandlerAction?: unknown
  SendEmail?: unknown
  ShowMessage?: unknown
  [k: string]: unknown
}

function text(v: unknown): string | undefined {
  if (v == null) return undefined
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (typeof v === 'object' && '#text' in (v as Record<string, unknown>)) return String((v as Record<string, unknown>)['#text'])
  return undefined
}

/** Day-of-week bitfield from Task Scheduler (Sunday=1 ... Saturday=64). */
const TS_DAYS: { mask: number; weekday: number }[] = [
  { mask: 1, weekday: 0 },
  { mask: 2, weekday: 1 },
  { mask: 4, weekday: 2 },
  { mask: 8, weekday: 3 },
  { mask: 16, weekday: 4 },
  { mask: 32, weekday: 5 },
  { mask: 64, weekday: 6 }
]

export function parseTaskSchedulerXml(xml: string): ParseResult {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', parseAttributeValue: true, parseTagValue: true })
  const doc = parser.parse(xml)
  const tasksNode = doc?.Tasks?.Task ?? doc?.Task
  const tasks: (Record<string, unknown> & { Actions?: TsAction; Triggers?: TsTrigger; Principal?: { RunLevel?: string }; Settings?: unknown })[] = Array.isArray(tasksNode) ? tasksNode : tasksNode ? [tasksNode] : []

  const converted: ConvertedTask[] = []
  const summaryConverted: ImportSummary['converted'] = []
  const notConverted: ImportSummary['notConverted'] = []

  for (const task of tasks) {
    const name = text((task as Record<string, unknown>)['@_name'] ?? (task as Record<string, unknown>).name) ?? 'Imported task'
    const triggers = (task.Triggers ?? {}) as TsTrigger
    const actionsNode = (task.Actions ?? {}) as TsAction
    const runLevel = text(task.Principal?.RunLevel)
    const runAsAdmin = runLevel === 'HighestAvailable'

    let trigger: RuleTrigger | null = null
    const timeT = triggers.TimeTrigger
    const calT = Array.isArray(triggers.CalendarTrigger) ? triggers.CalendarTrigger[0] : triggers.CalendarTrigger
    if (timeT) {
      const start = text(timeT.StartBoundary)
      const at = start ? start.slice(0, 16) : new Date().toISOString().slice(0, 16)
      trigger = { type: 'time', mode: 'once', at }
      summaryConverted.push({ element: `TimeTrigger on ${name}`, detail: at, reason: 'Converted to a once time trigger' })
    } else if (calT && calT.ScheduleByDay) {
      const interval = Number(text(calT.ScheduleByDay.DaysInterval) ?? '1')
      if (interval === 1) {
        const time = timeFromBoundary(text(calT.StartBoundary))
        trigger = { type: 'time', mode: 'daily', time }
        summaryConverted.push({ element: `CalendarTrigger (daily) on ${name}`, detail: time, reason: 'Converted to a daily time trigger' })
      } else {
        notConverted.push({ element: `CalendarTrigger (every ${interval} days) on ${name}`, detail: '', reason: 'Only daily tasks with DaysInterval of 1 are converted' })
      }
    } else if (calT && calT.ScheduleByWeek) {
      const daysMask = Number(text(calT.ScheduleByWeek.DaysOfWeek) ?? '0')
      const weekdays = TS_DAYS.filter((d) => daysMask & d.mask).map((d) => d.weekday)
      if (weekdays.length > 0) {
        const time = timeFromBoundary(text(calT.StartBoundary))
        trigger = { type: 'time', mode: 'weekly', weekdays, time }
        summaryConverted.push({ element: `CalendarTrigger (weekly) on ${name}`, detail: `${weekdays.length} day(s) at ${time}`, reason: 'Converted to a weekly time trigger' })
      } else {
        notConverted.push({ element: `CalendarTrigger (weekly) on ${name}`, detail: '', reason: 'No days of week selected' })
      }
    } else {
      notConverted.push({ element: `Trigger on ${name}`, detail: '', reason: 'Trigger type is not TimeTrigger or a daily/weekly CalendarTrigger' })
    }

    const actions: RuleAction[] = []
    const exec = actionsNode.Exec
    if (exec && text(exec.Command)) {
      actions.push({
        type: 'runCommand',
        exePath: String(text(exec.Command)),
        args: text(exec.Arguments) ? splitLegacyArgumentString(String(text(exec.Arguments))) : [],
        windowMode: 'hidden',
        runAsAdmin
      })
      summaryConverted.push({ element: `Exec on ${name}`, detail: String(text(exec.Command)), reason: runAsAdmin ? 'Converted to runCommand with Run as administrator' : 'Converted to runCommand' })
    } else {
      notConverted.push({ element: `Action on ${name}`, detail: '', reason: 'Only Exec actions are converted' })
    }
    for (const other of ['ComHandlerAction', 'SendEmail', 'ShowMessage']) {
      if (actionsNode[other]) {
        notConverted.push({ element: `${other} on ${name}`, detail: '', reason: 'Action type is not supported' })
      }
    }
    for (const other of ['BootTrigger', 'LogonTrigger', 'IdleTrigger', 'EventTrigger', 'RegistrationTrigger', 'SessionStateChangeTrigger']) {
      if (triggers[other]) {
        notConverted.push({ element: other, detail: name, reason: 'Trigger type is not supported' })
      }
    }

    if (trigger && actions.length > 0) {
      converted.push({ name, trigger, actions, runAsAdmin })
    } else {
      notConverted.push({ element: name, detail: '', reason: 'No convertible trigger or action' })
    }
  }

  return { tasks: converted, summary: { converted: summaryConverted, notConverted } }
}

function timeFromBoundary(boundary: string | undefined): string {
  if (!boundary) return '08:00'
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(boundary)
  return m ? m[2] : '08:00'
}
