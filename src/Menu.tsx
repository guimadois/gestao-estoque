import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, BarChart3, Bell, ChevronLeft, HandHeart, History, Menu as IconeMenu, PackagePlus, Receipt, Settings, ShoppingBag, Shirt, Truck, Users, Wallet, X, type LucideIcon } from 'lucide-react'
import { fotoUrl, PAPEIS, type Loja, type Perfil } from './lib'

export type Aba = 'estoque' | 'venda' | 'movimentos' | 'entradas' | 'saidas' | 'condicionais' | 'clientes' | 'avisos' | 'encomendas' | 'reposicao' | 'relatorios' | 'financeiro' | 'gastos' | 'ajustes'
/** Item com `sub` mostra os subitens logo abaixo dele; o próprio item leva ao primeiro deles no celular. */
export type ItemMenu = { aba: Aba; texto: string; grupo: string; conta?: number; sub?: { aba: Aba; texto: string }[] }
const abasDe = (i: ItemMenu) => [i.aba, ...(i.sub || []).map(x => x.aba)]

export const ICONES: Record<Aba, LucideIcon> = { estoque: Shirt, venda: ShoppingBag, movimentos: History, entradas: ArrowDownToLine, saidas: ArrowUpFromLine, condicionais: HandHeart, clientes: Users, avisos: Bell, encomendas: Truck, reposicao: PackagePlus, relatorios: BarChart3, financeiro: Wallet, gastos: Receipt, ajustes: Settings }

export function Icone({ aba }: { aba: Aba }) {
  const I = ICONES[aba]
  return <span className="icone" aria-hidden="true"><I /></span>
}

/** Logo da loja, ou a inicial e o nome. No menu recolhido sobra só a inicial. */
export function NomeLoja({ loja, mini }: { loja: Loja; mini?: boolean }) {
  return loja.logo && !mini ? <img src={fotoUrl(loja.logo)} alt={loja.nome} />
    : <><span className="letra" aria-hidden="true">{loja.nome.slice(0, 1).toUpperCase()}</span><span className="display">{loja.nome}</span></>
}

const CHAVE = 'estoque:menu'
const lembrado = () => { try { return localStorage.getItem(CHAVE) === 'recolhido' } catch { return false } }

export function useRecolhido() {
  const [recolhido, setRecolhido] = useState(lembrado)
  const alternar = () => {
    setRecolhido(!recolhido)
    try { localStorage.setItem(CHAVE, recolhido ? 'aberto' : 'recolhido') } catch { /* navegador sem armazenamento */ }
  }
  return [recolhido, alternar] as const
}

/** Visual v2 (plano, em claro ou escuro) é um experimento: cada navegador escolhe o seu. */
const VISUAIS = { 'v1': 'Atual', 'v2-claro': 'Novo claro (v2)', 'v2-escuro': 'Novo escuro (v2)' }
type Visual = keyof typeof VISUAIS
const VISUAL = 'estoque:visual'
export const visualLembrado = (): Visual => {
  // 'v2' era o escuro, antes de existir o claro.
  try { const v = localStorage.getItem(VISUAL); return v === 'v2' ? 'v2-escuro' : v && v in VISUAIS ? v as Visual : 'v1' } catch { return 'v1' }
}
export const aplicarVisual = (v: Visual) => {
  const d = document.documentElement.dataset
  if (v === 'v1') delete d.visual; else d.visual = 'v2'
  if (v === 'v2-escuro') d.tema = 'escuro'; else delete d.tema
}

function useVisual() {
  const [visual, setVisual] = useState(visualLembrado)
  const escolher = (v: Visual) => {
    setVisual(v); aplicarVisual(v)
    try { localStorage.setItem(VISUAL, v) } catch { /* navegador sem armazenamento */ }
  }
  return [visual, escolher] as const
}

