import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { IPC } from '../shared/ipc/contract'
import type { RelayWindowApi, WindowApi, WindowState } from '../shared/ipc/contract'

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
  rulesHistory: (id) => invoke(IPC.RULES_HISTORY, id),
  rulesHistoryRestore: (id, historyId) => invoke(IPC.RULES_HISTORY_RESTORE, { id, historyId }),
  rulesCreate: (rule) => invoke(IPC.RULES_CREATE, rule),
  rulesUpdate: (id, patch) => invoke(IPC.RULES_UPDATE, { id, patch }),
  rulesDelete: (id) => invoke(IPC.RULES_DELETE, { id }),
  rulesDeleteUndo: (id) => invoke(IPC.RULES_DELETE_UNDO, { id }),
  rulesSetEnabled: (id, enabled) => invoke(IPC.RULES_SET_ENABLED, { id, enabled }),
  rulesSnooze: (id, minutes) => invoke(IPC.RULES_SNOOZE, { id, minutes }),
  rulesSetPinned: (id, pinned) => invoke(IPC.RULES_SET_PINNED, { id, pinned }),
  rulesReorder: (orderedIds) => invoke(IPC.RULES_REORDER, { orderedIds }),
  rulesBulkUpdate: (ids, patch) => invoke(IPC.RULES_BULK_UPDATE, { ids, patch }),
  rulesPreview: (input) => invoke(IPC.RULES_PREVIEW, input),
  rulesRun: (id, confirmed) => invoke(IPC.RULES_RUN, { id, confirmed }),
  rulesCreateShortcut: (id, target) => invoke(IPC.RULES_CREATE_SHORTCUT, { id, target }),
  templatesList: () => invoke(IPC.TEMPLATES_LIST),
  modesList: () => invoke(IPC.MODES_LIST),
  actionCapabilities: () => invoke(IPC.ACTIONS_CAPABILITIES),
  templatesCreate: (input) => invoke(IPC.TEMPLATES_CREATE, input),
  templatesDelete: (id) => invoke(IPC.TEMPLATES_DELETE, { id }),
  modesCreate: (input) => invoke(IPC.MODES_CREATE, input),
  modesPreview: (input) => invoke(IPC.MODES_PREVIEW, input),
  modesUpdate: (id, input) => invoke(IPC.MODES_UPDATE, { id, input }),
  modesDelete: (id) => invoke(IPC.MODES_DELETE, { id }),
  modesSetActive: (id, active) => invoke(IPC.MODES_SET_ACTIVE, { id, active }),
  templatesRequirements: (requirements) => invoke(IPC.TEMPLATES_REQUIREMENTS, { requirements }),
  activityList: (page, pageSize, filterRule, filterResult, startDate, endDate) => invoke(IPC.ACTIVITY_LIST, { page, pageSize, filterRule: filterRule ?? null, filterResult: filterResult ?? null, startDate: startDate ?? null, endDate: endDate ?? null }),
  activityClear: () => invoke(IPC.ACTIVITY_CLEAR),
  activityExportCsv: (filterRule, filterResult, startDate, endDate) => invoke(IPC.ACTIVITY_EXPORT_CSV, { filterRule: filterRule ?? null, filterResult: filterResult ?? null, startDate: startDate ?? null, endDate: endDate ?? null }),
  activityHealth: () => invoke(IPC.ACTIVITY_HEALTH),
  filesList: () => invoke(IPC.FILES_LIST),
  counts: () => invoke(IPC.COUNTS),
  engineState: () => invoke(IPC.ENGINE_STATE),
  enginePauseFor: (minutes) => invoke(IPC.ENGINE_PAUSE_FOR, { minutes }),
  enginePanic: () => invoke(IPC.ENGINE_PANIC),
  batteryRead: () => invoke(IPC.BATTERY_READ),
  batteryDetailsRead: () => invoke(IPC.BATTERY_DETAILS_READ),
  settingsGet: () => invoke(IPC.SETTINGS_GET),
  settingsUpdate: (patch) => invoke(IPC.SETTINGS_UPDATE, { patch }),
  settingsRotateApiToken: () => invoke(IPC.SETTINGS_ROTATE_API_TOKEN),
  settingsExport: () => invoke(IPC.SETTINGS_EXPORT),
  settingsImport: () => invoke(IPC.SETTINGS_IMPORT),
  notificationRespond: (id, action, suppressForApp) => invoke(IPC.NOTIFICATION_RESPONSE, { id, action, suppressForApp }),
  importFile: (path, selectedIndexes, enableIndexes, sha256) => invoke(IPC.IMPORT_FILE, { path, selectedIndexes, enableIndexes, sha256 }),
  filesReview: (path) => invoke(IPC.FILES_REVIEW, { path }),
  filesExportPack: () => invoke(IPC.FILES_EXPORT_PACK),
  exportRules: () => invoke(IPC.EXPORT_RULES),
  appsRunning: () => invoke(IPC.PROCESSES_RUNNING),
  appsInstalled: () => invoke(IPC.APPS_INSTALLED),
  appsBrowse: () => invoke(IPC.APPS_BROWSE),
  programPick: () => invoke(IPC.PROGRAM_PICK),
  folderPick: () => invoke(IPC.FOLDER_PICK),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  appIcon: (path, size) => invoke(IPC.APP_ICON, { path, size }),
  showError: (title, body) => invoke(IPC.SHOW_ERROR, { title, body }),
  windowMinimize: () => invoke(IPC.WINDOW_MINIMIZE),
  windowMaximizeToggle: () => invoke(IPC.WINDOW_MAXIMIZE_TOGGLE),
  windowClose: () => invoke(IPC.WINDOW_CLOSE),
  onFired: (cb) => subscribe(IPC.EVENT_FIRED, cb),
  onFailure: (cb) => subscribe(IPC.EVENT_FAILURE, cb),
  onPaused: (cb) => subscribe(IPC.EVENT_PAUSED, cb),
  onImport: (cb) => subscribe(IPC.EVENT_IMPORT, cb),
  onUndoDelete: (cb) => subscribe(IPC.EVENT_UNDO_DELETE, cb),
  onEngineState: (cb) => subscribe(IPC.EVENT_STATE, cb),
  onNotification: (cb) => subscribe(IPC.EVENT_NOTIFICATION, cb),
  onWindowMaximized: (cb) => subscribe(IPC.EVENT_WINDOW_MAXIMIZED, cb),
  onPluginsChanged: (cb) => subscribe(IPC.EVENT_PLUGINS_CHANGED, cb),
  pluginsList: () => invoke(IPC.PLUGINS_LIST),
  pluginsBrowse: (kind) => invoke(IPC.PLUGINS_BROWSE, { kind }),
  pluginsReview: (path) => invoke(IPC.PLUGINS_REVIEW, { path }),
  pluginsInstallFile: (path, enableAfterInstall) => invoke(IPC.PLUGINS_INSTALL_FILE, { path, enableAfterInstall }),
  pluginsCreate: (input) => invoke(IPC.PLUGINS_CREATE, input),
  pluginsSetEnabled: (id, enabled) => invoke(IPC.PLUGINS_SET_ENABLED, { id, enabled }),
  pluginsDelete: (id) => invoke(IPC.PLUGINS_DELETE, { id }),
  pluginsRunCommand: (pluginId, commandId) => invoke(IPC.PLUGINS_RUN_COMMAND, { pluginId, commandId }),
  pluginsOpenDir: (pluginId) => invoke(IPC.PLUGINS_OPEN_DIR, pluginId ? { pluginId } : {}),
  onboardingDone: () => invoke(IPC.ONBOARDING_DONE)
}

contextBridge.exposeInMainWorld('api', api)

const relayWindow: RelayWindowApi = {
  minimize: () => ipcRenderer.invoke(IPC.WIN_MINIMIZE) as Promise<void>,
  toggleMaximize: () => ipcRenderer.invoke(IPC.WIN_TOGGLE_MAXIMIZE) as Promise<void>,
  close: () => ipcRenderer.invoke(IPC.WIN_CLOSE) as Promise<void>,
  getState: () => ipcRenderer.invoke(IPC.WIN_GET_STATE) as Promise<WindowState>,
  onState: (callback) => subscribe(IPC.EVENT_WINDOW_STATE, callback)
}

contextBridge.exposeInMainWorld('relayWindow', relayWindow)
