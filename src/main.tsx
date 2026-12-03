import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './i18n'
import App from './App.tsx'
import { initDebugLogging } from './debug'
import { reconnectOnWake } from './store/netStore'

initDebugLogging()
reconnectOnWake()

// Dev-only tools: the condition is `false` in production builds, so the import is dropped.
const DevCardGallery = import.meta.env.VITE_SHOW_BIRDS_COLLECTIONS ? lazy(() => import('./components/DevCardGallery')) : null

// Multiplayer debug tool
const DevMultiplayerDebug = import.meta.env.VITE_MULTIPLAYER_DEBUG ? lazy(() => import('./components/DevMultiplayerDebug')) : null

console.log(import.meta.env)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    {DevCardGallery && (
      <Suspense fallback={null}>
        <DevCardGallery />
      </Suspense>
    )}
    {DevMultiplayerDebug && (
      <Suspense fallback={null}>
        <DevMultiplayerDebug />
      </Suspense>
    )}
  </StrictMode>,
)