export function Menu({ itens, aba, ir, loja, perfil, recolhido, alternar }: {
  itens: ItemMenu[]; aba: Aba; ir: (a: Aba) => void; loja: Loja; perfil: Perfil; recolhido: boolean; alternar: () => void
}) {
  const [aberto, setAberto] = useState(false)
  const [visual, escolherVisual] = useVisual()
  const grupos = [...new Set(itens.map(i => i.grupo))]
  const escolher = (a: Aba) => { setAberto(false); ir(a) }
  const lista = (mini: boolean) => <>
    <nav aria-label="Partes do app">{grupos.map(g => <div className="grupo" key={g}><p>{g}</p>
      {itens.filter(i => i.grupo === g).map(i => {
        const botao = (x: { aba: Aba; texto: string; conta?: number }, dica = x.texto) => <button key={x.aba} className="item" title={mini ? dica : undefined} aria-current={aba === x.aba ? 'page' : undefined} onClick={() => escolher(x.aba)}>
          <Icone aba={x.aba} /><span>{x.texto}</span>{x.conta ? <b className="conta">{x.conta}</b> : null}</button>
        // No menu recolhido, só os ícones dos subitens; o nome do item aparece na dica.
        return i.sub ? <Fragment key={i.aba}><div className="item pai" aria-hidden={mini || undefined}><Icone aba={i.aba} /><span>{i.texto}</span></div>
          <div className="subs" role="group" aria-label={i.texto}>{i.sub.map(x => botao(x, `${i.texto}: ${x.texto}`))}</div></Fragment> : botao(i)
      })}</div>)}</nav>
    <div className="pessoa"><strong>{perfil.nome}</strong><small>{PAPEIS[perfil.papel]}</small>
      <label className="visual"><span>Visual</span><select value={visual} onChange={e => escolherVisual(e.target.value as Visual)}>
        {Object.entries(VISUAIS).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label></div>
  </>
  // No celular, as três primeiras telas ficam sempre à mão e o resto vai para o Menu.
  const diretos = itens.slice(0, 3), resto = itens.slice(3)
  const pendentes = resto.reduce((a, i) => a + (i.conta || 0), 0)
  return <>
    <aside className="lateral"><div className="menu"><div className="nome"><NomeLoja loja={loja} mini={recolhido} /></div>{lista(recolhido)}</div>
      <button className="recolher" onClick={alternar} aria-expanded={!recolhido} aria-label={recolhido ? 'Abrir o menu' : 'Recolher o menu'}><ChevronLeft aria-hidden="true" /></button></aside>
    <header className="topo"><div className="nome"><NomeLoja loja={loja} /></div></header>
    <nav className="barra" aria-label="Atalhos">
      {diretos.map(i => { const I = ICONES[i.aba]; return <button key={i.aba} aria-current={abasDe(i).includes(aba) ? 'page' : undefined} onClick={() => ir(i.aba)}><I aria-hidden="true" /><span>{i.texto}</span>{i.conta ? <b className="conta">{i.conta}</b> : null}</button> })}
      <button aria-haspopup="dialog" aria-current={resto.some(i => abasDe(i).includes(aba)) ? 'true' : undefined} onClick={() => setAberto(true)}><IconeMenu aria-hidden="true" /><span>Menu</span>{pendentes ? <b className="conta">{pendentes}</b> : null}</button>
    </nav>
    {aberto && <Gaveta fechar={() => setAberto(false)}><div className="menu"><div className="nome"><NomeLoja loja={loja} /><button className="fechar" aria-label="Fechar menu" onClick={() => setAberto(false)}><X aria-hidden="true" /></button></div>{lista(false)}</div></Gaveta>}
  </>
}

function Gaveta({ fechar, children }: { fechar: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal()
    // Se a janela alargar, o menu lateral assume e a gaveta sobra.
    const largo = matchMedia('(min-width:1024px)')
    largo.addEventListener('change', fechar)
    return () => largo.removeEventListener('change', fechar)
  }, [])
  return <dialog ref={ref} className="gaveta" aria-label="Menu" onClose={fechar} onClick={e => { if (e.target === ref.current) fechar() }}>{children}</dialog>
}
