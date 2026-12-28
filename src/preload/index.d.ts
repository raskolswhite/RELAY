import type { RelayWindowApi, WindowApi } from '../shared/ipc/contract'

declare global {
  interface Window {
    api: WindowApi
    relayWindow: RelayWindowApi
  }
}

export {}
