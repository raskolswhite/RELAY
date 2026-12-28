import type { RuleAction, RuleRow } from '../../shared/types/domain'

/** Loop protection (spec §6.8): directed graph of rule->rule edges; reject cycles at save/enable. */

export interface LoopEdge {
  from: string
  to: string
  via: string
}

function exeNameOf(p: string): string {
  return p.replace(/^.*[\\/]/, '')
}

function collectStartTargets(actions: RuleAction[]): string[] {
  const out: string[] = []
  for (const a of actions) {
    if (a.type === 'startApp') out.push(exeNameOf(a.exePath).toLowerCase())
  }
  return out
}

function collectCloseTargets(actions: RuleAction[], closeEvenIfNotStarted: boolean, startActions: RuleAction[]): string[] {
  const out: string[] = []
  for (const a of actions) {
    if (a.type === 'closeApp') out.push(a.exeName.toLowerCase())
  }
  if (closeEvenIfNotStarted) {
    for (const a of startActions) {
      if (a.type === 'startApp') out.push(exeNameOf(a.exePath).toLowerCase())
    }
  }
  return out
}

/**
 * Build edges: A -> B when A starts an app B watches with appOpens, or
 * A closes an app (including reverse closes) B watches with appCloses.
 * runCommand is ignored (spec §6.8).
 */
export function buildLoopEdges(rules: RuleRow[]): LoopEdge[] {
  const edges: LoopEdge[] = []
  for (const a of rules) {
    if (a.deleted_at) continue
    const starts = collectStartTargets(a.actions)
    const closes = collectCloseTargets(a.actions, a.close_even_if_not_started, a.actions)
    for (const b of rules) {
      if (b.deleted_at || (b.trigger.type !== 'appOpens' && b.trigger.type !== 'appCloses')) continue
      const watches = b.trigger.exeName.toLowerCase()
      if ((starts.includes(watches) && b.trigger.type === 'appOpens') || (closes.includes(watches) && b.trigger.type === 'appCloses')) {
        edges.push({ from: a.id, to: b.id, via: watches })
      }
    }
  }
  return edges
}

export interface CycleError {
  hasCycle: true
  description: string
}

export function detectCycle(rules: RuleRow[]): CycleError | null {
  const edges = buildLoopEdges(rules)
  const byId = new Map(rules.filter((r) => !r.deleted_at).map((r) => [r.id, r.name]))
  const adj = new Map<string, { to: string; via: string }[]>()
  for (const e of edges) {
    const arr = adj.get(e.from) ?? []
    arr.push({ to: e.to, via: e.via })
    adj.set(e.from, arr)
  }
  const GRAY = 1
  const BLACK = 2
  const color = new Map<string, number>()
  const path: { id: string; via: string }[] = []

  let found: string | null = null
  const visit = (id: string): void => {
    if (found) return
    color.set(id, GRAY)
    path.push({ id, via: '' })
    for (const { to, via } of adj.get(id) ?? []) {
      path[path.length - 1] = { id, via }
      if (color.get(to) === GRAY) {
        const startIdx = path.findIndex((p) => p.id === to)
        found = path.slice(startIdx).map((p) => `${byId.get(p.id) ?? p.id} (${p.via})`).join(' -> ') + ` -> ${byId.get(to) ?? to}`
        return
      }
      if (color.get(to) !== BLACK) visit(to)
      if (found) return
    }
    path.pop()
    color.set(id, BLACK)
  }
  for (const r of rules) {
    if (!r.deleted_at && color.get(r.id) !== BLACK) visit(r.id)
    if (found) break
  }
  if (!found) return null
  return { hasCycle: true, description: found }
}
