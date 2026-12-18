import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Minus, Plus, Search, Share2, ShoppingBag, Trash2, X } from 'lucide-react'
import { brl, fotoUrl, sb } from '../lib'
import {
  adicionar, categoriaDe, compararTamanho, completar, esgotada, filtrar, gravarCarrinho, lerCarrinho, linkWhats, mensagemContato, mensagemPedido, mudarQtd, numeroWhats,
  prepararPecas, quantidade, remover, rotuloTamanho, SEM_FILTROS, situacaoDe, textoPreco, total, ultimas, valores,
  type Banner, type Filtros, type Linha, type LojaPublica, type Peca,
} from './dados'
import Banners from './Banners'
import { ContaProvider, useConta } from './Conta'
import { AviseMe, MinhaConta } from './ganchos'
import NaoEncontrada from './NaoEncontrada'
import './vitrine.css'

type Ctx = { loja: LojaPublica; pecas: Peca[]; banners: Banner[]; ir: (href: string) => void; adicionarAoCarrinho: (slug: string, tamanho: string) => void; avisar: (m: string) => void }
const VitrineCtx = createContext<Ctx>(null!)
const useVitrine = () => useContext(VitrineCtx)

const POR_PAGINA = 24
const FAIXA = 12

function useRota() {
  const ler = () => ({ caminho: location.pathname.replace(/\/+$/, '') || '/', busca: location.search })
  const [rota, setRota] = useState(ler)
  useEffect(() => { const f = () => setRota(ler()); addEventListener('popstate', f); return () => removeEventListener('popstate', f) }, [])
  const ir = useCallback((href: string) => { history.pushState(null, '', href); setRota(ler()); scrollTo(0, 0) }, [])
  return [rota, ir] as const
}

/** Link da vitrine: navega sem recarregar, mas ainda abre em outra aba com Ctrl ou botão do meio. */
function A({ href, children, ...resto }: { href: string; children: ReactNode; className?: string; 'aria-label'?: string }) {
  const { ir } = useVitrine()
  const clicar = (e: MouseEvent) => { if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); ir(href) }
  return <a href={href} onClick={clicar} {...resto}>{children}</a>
}

export default function Vitrine() {
  const [dados, setDados] = useState<{ loja: LojaPublica; banners: Banner[]; pecas: Peca[] } | null>(null)
  const [erro, setErro] = useState(false)
  const [rota, ir] = useRota()
  const [carrinho, setCarrinho] = useState<Linha[]>(lerCarrinho)
  const [aberto, setAberto] = useState(false)
  const [aviso, setAviso] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout>>()

  const carregar = useCallback(async () => {
    setErro(false)
    const { data, error } = await sb.rpc('vitrine')
    if (error || !data) return setErro(true)
    setDados({ loja: data.loja, banners: data.banners ?? [], pecas: prepararPecas(data.pecas) })
  }, [])
  useEffect(() => { carregar() }, [carregar])
  useEffect(() => { if (dados) document.title = dados.loja.nome }, [dados])
  // O que saiu da vitrine ou esgotou deixa o carrinho.
  useEffect(() => { if (dados) setCarrinho(c => { const ok = c.filter(l => completar([l], dados.pecas).length); return ok.length === c.length ? c : ok }) }, [dados])
  useEffect(() => gravarCarrinho(carrinho), [carrinho])

  const avisar = useCallback((m: string) => { setAviso(m); clearTimeout(timer.current); timer.current = setTimeout(() => setAviso(''), 3000) }, [])
  const adicionarAoCarrinho = useCallback((slug: string, tamanho: string) => { setCarrinho(c => adicionar(c, slug, tamanho)); setAberto(true) }, [])

  if (erro) return <div className="vt vt-centro"><p>Não foi possível carregar a vitrine. Verifique a internet.</p><button className="forte" onClick={carregar}>Tentar de novo</button></div>
  if (!dados) return <div className="vt vt-centro" role="status">Carregando…</div>

  const { loja, pecas, banners } = dados
  const linhas = completar(carrinho, pecas)
  const caminho = rota.caminho.split('/').slice(2) // depois de /vitrine
  let pagina: ReactNode
  if (!rota.caminho.startsWith('/vitrine')) pagina = <NaoEncontrada />
  else if (caminho.length === 0) pagina = <Inicio />
  else if (caminho.length === 1 && caminho[0] === 'ver-tudo') pagina = <VerTudo key={rota.busca} busca={rota.busca} />
  else if (caminho.length === 2 && caminho[0] === 'p') pagina = <PaginaPeca slug={decodeURIComponent(caminho[1])} />
  else pagina = <NaoEncontrada />

  return <ContaProvider><VitrineCtx.Provider value={{ loja, pecas, banners, ir, adicionarAoCarrinho, avisar }}>
    <div className="vt" style={{ '--marca': loja.cor } as React.CSSProperties}>
      <Topo itens={quantidade(linhas)} abrir={() => setAberto(true)} />
      <main>{pagina}</main>
      <footer className="vt-rodape">{loja.nome}</footer>
      <Gaveta aberto={aberto} fechar={() => setAberto(false)} linhas={linhas} mudar={(l, d) => setCarrinho(c => mudarQtd(c, l.slug, l.tamanho, d))} tirar={l => setCarrinho(c => remover(c, l.slug, l.tamanho))} />
      <div className="vt-aviso" role="status" aria-live="polite" data-on={!!aviso}>{aviso}</div>
    </div>
  </VitrineCtx.Provider></ContaProvider>
}

