import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc/contract'
import type { CreateUserTemplateInput, TemplateRequirement, TemplateRequirementStatus } from '../../shared/types/domain'
import type { UserTemplateRepository } from '../services/repositories.service'
import { fail, ok, validate } from './handlers.util'

export function registerTemplatesIpcHandlers(templates: UserTemplateRepository, getRequirements: (requirements: TemplateRequirement[]) => Promise<TemplateRequirementStatus>): void {
  ipcMain.handle(IPC.TEMPLATES_LIST, (_event, input: unknown) => {
    try {
      validate(IPC.TEMPLATES_LIST, input)
      return ok(templates.list())
    } catch (error) {
      return fail(error)
    }
  })

  ipcMain.handle(IPC.TEMPLATES_CREATE, (_event, input: unknown) => {
    try {
      const data = validate<CreateUserTemplateInput>(IPC.TEMPLATES_CREATE, input)
      return ok(templates.create(data))
    } catch (error) {
      return fail(error)
    }
  })

  ipcMain.handle(IPC.TEMPLATES_DELETE, (_event, input: unknown) => {
    try {
      const { id } = validate<{ id: string }>(IPC.TEMPLATES_DELETE, input)
      if (!templates.delete(id)) throw new Error('Template not found')
      return ok(undefined)
    } catch (error) {
      return fail(error)
    }
  })
  ipcMain.handle(IPC.TEMPLATES_REQUIREMENTS, async (_event, input: unknown) => {
    try {
      const { requirements } = validate<{ requirements: TemplateRequirement[] }>(IPC.TEMPLATES_REQUIREMENTS, input)
      return ok(await getRequirements(requirements))
    } catch (error) { return fail(error) }
  })
}
