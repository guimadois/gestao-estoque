import { createRoot } from 'react-dom/client'
import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/instrument-sans'
import '@fontsource-variable/rubik'
import '@fontsource-variable/nunito-sans'
import './estilo.css'
import App from './App'
import { aplicarVisual, visualLembrado } from './Menu'
aplicarVisual(visualLembrado())
createRoot(document.getElementById('root')!).render(<App />)
