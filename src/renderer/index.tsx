import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { Settings } from './Settings.tsx'
import './style.css'
createRoot(document.getElementById('root')!).render(location.hash === '#settings' ? <Settings /> : <App />)
