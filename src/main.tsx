import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import SpriteEditor from './sprite/SpriteEditor.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {window.location.pathname.replace(/\/+$/, '') === '/sprite-bundle' ? <SpriteEditor /> : <App />}
  </StrictMode>,
)
