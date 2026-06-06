import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import MusicApp from './MusicApp'
import './index.css'
import { useSearchModeStore } from './stores/searchMode'

useSearchModeStore.getState().setSearchMode('music')

ReactDOM.createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <MusicApp />
  </BrowserRouter>
)
