import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'
import './styles/cityroute-theme.css'
import { startPwaInstallCapture } from './lib/pwa-install'

// Capture the one-time `beforeinstallprompt` event before React mounts.
startPwaInstallCapture()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
