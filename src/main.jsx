import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/fonts.css'
import './index.css'
import './App.css'
import App from './App.jsx'
import { initAnalytics } from './utils/analytics'
import { installVitePreloadRecovery } from './lib/chunkRecovery'
import { initMetaPixel } from './lib/metaPixel'

installVitePreloadRecovery();
initAnalytics();
initMetaPixel();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
