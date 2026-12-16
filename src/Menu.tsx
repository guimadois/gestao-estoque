import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, BarChart3, ChevronLeft, HandHeart, History, Menu as IconeMenu, PackagePlus, Receipt, Settings, ShoppingBag, Shirt, Truck, Users, Wallet, X, type LucideIcon } from 'lucide-react'
import { fotoUrl, PAPEIS, type Loja, type Perfil } from './lib'

export type Aba = 'estoque' | 'venda' | 'movimentos' | 'entradas' | 'saidas' | 'condicionais' | 'clientes' | 'encomendas' | 'reposicao' | 'relatorios' | 'financeiro' | 'gastos' | 'ajustes'
/** Item com `sub` mostra os subitens logo abaixo dele; o próprio item leva ao primeiro deles no celular. */
export type ItemMenu = { aba: Aba; texto: string; grupo: string; conta?: number; sub?: { aba: Aba; texto: string }[] }
const abasDe = (i: ItemMenu) => [i.aba, ...(i.sub || []).map(x => x.aba)]

export const ICONES: Record<Aba, LucideIcon> = { estoque: Shirt, venda: ShoppingBag, movimentos: History, entradas: ArrowDownToLine, saidas: ArrowUpFromLine, condicionais: HandHeart, clientes: Users, encomendas: Truck, reposicao: PackagePlus, relatorios: BarChart3, financeiro: Wallet, gastos: Receipt, ajustes: Settings }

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

/** Visual v2 (tema escuro e plano) é um experimento: cada navegador escolhe o seu. */
const VISUAL = 'estoque:visual'
export const visualLembrado = () => { try { return localStorage.getItem(VISUAL) === 'v2' } catch { return false } }
export const aplicarVisual = (v2: boolean) => { if (v2) document.documentElement.dataset.visual = 'v2'; else delete document.documentElement.dataset.visual }

function useVisual() {
  const [v2, setV2] = useState(visualLembrado)
  const alternar = () => {
    setV2(!v2); aplicarVisual(!v2)
    try { localStorage.setItem(VISUAL, v2 ? 'v1' : 'v2') } catch { /* navegador sem armazenamento */ }
  }
  return [v2, alternar] as const
}

export function Menu({ itens, aba, ir, loja, perfil, recolhido, alternar }: {
  itens: ItemMenu[]; aba: Aba; ir: (a: Aba) => void; loja: Loja; perfil: Perfil; recolhido: boolean; alternar: () => void
}) {
  const [aberto, setAberto] = useState(false)
  const [v2, alternarVisual] = useVisual()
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
      <button className="leve visual" aria-pressed={v2} onClick={alternarVisual}>Visual novo (v2)</button></div>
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
