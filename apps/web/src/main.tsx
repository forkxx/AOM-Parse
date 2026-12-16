import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/cinzel/latin-700.css'
import { App } from './App'
import './styles.css'
import './pwa'
import { startVitals } from './vitals'

startVitals()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
