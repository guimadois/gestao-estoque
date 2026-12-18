import { lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/instrument-sans'
import '@fontsource-variable/rubik'
import '@fontsource-variable/nunito-sans'
import './estilo.css'
import { aplicarVisual, visualLembrado } from './Menu'
aplicarVisual(visualLembrado())

// Só "/" é o sistema (com login) e "/vitrine..." é pública. Qualquer outro endereço mostra o 404, sem pedir login.
const App = lazy(() => import('./App'))
const Vitrine = lazy(() => import('./vitrine/Vitrine'))
const NaoEncontrada = lazy(() => import('./vitrine/NaoEncontrada'))
const caminho = location.pathname.replace(/\/+$/, '') || '/'
const pagina = caminho === '/' || caminho === '/index.html' ? <App />
  : caminho === '/vitrine' || caminho.startsWith('/vitrine/') ? <Vitrine /> : <NaoEncontrada />
createRoot(document.getElementById('root')!).render(<Suspense fallback={null}>{pagina}</Suspense>)