function Topo({ itens, abrir }: { itens: number; abrir: () => void }) {
  const { loja } = useVitrine()
  return <header className="vt-topo">
    <A href="/vitrine" className="vt-marca">{loja.logo ? <img src={fotoUrl(loja.logo)} alt={loja.nome} /> : <span>{loja.nome}</span>}</A>
    <nav aria-label="Atalhos">
      {loja.whatsapp && <a className="vt-contato" href={linkWhats(loja.whatsapp, mensagemContato(loja.nome))} target="_blank" rel="noopener noreferrer">Falar com a loja</a>}
      <MinhaConta />
      <button className="vt-carrinho" onClick={abrir} aria-label={`Carrinho, ${itens} ${itens === 1 ? 'item' : 'itens'}`}><ShoppingBag aria-hidden="true" />{itens > 0 && <span>{itens}</span>}</button>
    </nav>
  </header>
}

function Card({ p }: { p: Peca }) {
  return <A href={`/vitrine/p/${p.slug}`} className="vt-card">
    <span className="vt-foto"><img src={fotoUrl(p.foto)} alt="" loading="lazy" />
      {esgotada(p) ? <b className="vt-selo zero">Esgotado</b> : ultimas(p) && <b className="vt-selo baixo">Últimas peças</b>}</span>
    <strong>{p.nome}</strong>
    {p.cor && <small>{p.cor}</small>}
    <span className="vt-preco">{textoPreco(p)}</span>
  </A>
}

function Inicio() {
  const { pecas, banners, ir } = useVitrine()
  const topo = <Banners banners={banners} ir={ir} />
  if (!pecas.length) return <>{topo}<p className="vt-vazio">Ainda não há peças na vitrine. Volte em breve!</p></>
  const categorias = valores(pecas.map(categoriaDe))
  return <>{topo}{categorias.map(c => {
    const doGrupo = pecas.filter(p => categoriaDe(p) === c)
    return <section key={c} className="vt-secao">
      <div className="vt-cabeca"><h2>{c}</h2><A href={`/vitrine/ver-tudo?categoria=${encodeURIComponent(c)}`}>Ver tudo</A></div>
      <div className="vt-faixa">{doGrupo.slice(0, FAIXA).map(p => <Card key={p.slug} p={p} />)}</div>
    </section>
  })}</>
}

