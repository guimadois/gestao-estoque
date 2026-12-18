import { brl, semAcento } from '../lib'

export type Situacao = 'disponivel' | 'ultimas' | 'esgotado'
export type Tamanho = { tamanho: string; preco: number; situacao: Situacao }
export type Peca = { nome: string; marca: string; cor: string; categoria: string; colecao: string; foto: string; tamanhos: Tamanho[]; slug: string }
export type LojaPublica = { nome: string; cor: string; logo: string | null; whatsapp: string | null }
export type Banner = { id: string; foto: string; titulo: string; subtitulo: string; botao: string; destino_tipo: 'categoria' | 'colecao' | 'todas'; destino_valor: string }
/** Dados da cliente logada, vindos de minha_conta(): só o que é dela. */
export type MinhaContaDados = {
  pendente: boolean; nome: string; telefone: string | null; cpf: string | null; email: string
  compras: { data: string; valor: number; pecas: { nome: string; qtd: number }[] }[]
  encomendas: { nome: string; qtd: number; status: 'apedir' | 'pedido'; data: string }[]
  bolsas: { saida: string; prazo: string; pecas: { nome: string; qtd: number }[] }[]
}
export type Linha = { slug: string; tamanho: string; qtd: number }
export type LinhaCompleta = Linha & { peca: Peca; preco: number }

/** Máximo por linha do carrinho. A vitrine não sabe o estoque exato; a loja confirma pelo WhatsApp. */
export const MAX_QTD = 20
export const SEM_CATEGORIA = 'Outras peças'

export const slugify = (s: string) => semAcento(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

const ORDEM_LETRAS = ['pp', 'p', 'm', 'g', 'gg', 'xg', 'xgg', 'g1', 'g2', 'g3']
/** Letras na ordem de costume, depois números, depois o resto por texto. "" (sem tamanho) vem primeiro. */
export function compararTamanho(a: string, b: string) {
  const peso = (t: string) => { const x = t.toLowerCase(), n = Number(x), i = ORDEM_LETRAS.indexOf(x); return !t ? -1 : i >= 0 ? i : Number.isNaN(n) ? 1e3 : 100 + n }
  return peso(a) - peso(b) || a.localeCompare(b, 'pt-BR', { numeric: true })
}

type Bruta = Omit<Peca, 'slug' | 'foto'> & { foto: string }
/** Põe slug (único, vindo de nome + marca + cor) e ordena os tamanhos de cada peça. */
export function prepararPecas(brutas: Bruta[]): Peca[] {
  const usados = new Set<string>()
  return brutas.map(p => {
    const base = slugify([p.nome, p.marca, p.cor].filter(Boolean).join(' ')) || 'peca'
    let slug = base, n = 2
    while (usados.has(slug)) slug = `${base}-${n++}`
    usados.add(slug)
    return { ...p, slug, tamanhos: [...p.tamanhos].sort((x, y) => compararTamanho(x.tamanho, y.tamanho)) }
  })
}

/** Para onde o botão do banner leva. */
export const hrefBanner = (b: Banner) => b.destino_tipo === 'todas' ? '/vitrine/ver-tudo' : `/vitrine/ver-tudo?${b.destino_tipo}=${encodeURIComponent(b.destino_valor)}`

export const rotuloTamanho = (t: string) => t || 'Único'
export const precoInicial = (p: Peca) => Math.min(...p.tamanhos.map(t => t.preco))
export const textoPreco = (p: Peca) => {
  const min = precoInicial(p), max = Math.max(...p.tamanhos.map(t => t.preco))
  return min === max ? brl(min) : `a partir de ${brl(min)}`
}
export const esgotada = (p: Peca) => p.tamanhos.every(t => t.situacao === 'esgotado')
export const ultimas = (p: Peca) => p.tamanhos.some(t => t.situacao === 'ultimas')
export const situacaoDe = (p: Peca, tamanho: string) => p.tamanhos.find(t => t.tamanho === tamanho)?.situacao

export type Filtros = { q: string; categoria: string; colecao: string; tamanho: string; cor: string }
export const SEM_FILTROS: Filtros = { q: '', categoria: '', colecao: '', tamanho: '', cor: '' }
export const categoriaDe = (p: Peca) => p.categoria || SEM_CATEGORIA
export function filtrar(pecas: Peca[], f: Filtros) {
  const palavras = semAcento(f.q).split(/\s+/).filter(Boolean)
  return pecas.filter(p => {
    const texto = semAcento([p.nome, p.marca, p.cor, p.categoria, p.colecao].join(' '))
    return palavras.every(w => texto.includes(w)) && (!f.categoria || categoriaDe(p) === f.categoria) && (!f.colecao || p.colecao === f.colecao)
      && (!f.cor || p.cor === f.cor) && (!f.tamanho || p.tamanhos.some(t => t.tamanho === f.tamanho))
  })
}
export const valores = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'))

// ---------- Carrinho ----------
const CHAVE = 'vitrine:carrinho'
export function lerCarrinho(): Linha[] {
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE) || '[]')
    return Array.isArray(v) ? v.filter(l => typeof l?.slug === 'string' && typeof l?.tamanho === 'string' && Number.isInteger(l?.qtd) && l.qtd > 0).map(l => ({ slug: l.slug, tamanho: l.tamanho, qtd: Math.min(l.qtd, MAX_QTD) })) : []
  } catch { return [] }
}
export function gravarCarrinho(c: Linha[]) {
  try { localStorage.setItem(CHAVE, JSON.stringify(c)) } catch { /* navegador sem armazenamento: o carrinho vale só nesta visita */ }
}
export const adicionar = (c: Linha[], slug: string, tamanho: string): Linha[] =>
  c.some(l => l.slug === slug && l.tamanho === tamanho)
    ? c.map(l => l.slug === slug && l.tamanho === tamanho ? { ...l, qtd: Math.min(l.qtd + 1, MAX_QTD) } : l)
    : [...c, { slug, tamanho, qtd: 1 }]
