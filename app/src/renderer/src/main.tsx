import React, { Suspense, lazy } from 'react'
import ReactDOM from 'react-dom/client'
import './styles/global.css'
import './styles/galleryAndSearch.css'
import './styles/v11Features.css'
import './styles/onboarding110.css'
import { installRuntimeTranslator } from './runtimeTranslator'

// Route-level code splitting: lightweight desktop widgets (#lyrics, #mini) avoid parsing & retaining the 1.3MB main App + AudioEngine bundle
const App = lazy(() => import('./App'))
const DesktopLyricsWidget = lazy(() =>
  import('./components/DesktopLyricsWidget').then((m) => ({ default: m.DesktopLyricsWidget }))
)
const MiniWidget = lazy(() =>
  import('./components/MiniWidget').then((m) => ({ default: m.MiniWidget }))
)

const routeHash = window.location.hash
const isMiniRoute = routeHash === '#mini'
const isLyricsRoute = routeHash === '#lyrics'
if (!isMiniRoute && !isLyricsRoute) {
  document.body.classList.add('main-window-body')
  if (window.vinylAPI?.isMac) document.body.classList.add('macos')
}

installRuntimeTranslator()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Suspense fallback={null}>
      {isMiniRoute ? (
        <MiniWidget />
      ) : isLyricsRoute ? (
        <DesktopLyricsWidget />
      ) : (
        <App />
      )}
    </Suspense>
  </React.StrictMode>
)
