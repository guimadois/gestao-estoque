import { useEffect, useState, type MouseEvent } from 'react'
import { fotoUrl } from '../lib'
import { hrefBanner, type Banner } from './dados'

const INTERVALO = 6000

/** Banners do topo da vitrine. Um só: parado e sem bolinhas. Vários: trocam sozinhos, menos com mouse/foco em cima ou movimento reduzido. */
export default function Banners({ banners, ir }: { banners: Banner[]; ir: (href: string) => void }) {
  const [i, setI] = useState(0), [pausa, setPausa] = useState(false)
  const [reduzido, setReduzido] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  const n = banners.length
  useEffect(() => {
    const m = matchMedia('(prefers-reduced-motion: reduce)'), f = () => setReduzido(m.matches)
    m.addEventListener('change', f); return () => m.removeEventListener('change', f)
  }, [])
  useEffect(() => {
    if (n < 2 || pausa || reduzido) return
    const t = setInterval(() => setI(x => (x + 1) % n), INTERVALO)
    return () => clearInterval(t)
  }, [n, pausa, reduzido, i])
  if (!n) return null
  const atual = banners[Math.min(i, n - 1)]
  const href = hrefBanner(atual)
  const ir_ = (e: MouseEvent) => { if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); ir(href) }
  return <section className="vt-banners" aria-roledescription="carrossel" aria-label="Destaques"
    onMouseEnter={() => setPausa(true)} onMouseLeave={() => setPausa(false)} onFocus={() => setPausa(true)} onBlur={() => setPausa(false)}>
    <div className="vt-banner" key={atual.id} role="group" aria-roledescription="slide" aria-label={`${Math.min(i, n - 1) + 1} de ${n}`}>
      <img src={fotoUrl(atual.foto)} alt="" />
      <div className="vt-banner-texto">
        <h2>{atual.titulo}</h2>
        {atual.subtitulo && <p>{atual.subtitulo}</p>}
        {atual.botao && <a className="vt-banner-botao" href={href} onClick={ir_}>{atual.botao}</a>}
      </div>
    </div>
    {n > 1 && <div className="vt-bolinhas">{banners.map((b, k) =>
      <button key={b.id} type="button" aria-label={`Banner ${k + 1}: ${b.titulo}`} aria-current={k === Math.min(i, n - 1)} onClick={() => setI(k)} />)}</div>}
  </section>
}
