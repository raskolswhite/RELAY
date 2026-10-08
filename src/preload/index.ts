import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '../shared/ipc/contract'
import type { WindowApi } from '../shared/ipc/contract'

/** Typed API through contextBridge only (spec §12). */

function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(channel, ...args) as Promise<T>
}

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: unknown, payload: unknown): void => cb(payload as T)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: WindowApi = {
  rulesList: () => invoke(IPC.RULES_LIST),
  rulesGet: (id) => invoke(IPC.RULES_GET, id),
  rulesCreate: (rule) => invoke(IPC.RULES_CREATE, rule),
  rulesUpdate: (id, patch) => invoke(IPC.RULES_UPDATE, { id, patch }),
  rulesDelete: (id) => invoke(IPC.RULES_DELETE, { id }),
  rulesDeleteUndo: (id) => invoke(IPC.RULES_DELETE_UNDO, { id }),
  rulesSetEnabled: (id, enabled) => invoke(IPC.RULES_SET_ENABLED, { id, enabled }),
  rulesTest: (id) => invoke(IPC.RULES_TEST, { id }),
  activityList: (page, pageSize, filterRule, filterResult) => invoke(IPC.ACTIVITY_LIST, { page, pageSize, filterRule: filterRule ?? null, filterResult: filterResult ?? null }),
  activityClear: () => invoke(IPC.ACTIVITY_CLEAR),
  filesList: () => invoke(IPC.FILES_LIST),
  counts: () => invoke(IPC.COUNTS),
  engineState: () => invoke(IPC.ENGINE_STATE),
  settingsGet: () => invoke(IPC.SETTINGS_GET),
  settingsUpdate: (patch) => invoke(IPC.SETTINGS_UPDATE, { patch }),
  importFile: (path) => invoke(IPC.IMPORT_FILE, { path }),
  exportRules: () => invoke(IPC.EXPORT_RULES),
  appsRunning: () => invoke(IPC.PROCESSES_RUNNING),
  appsInstalled: () => invoke(IPC.APPS_INSTALLED),
  appsBrowse: () => invoke(IPC.APPS_BROWSE),
  appIcon: (path, size) => invoke(IPC.APP_ICON, { path, size }),
  showError: (title, body) => invoke(IPC.SHOW_ERROR, { title, body }),
  onFired: (cb) => subscribe(IPC.EVENT_FIRED, cb),
  onFailure: (cb) => subscribe(IPC.EVENT_FAILURE, cb),
  onPaused: (cb) => subscribe(IPC.EVENT_PAUSED, cb),
  onImport: (cb) => subscribe(IPC.EVENT_IMPORT, cb),
  onUndoDelete: (cb) => subscribe(IPC.EVENT_UNDO_DELETE, cb),
  onEngineState: (cb) => subscribe(IPC.EVENT_STATE, cb),
  onboardingDone: () => invoke(IPC.ONBOARDING_DONE)
}

contextBridge.exposeInMainWorld('api', api)
