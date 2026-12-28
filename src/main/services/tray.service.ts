import { Menu, Tray, app, nativeImage } from 'electron'
import path from 'node:path'
import { APP_NAME } from '../../shared/constants/app'

/** Tray (spec §11): Open Relay, Pause all rules / Resume all rules, Quit. Left-click opens. */

let tray: Tray | null = null

function iconPath(name: string): string {
  // In dev, resources/ sits at the repo root; when packaged, extraResources copies it.
  return app.isPackaged ? path.join(process.resourcesPath, 'resources', name) : path.join(app.getAppPath(), 'resources', name)
}

export function createTray(opts: {
  onOpen: () => void
  onTogglePause: (paused: boolean) => void
  onPanic: () => void
  isPaused: () => boolean
  getRules: () => Array<{ id: string; name: string }>
  onRunRule: (ruleId: string) => void
  getModes: () => Array<{ id: string; name: string; active: boolean }>
  onToggleMode: (modeId: string, active: boolean) => Promise<void> | void
}): Tray {
  const trayIcon = nativeImage.createFromPath(iconPath('tray-active.ico'))
  tray = new Tray(trayIcon.isEmpty() ? path.join(iconPath('tray-active.ico')) : trayIcon)
  tray.setToolTip(APP_NAME)
  tray.on('click', () => opts.onOpen())

  const buildMenu = (): Menu => {
    const rules = opts.getRules()
    const modes = opts.getModes()
    return Menu.buildFromTemplate([
      { label: `Open ${APP_NAME}`, click: () => opts.onOpen() },
      {
        label: 'Run a rule',
        submenu: rules.length
          ? rules.map((rule) => ({ label: rule.name, click: () => opts.onRunRule(rule.id) }))
          : [{ label: 'No rules saved', enabled: false }]
      },
      {
        label: 'Modes',
        submenu: modes.length
          ? modes.map((mode) => ({
            label: mode.name,
            type: 'checkbox' as const,
            checked: mode.active,
            click: () => {
              void Promise.resolve(opts.onToggleMode(mode.id, !mode.active)).finally(() => tray?.setContextMenu(buildMenu()))
            }
          }))
          : [{ label: 'No modes saved', enabled: false }]
      },
      {
        label: opts.isPaused() ? 'Resume all rules' : 'Pause all rules',
        click: () => {
          opts.onTogglePause(!opts.isPaused())
          tray?.setContextMenu(buildMenu())
        }
      },
      { label: 'Stop Everything and restore', click: () => { void opts.onPanic() } },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() }
    ])
  }
  tray.setContextMenu(buildMenu())
  tray.on('right-click', () => tray?.setContextMenu(buildMenu()))
  return tray
}

export function setTrayState(paused: boolean): void {
  if (!tray) return
  tray.setToolTip(paused ? `${APP_NAME} (all rules paused)` : APP_NAME)
}

export function destroyTray(): void {
  if (tray) {
    tray.destroy()
    tray = null
  }
}
