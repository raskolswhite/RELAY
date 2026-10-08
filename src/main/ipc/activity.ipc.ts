import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc/contract'
import type { ActivityRepository } from '../services/repositories.service'
import type { Counts } from '../../shared/types/domain'
import { ok, fail } from './handlers.util'

interface ActivityIpcDeps {
  activity: ActivityRepository
  rules: { list: () => RuleRow[] }
}

type RuleRow = {
  id: string
  enabled: boolean
  status: string
  consecutive_failures: number
}

export function registerActivityIpcHandlers(deps: ActivityIpcDeps): void {
  const { activity, rules } = deps

  ipcMain.handle(IPC.ACTIVITY_LIST, (_e, input: { page: number; pageSize: number; filterRule?: string | null; filterResult?: string | null }) => {
    try {
      return ok(activity.list(input.page, input.pageSize, input.filterRule ?? null, input.filterResult ?? null))
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.ACTIVITY_CLEAR, () => {
    try {
      activity.clear()
      return ok(undefined)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.COUNTS, () => {
    try {
      const all = rules.list()
      const counts: Counts = {
        total: all.length,
        on: all.filter((r) => r.enabled).length,
        off: all.filter((r) => !r.enabled).length,
        broken: all.filter((r) => r.status === 'errored' || r.consecutive_failures > 0).length
      }
      return ok(counts)
    } catch (e) {
      return fail(e)
    }
  })
}