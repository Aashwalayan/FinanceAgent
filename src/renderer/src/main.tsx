import './assets/main.css'
import '@fontsource-variable/fraunces'
import '@fontsource-variable/instrument-sans'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
