import '@fontsource-variable/inter'
import '@fontsource-variable/host-grotesk'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@fontsource/pixelify-sans/500.css'
import '@fontsource/pixelify-sans/700.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { isTauri } from './lib/api'
import { initAppearance } from './lib/appearance'
import { installEngineBridge } from './lib/engine-bridge'

async function boot(): Promise<void> {
  // window.api for the server screens: the engine through Tauri, or Multisurf's fake
  // servers when the interface runs alone in a browser for design work.
  if (isTauri) installEngineBridge()
  else {
    const { installMockApi } = await import('./lib/mock-api')
    installMockApi()
  }
  initAppearance()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}

void boot()
