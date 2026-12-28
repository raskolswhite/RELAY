import type {
  FileWebActionOperation,
  FlowActionOperation,
  ProcessActionOperation,
  PromptActionOperation,
  RuleAction,
  SystemActionOperation,
  WindowActionOperation
} from '../../../shared/types/domain'

const SYSTEM_HELP: Record<SystemActionOperation, string> = {
  setPowerPlan: 'Select a Windows power plan. Relay records the previous plan so it can offer an undo.',
  setVolume: 'Set the output volume to a percentage from 0 to 100.',
  setOutputMuted: 'Turn output audio mute on or off.',
  setMicrophoneMuted: 'Turn microphone mute on or off.',
  setDefaultAudioOutput: 'Choose the default output device when Windows exposes a supported device.',
  setDefaultAudioInput: 'Choose the default input device when Windows exposes a supported device.',
  setBrightness: 'Set brightness on a display that reports a supported brightness control.',
  setTheme: 'Switch the Windows light or dark theme.',
  setWallpaper: 'Set the Windows desktop wallpaper to the selected image.',
  setDoNotDisturb: 'Change Focus Assist only when this Windows installation exposes a supported control.',
  keepAwake: 'Prevent the computer from sleeping for the selected duration; the hold expires automatically.',
  releaseKeepAwake: 'Release a keep-awake hold created by Relay.',
  lock: 'Lock the Windows session. You will need to sign in again to continue.',
  sleep: 'Put the computer to sleep immediately.',
  hibernate: 'Hibernate the computer immediately.',
  shutdown: 'Start a cancelable shutdown countdown.',
  restart: 'Start a cancelable restart countdown.',
  cancelShutdown: 'Cancel a pending shutdown or restart countdown created by Relay.',
  setWifi: 'Turn the selected Wi-Fi adapter on or off; Windows may require administrator approval.',
  setBluetooth: 'Turn the selected Bluetooth radio on or off; Windows may require administrator approval.',
  setRefreshRate: 'Choose a refresh rate Windows reports as supported for the selected display.',
}

const WINDOW_HELP: Record<WindowActionOperation, string> = {
  showDesktop: 'Minimize open windows to reveal the desktop.',
  minimize: 'Minimize the selected window.',
  maximize: 'Maximize the selected window.',
  restore: 'Restore the selected window to its previous windowed state.',
  move: 'Move the selected window to the chosen screen position.',
  resize: 'Set the selected window to the chosen width and height.',
  snap: 'Place the selected window in the chosen screen position.',
  alwaysOnTop: 'Turn always-on-top behavior on or off for the selected window.',
  openOnMonitor: 'Start the selected app and place its window on the chosen monitor.',
}

const PROCESS_HELP: Record<ProcessActionOperation, string> = {
  pause: 'Suspend the selected process while keeping its state in memory.',
  resume: 'Resume a process that Relay previously suspended.',
  setPriority: 'Change how Windows schedules CPU time for the selected process.',
  setCpuAffinity: 'Limit the selected process to the chosen CPU cores.',
  trimMemory: 'Ask Windows to trim unused memory pages held by the selected process.',
  terminateTree: 'Force-terminate the selected process and its child processes; unsaved work may be lost.',
  closeGracefully: 'Ask the selected app to close normally so it can save work first.',
  forceClose: 'Force-close the selected app after the configured wait; unsaved work may be lost.',
}

const FILE_WEB_HELP: Record<FileWebActionOperation, string> = {
  openUrl: 'Open the configured web address in your default browser.',
  openPath: 'Open the selected file or folder with its Windows default app.',
  copy: 'Copy matching files from the source to the destination.',
  move: 'Move matching files from the source to the destination.',
  recycle: 'Send matching files to the Recycle Bin; Relay does not permanently delete them.',
  backup: 'Create a backup copy with the configured source, destination, and filename pattern.',
  clearTemp: 'Review and clear matched temporary files using the Recycle Bin.',
  clipboard: 'Replace the clipboard contents with the configured text.',
  appendLog: 'Append the configured text to the selected log file.',
  webhook: 'Send the configured request to your selected endpoint. Webhook use must be enabled in Settings.',
}

const PROMPT_HELP: Record<PromptActionOperation, string> = {
  message: 'Show a message that the user can read and dismiss.',
  choice: 'Ask the user to choose an option and optionally save the answer as a variable.',
  speak: 'Read the configured text aloud using Windows speech.',
  sendKeys: 'Send the configured keys only after keyboard input is enabled and the focused window is confirmed.',
  typeText: 'Type the configured text only after keyboard input is enabled and the focused window is confirmed.',
}

const FLOW_HELP: Record<FlowActionOperation, string> = {
  ifElse: 'Run one action list when the conditions match and another when they do not.',
  repeat: 'Run the nested action list the selected number of times.',
  waitUntil: 'Hold this rule until the selected condition becomes true or its timeout expires.',
  stop: 'Stop the current rule and skip its remaining actions.',
  runRule: 'Run another enabled rule by name.',
  enterMode: 'Activate the selected mode and apply its reversible settings.',
  leaveMode: 'Deactivate the selected mode and restore its reversible settings when safe.',
}

/** Short, operation-specific guidance shown beside every action in the rule editor. */
export function actionHelp(action: RuleAction): string {
  switch (action.type) {
    case 'startApp': return 'Start the selected app with the configured arguments and window mode.'
    case 'closeApp': return action.mode === 'force'
      ? 'Force-close the selected app after confirmation; unsaved work may be lost.'
      : 'Ask the selected app to close normally so it can save work first.'
    case 'runCommand': return 'Run the selected program or script with separate arguments, an optional working folder, and a timeout.'
    case 'wait': return 'Pause this rule for the configured number of seconds before continuing.'
    case 'notify': return 'Show a Relay notification with optional Run, Skip, Snooze, Undo, or Stop controls.'
    case 'systemAction': return SYSTEM_HELP[action.operation]
    case 'windowAction': return WINDOW_HELP[action.operation]
    case 'processAction': return PROCESS_HELP[action.operation]
    case 'fileWebAction': return FILE_WEB_HELP[action.operation]
    case 'promptAction': return PROMPT_HELP[action.operation]
    case 'flowAction': return FLOW_HELP[action.operation]
    case 'pluginAction': return 'Run a third-party or custom action provided by an installed plug-in.'
  }
}
