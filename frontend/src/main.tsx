import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import './index.css'
import { loadCache, prefetchAll } from './lib/categoryCache'

// Warm the category cache so opens are instant; kick off a background prefetch
// shortly after first paint so it doesn't compete with critical rendering.
loadCache().then(() => {
  setTimeout(() => { void prefetchAll() }, 4000)
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>
)
