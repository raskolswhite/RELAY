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
  isPaused: () => boolean
}): Tray {
  const trayIcon = nativeImage.createFromPath(iconPath('tray-active.ico'))
  tray = new Tray(trayIcon.isEmpty() ? path.join(iconPath('tray-active.ico')) : trayIcon)
  tray.setToolTip(APP_NAME)
  tray.on('click', () => opts.onOpen())

  const buildMenu = (): Menu =>
    Menu.buildFromTemplate([
      { label: `Open ${APP_NAME}`, click: () => opts.onOpen() },
      {
        label: opts.isPaused() ? 'Resume all rules' : 'Pause all rules',
        click: () => {
          opts.onTogglePause(!opts.isPaused())
          tray?.setContextMenu(buildMenu())
        }
      },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() }
    ])
  tray.setContextMenu(buildMenu())
  return tray
}

export function setTrayState(paused: boolean): void {
  if (!tray) return
  const img = nativeImage.createFromPath(iconPath(paused ? 'tray-paused.ico' : 'tray-active.ico'))
  if (!img.isEmpty()) tray.setImage(img)
  tray.setToolTip(paused ? `${APP_NAME} (all rules paused)` : APP_NAME)
}

export function destroyTray(): void {
  if (tray) {
    tray.destroy()
    tray = null
  }
}