function VerTudo({ busca }: { busca: string }) {
  const { pecas } = useVitrine()
  const inicial = new URLSearchParams(busca)
  const [f, setF] = useState<Filtros>({ ...SEM_FILTROS, categoria: inicial.get('categoria') || '', colecao: inicial.get('colecao') || '', q: inicial.get('q') || '' })
  const [limite, setLimite] = useState(POR_PAGINA)
  const mudar = (k: keyof Filtros, v: string) => { setF({ ...f, [k]: v }); setLimite(POR_PAGINA) }
  const lista = useMemo(() => filtrar(pecas, f), [pecas, f])
  const opcoes = (k: keyof Filtros, rotulo: string, ops: string[]) => <select aria-label={rotulo} value={f[k]} onChange={e => mudar(k, e.target.value)}>
    <option value="">{rotulo}</option>{ops.map(o => <option key={o} value={o}>{k === 'tamanho' ? rotuloTamanho(o) : o}</option>)}</select>
  const tamanhos = [...new Set(pecas.flatMap(p => p.tamanhos.map(t => t.tamanho)))].sort(compararTamanho)
  const filtrado = Object.values(f).some(Boolean)
  return <section className="vt-secao">
    <h1>{f.categoria || f.colecao || 'Todas as peças'}</h1>
    <div className="vt-filtros">
      <label className="vt-busca"><Search aria-hidden="true" /><input type="search" aria-label="Buscar pelo nome" placeholder="Buscar pelo nome" value={f.q} onChange={e => mudar('q', e.target.value)} /></label>
      {opcoes('categoria', 'Categoria', valores(pecas.map(categoriaDe)))}
      {opcoes('colecao', 'Coleção', valores(pecas.map(p => p.colecao)))}
      {opcoes('tamanho', 'Tamanho', tamanhos)}
      {opcoes('cor', 'Cor', valores(pecas.map(p => p.cor)))}
      {filtrado && <button className="leve" onClick={() => { setF(SEM_FILTROS); setLimite(POR_PAGINA) }}>Limpar filtros</button>}
    </div>
    <p className="vt-contador" role="status">{lista.length} {lista.length === 1 ? 'peça' : 'peças'}</p>
    {lista.length === 0 ? <p className="vt-vazio">Nenhuma peça com esses filtros.</p> : <div className="vt-grade">{lista.slice(0, limite).map(p => <Card key={p.slug} p={p} />)}</div>}
    {lista.length > limite && <div className="vt-mais"><button onClick={() => setLimite(limite + POR_PAGINA)}>Ver mais</button></div>}
  </section>
}

function PaginaPeca({ slug }: { slug: string }) {
  const { loja, pecas, adicionarAoCarrinho, avisar } = useVitrine()
  const p = pecas.find(x => x.slug === slug)
  const [tam, setTam] = useState<string | null>(null)
  useEffect(() => { setTam(null) }, [slug])
  useEffect(() => { if (p) document.title = `${p.nome}, ${loja.nome}` }, [p, loja])
  if (!p) return <NaoEncontrada />
  const unico = p.tamanhos.length === 1 && p.tamanhos[0].situacao !== 'esgotado' ? p.tamanhos[0].tamanho : null
  const escolhido = tam ?? unico
  const sit = escolhido === null ? undefined : situacaoDe(p, escolhido)
  const preco = escolhido === null ? textoPreco(p) : brl(p.tamanhos.find(t => t.tamanho === escolhido)!.preco)
  const outras = pecas.filter(x => x.nome === p.nome && x.slug !== p.slug)
  async function compartilhar() {
    const url = location.href
    try {
      if (navigator.share) await navigator.share({ title: p!.nome, url })
      else { await navigator.clipboard.writeText(url); avisar('Link copiado') }
    } catch (e) { if ((e as Error).name !== 'AbortError') avisar('Não foi possível copiar. Copie o endereço da barra do navegador.') }
  }
  return <article className="vt-peca">
    <img className="vt-grande" src={fotoUrl(p.foto)} alt={`${p.nome}${p.cor ? `, ${p.cor}` : ''}`} />
    <div className="vt-info">
      <p className="vt-migalha"><A href="/vitrine">Vitrine</A> / <A href={`/vitrine/ver-tudo?categoria=${encodeURIComponent(categoriaDe(p))}`}>{categoriaDe(p)}</A></p>
      <h1>{p.nome}</h1>
      <p className="vt-sub">{[p.marca, p.cor].filter(Boolean).join(' · ')}</p>
      <p className="vt-preco grande">{preco}</p>
      <fieldset className="vt-tams"><legend>Tamanho</legend>
        {p.tamanhos.map(t => <button key={t.tamanho} type="button" className="vt-chip" aria-pressed={escolhido === t.tamanho} disabled={t.situacao === 'esgotado'} onClick={() => setTam(t.tamanho)}>
          {rotuloTamanho(t.tamanho)}{t.situacao !== 'disponivel' && <small>{t.situacao === 'esgotado' ? 'esgotado' : 'últimas'}</small>}</button>)}
      </fieldset>
      <p className="vt-estoque" role="status">{sit === 'ultimas' ? 'Últimas peças deste tamanho.' : sit === 'disponivel' ? 'Disponível.' : esgotada(p) ? 'Esta peça está esgotada.' : 'Escolha um tamanho.'}</p>
      <div className="vt-acoes">
        <button className="forte cheio" disabled={escolhido === null || sit === 'esgotado'} onClick={() => escolhido !== null && adicionarAoCarrinho(p.slug, escolhido)}>Adicionar ao carrinho</button>
        <button onClick={compartilhar} aria-label="Compartilhar o link desta peça"><Share2 aria-hidden="true" /> Compartilhar</button>
      </div>
      <AviseMe peca={p} tamanhos={p.tamanhos.filter(t => t.situacao === 'esgotado').map(t => t.tamanho)} />
      {outras.length > 0 && <div className="vt-outras"><h2>Outras cores</h2><div>{outras.map(o => <A key={o.slug} href={`/vitrine/p/${o.slug}`} aria-label={o.cor || o.nome} className="vt-mini"><img src={fotoUrl(o.foto)} alt="" loading="lazy" /><small>{o.cor || o.nome}</small></A>)}</div></div>}
    </div>
  </article>
}

