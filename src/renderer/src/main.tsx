import '@fontsource-variable/inter'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@fontsource/instrument-serif/400-italic.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { initAppearance } from './lib/appearance'

async function boot(): Promise<void> {
  // Outside Electron (design work in a browser), use fake servers.
  if (import.meta.env.DEV && !('api' in window)) {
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
