import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

const Editor = document.querySelector('meta[name="avoidance-local"]')
  ? lazy(() => import('./local/LocalStudio.tsx'))
  : window.location.pathname.replace(/\/+$/, '') === '/sprite-bundle'
  ? lazy(() => import('./sprite/SpriteEditor.tsx'))
  : lazy(() => import('./App.tsx'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}><Editor /></Suspense>
  </StrictMode>,
)