export const mudarQtd = (c: Linha[], slug: string, tamanho: string, delta: number): Linha[] =>
  c.map(l => l.slug === slug && l.tamanho === tamanho ? { ...l, qtd: Math.max(1, Math.min(l.qtd + delta, MAX_QTD)) } : l)
export const remover = (c: Linha[], slug: string, tamanho: string): Linha[] => c.filter(l => !(l.slug === slug && l.tamanho === tamanho))

/** Junta cada linha com a peça atual (preço novo) e descarta o que saiu da vitrine ou esgotou. */
export function completar(c: Linha[], pecas: Peca[]): LinhaCompleta[] {
  return c.flatMap(l => {
    const peca = pecas.find(p => p.slug === l.slug), t = peca?.tamanhos.find(x => x.tamanho === l.tamanho)
    return peca && t && t.situacao !== 'esgotado' ? [{ ...l, peca, preco: t.preco }] : []
  })
}
export const total = (ls: LinhaCompleta[]) => ls.reduce((a, l) => a + l.preco * l.qtd, 0)
export const quantidade = (c: Linha[]) => c.reduce((a, l) => a + l.qtd, 0)

// ---------- WhatsApp ----------
/** Só dígitos; sem DDI (10 ou 11 dígitos), vale Brasil (55). */
export const numeroWhats = (n: string | null) => { const d = (n || '').replace(/\D/g, ''); return d.length >= 10 && d.length <= 11 ? '55' + d : d }
export const linkWhats = (numero: string | null, texto: string) => `https://wa.me/${numeroWhats(numero)}?text=${encodeURIComponent(texto)}`
export const mensagemContato = (loja: string) => `Olá! Vim pela vitrine da ${loja} e tenho uma dúvida.`
/** Com a cliente logada, nome e telefone já vão na mensagem. */
export function mensagemPedido(loja: string, ls: LinhaCompleta[], cliente?: { nome: string; telefone: string | null } | null) {
  const itens = ls.map(l => `• ${l.qtd}x ${l.peca.nome}${l.peca.cor ? `, ${l.peca.cor}` : ''}${l.tamanho ? `, tam. ${l.tamanho}` : ''}: ${brl(l.preco * l.qtd)}${l.qtd > 1 ? ` (${brl(l.preco)} cada)` : ''}`)
  return [`Olá! Quero fazer um pedido pela vitrine da ${loja}:`, '', ...itens, '', `Total: ${brl(total(ls))}`, ...(cliente ? ['', `Cliente: ${[cliente.nome, cliente.telefone].filter(Boolean).join(', ')}`] : [])].join('\n')
}
