import React from 'react'
import { hydrateRoot } from 'react-dom/client'
import App from './App.jsx'
import { reloadAfterCrash, watchForNewBuild } from './lib/newBuild.js'
import '@fontsource-variable/bricolage-grotesque'
import './styles.css'

hydrateRoot(
  document.getElementById('root'),
  <React.StrictMode>
    <App />
  </React.StrictMode>,
  { onUncaughtError: reloadAfterCrash }
)

// Offline support for the installed app. Only in production builds, since a
// service worker caching the dev server's modules makes local work confusing.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  watchForNewBuild()
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      // The app works the same without it, just not offline.
    })
  })
}
