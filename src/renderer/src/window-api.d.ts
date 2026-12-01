import type { Api } from '@shared/types'

// Server screens call window.api, as they did in Multisurf. lib/engine-bridge.ts provides it.
declare global {
  interface Window {
    api: Api
  }
}

export {}
