import { useEffect, useState } from 'react'
import type { WindowState } from '../../shared/ipc/contract'
import relayLogo from '../assets/RELAY.svg'
import './window-titlebar.css'

export function TitleBar({
  children,
  onWindowStateChange
}: {
  children?: React.ReactNode
  onWindowStateChange: (state: WindowState) => void
}): JSX.Element {
  const [windowState, setWindowState] = useState<WindowState>({ maximized: false })

  useEffect(() => {
    const unsubscribe = window.relayWindow.onState((state) => {
      setWindowState(state)
      onWindowStateChange(state)
    })
    void window.relayWindow.getState().then((state) => {
      setWindowState(state)
      onWindowStateChange(state)
    }).catch(() => undefined)
    return unsubscribe
  }, [onWindowStateChange])

  return (
    <header className="titlebar" aria-label="Window title bar">
      <div className="titlebar__drag-area" aria-hidden="true" />
      <div className="titlebar__left titlebar__interactive">
        {children}
      </div>
      <div className="titlebar__brand" aria-label="Relay">
        <img className="titlebar__mark" src={relayLogo} alt="" aria-hidden="true" draggable={false} />
        <span className="titlebar__wordmark">RELAY</span>
      </div>
      <div className="titlebar__controls titlebar__interactive">
        <TitleBarButton label="Minimise" onClick={() => void window.relayWindow.minimize()}>
          <MinimiseIcon />
        </TitleBarButton>
        <TitleBarButton label={windowState.maximized ? 'Restore' : 'Maximise'} onClick={() => void window.relayWindow.toggleMaximize()}>
          {windowState.maximized ? <RestoreIcon /> : <MaximiseIcon />}
        </TitleBarButton>
        <TitleBarButton label="Close" danger onClick={() => void window.relayWindow.close()}>
          <CloseIcon />
        </TitleBarButton>
      </div>
    </header>
  )
}

function TitleBarButton({
  label,
  onClick,
  children,
  danger = false
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
  danger?: boolean
}): JSX.Element {
  return (
    <button
      type="button"
      className={`titlebar__button${danger ? ' titlebar__button--danger' : ''}`}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function Icon({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  )
}

function MaximiseIcon(): JSX.Element {
  return <Icon><rect x="4.5" y="4.5" width="15" height="15" rx="1.5" /></Icon>
}

function RestoreIcon(): JSX.Element {
  return <Icon><path d="M8 8V5.5A1.5 1.5 0 0 1 9.5 4h9A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H16M5.5 8h9A1.5 1.5 0 0 1 16 9.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 18.5v-9A1.5 1.5 0 0 1 5.5 8Z" /></Icon>
}

function MinimiseIcon(): JSX.Element {
  return <Icon><path d="M5 12h14" /></Icon>
}

function CloseIcon(): JSX.Element {
  return <Icon><path d="m6 6 12 12M18 6 6 18" /></Icon>
}