function Gaveta({ aberto, fechar, linhas, mudar, tirar }: {
  aberto: boolean; fechar: () => void; linhas: ReturnType<typeof completar>
  mudar: (l: Linha, delta: number) => void; tirar: (l: Linha) => void
}) {
  const { loja } = useVitrine()
  const { conta } = useConta()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current; if (!d) return; if (aberto && !d.open) d.showModal(); if (!aberto && d.open) d.close() }, [aberto])
  const temZap = !!numeroWhats(loja.whatsapp)
  return <dialog ref={ref} className="vt-gaveta" aria-label="Carrinho" onClose={fechar} onClick={e => { if (e.target === ref.current) fechar() }}>
    <div className="vt-gaveta-corpo">
      <header><h2>Seu carrinho</h2><button className="leve" onClick={fechar} aria-label="Fechar o carrinho"><X aria-hidden="true" /></button></header>
      {linhas.length === 0 ? <p className="vt-vazio">O carrinho está vazio.</p> : <ul>
        {linhas.map(l => <li key={l.slug + '|' + l.tamanho}>
          <img src={fotoUrl(l.peca.foto)} alt="" />
          <div>
            <strong>{l.peca.nome}</strong>
            <small>{[l.peca.cor, l.tamanho && `Tam. ${l.tamanho}`].filter(Boolean).join(' · ') || 'Peça única'}</small>
            <div className="vt-qtd">
              <button aria-label="Diminuir a quantidade" disabled={l.qtd <= 1} onClick={() => mudar(l, -1)}><Minus aria-hidden="true" /></button>
              <output aria-label="Quantidade">{l.qtd}</output>
              <button aria-label="Aumentar a quantidade" onClick={() => mudar(l, 1)}><Plus aria-hidden="true" /></button>
              <button className="leve" aria-label={`Remover ${l.peca.nome}`} onClick={() => tirar(l)}><Trash2 aria-hidden="true" /></button>
            </div>
          </div>
          <span className="vt-sub-total">{brl(l.preco * l.qtd)}</span>
        </li>)}
      </ul>}
      {linhas.length > 0 && <footer>
        <p className="vt-total"><span>Total</span><strong>{brl(total(linhas))}</strong></p>
        {temZap
          ? <a className="vt-botao" href={linkWhats(loja.whatsapp, mensagemPedido(loja.nome, linhas, conta))} target="_blank" rel="noopener noreferrer">Enviar pedido pelo WhatsApp</a>
          : <p className="vt-vazio">A loja ainda não ativou o pedido pelo WhatsApp.</p>}
        <p className="vt-nota">O pedido não é gravado aqui: a loja confirma disponibilidade e pagamento pelo WhatsApp.</p>
      </footer>}
    </div>
  </dialog>
}
