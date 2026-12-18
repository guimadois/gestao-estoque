import { createClient } from '@supabase/supabase-js'

export const sb = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_KEY)

export type Papel = 'admin' | 'dono' | 'vendedor' | 'leitor'
export type Perfil = { id: string; nome: string; papel: Papel; ativo: boolean; trocar_senha?: boolean }
export type Loja = { nome: string; cor: string; logo: string | null; whatsapp: string | null }
export type Produto = {
  id: string; nome: string; marca: string; categoria: string; colecao: string; cor: string; tamanho: string
  sku: string; qtd: number; minimo: number; preco: number; local: string; foto: string | null
  arquivado: boolean; na_vitrine: boolean; em_condicional: number; custo?: number; fornecedor?: string
}
export type Grade = { id: string; nome: string; tamanhos: string[] }
export type Aviso = { id: string; nome_peca: string; marca: string; cor: string; tamanho: string; cliente_nome: string; telefone: string; criado_em: string; avisado_em: string | null }
export type Cliente = { id: string; nome: string; telefone: string | null; cpf: string | null; email: string | null; excluido: boolean; criado_em: string }
/** Conta da vitrine. Sem cliente_id, está pendente: a equipe liga ao cliente certo. */
export type ContaCliente = { id: string; cliente_id: string | null; nome: string; telefone: string; cpf: string | null; email: string; criada_em: string }
export type Encomenda = {
  id: string; produto_id: string | null; marca: string; nome: string; cor: string; tamanho: string; qtd: number
  cliente: string; cliente_id: string | null; obs: string; status: 'apedir' | 'pedido' | 'recebido'
  criada_em: string; pedida_em: string | null; recebida_em: string | null
}
export type BolsaItem = { id: string; bolsa_id: string; produto_id: string; qtd: number; preco: number; devolvida: number; vendida: number }
export type Bolsa = {
  id: string; cliente: string; cliente_id: string | null; telefone: string; saida: string; prazo: string
  aberta_por_nome: string; fechada_em: string | null; fechada_por_nome: string | null; itens: BolsaItem[]
}
export type Movimento = {
  id: number; produto_id: string; produto_nome: string; sku: string; tipo: string; delta: number; saldo: number
  preco: number; desconto: number; motivo: string; data: string; usuario_nome: string
  venda_id: string | null; estornado: boolean
}
export type CategoriaGasto = { id: string; nome: string; ativa: boolean }
export type Evento = { id: string; nome: string; data: string; box: string }
export type Gasto = {
  id: string; descricao: string; valor: number; data: string; categoria_id: string; evento_id: string | null
  comprador_id: string | null; comprador_nome: string | null; obs: string; criado_em: string
}
export type Recebimento = {
  id: string; venda_id: string; valor: number; forma: string; data: string; usuario_nome: string
  desfeito: boolean; desfeito_por_nome: string | null
}
export type Situacao = 'pago' | 'parcial' | 'pendente' | 'cancelada'
export type VendaPagamento = { id: string; cliente: string; total: number; recebido: number; falta: number; situacao: Situacao; recebimentos: Recebimento[] }
export type LinhaRel = { nome: string; pecas: number; valor: number; lucro: number | null }
export type Relatorio = {
  faturamento: number; pecas: number; vendidas: number; devolvidas: number; descontos: number
  custo: number | null; lucro: number | null; a_receber: number | null
  modelos: LinhaRel[]; marcas: LinhaRel[]; pagamentos: { nome: string; valor: number }[]
  vendedores: LinhaRel[]; por_produto: Record<string, number>
}

export const PAGAMENTOS: Record<string, string> = { pix: 'Pix', dinheiro: 'Dinheiro', debito: 'Débito', credito: 'Crédito', outro: 'Outro' }
export const SITUACOES: Record<Situacao, string> = { pago: 'Pago', parcial: 'Parcial', pendente: 'Pendente', cancelada: 'Cancelada' }
export const PAPEIS: Record<Papel, string> = { admin: 'Admin', dono: 'Dono', vendedor: 'Vendedor', leitor: 'Só leitura' }

export const brl = (n: number) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const FUSO = 'America/Sao_Paulo'
export const diaSP = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: FUSO })
export const hoje = () => diaSP()
export const diasAtras = (n: number) => diaSP(new Date(Date.now() - n * 864e5))
export const dataHora = (s: string) => new Date(s).toLocaleString('pt-BR', { timeZone: FUSO, dateStyle: 'short', timeStyle: 'short' })
export const dataCurta = (s: string) => new Date(s).toLocaleDateString('pt-BR', { timeZone: FUSO })
/** Dia sem hora, como "2026-12-06". */
export const diaCurto = (dia: string) => dataCurta(dia + 'T12:00:00-03:00')
export const pendente = (i: BolsaItem) => i.qtd - i.devolvida - i.vendida
/** No dia do prazo a bolsa ainda não está atrasada. */
export const diasDeAtraso = (b: Bolsa) => b.fechada_em ? 0 : Math.max(0, Math.round((Date.parse(hoje()) - Date.parse(b.prazo)) / 864e5))
/** Dia escolhido no formulário. Hoje vira nulo: o servidor usa a hora exata. */
export const dataIso = (dia: string) => (!dia || dia === hoje() ? null : dia + 'T12:00:00-03:00')

/** Lê "1.234,56", "1234,56" e "1234.56". Retorna NaN se não for um valor. */
export function valor(s: string): number {
  const t = s.trim()
  if (!t) return 0
  if (!/^[\d.,]+$/.test(t)) return NaN
  if (t.includes(',')) return Number(t.replace(/\./g, '').replace(',', '.'))
  return Number(/^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t)
}
export const inteiro = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s) : NaN)
export const paraCampo = (n: number | undefined) => Number(n || 0).toFixed(2).replace('.', ',')

export const rotulo = (p: { nome: string; cor: string; tamanho: string }) => [p.nome, p.cor, p.tamanho].filter(Boolean).join(', ')
export const situacao = (p: Produto) => (p.qtd <= 0 ? 'zerado' : p.qtd <= p.minimo ? 'baixo' : 'ok')
export const SIT: Record<string, string> = { ok: 'Normal', baixo: 'Estoque baixo', zerado: 'Esgotado' }
export const porNome = (a: Grade, b: Grade) => a.nome.localeCompare(b.nome, 'pt-BR')
/** Posição de cada tamanho. Num tamanho de duas grades, vale a grade que vem primeiro pelo nome. */
let posicoes = new Map<string, number>()
export function definirGrades(gs: Grade[]) {
  const m = new Map<string, number>()
  ;[...gs].sort(porNome).forEach((g, i) => g.tamanhos.forEach((t, j) => { const k = t.toLowerCase(); if (!m.has(k)) m.set(k, i * 100 + j) }))
  posicoes = m
}
/** Tamanho fora das grades vai para o fim, em ordem de texto. */
export const compararTam = (a: string, b: string) =>
  (posicoes.get(a.toLowerCase()) ?? 1e9) - (posicoes.get(b.toLowerCase()) ?? 1e9) || a.localeCompare(b, 'pt-BR', { numeric: true })
export const ordem = (a: Produto, b: Produto) =>
  a.nome.localeCompare(b.nome, 'pt-BR') || a.cor.localeCompare(b.cor, 'pt-BR') || compararTam(a.tamanho, b.tamanho)
export const casa = (p: Produto, q: string) => {
  const t = [p.nome, p.cor, p.sku, p.tamanho, p.colecao, p.marca].join(' ').toLowerCase()
  return q.trim().toLowerCase().split(/\s+/).every(x => t.includes(x))
}
export const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
/** Busca por parte do nome (sem acento) ou, se só tiver números, por parte do telefone. */
export function casaCliente(c: Cliente, q: string) {
  const t = semAcento(q).trim()
  if (/^[\d\s().+-]+$/.test(t)) return (c.telefone || '').replace(/\D/g, '').includes(t.replace(/\D/g, ''))
  const n = semAcento(c.nome)
  return t.split(/\s+/).every(w => n.includes(w))
}
export const porNomeCliente = (a: Cliente, b: Cliente) => a.nome.localeCompare(b.nome, 'pt-BR')
export const cpfFormatado = (c: string) => `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`
export const fotoUrl = (f: string | null) => (f ? sb.storage.from('fotos').getPublicUrl(f).data.publicUrl : '')

const slug = (s: string, n: number) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, '').trim().split(/\s+/).map(w => w.slice(0, 3)).join('').toUpperCase().slice(0, n)
export function gerarSku(nome: string, cor: string, tam: string, usados: Set<string>) {
  const base = [slug(nome, 6) || 'PECA', slug(cor, 3), tam].filter(Boolean).join('-')
  let s = base, n = 2
  while (usados.has(s)) s = `${base}-${n++}`
  usados.add(s)
  return s
}

export function msgErro(e: unknown): string {
  const x = e as { code?: string; message?: string; constraint?: string }
  const m = x?.message || ''
  if (x?.code === 'P0001' || (x?.code === '42501' && m.startsWith('Você'))) return m
  if (x?.code === '23505') return m.includes('sku') ? 'Já existe uma peça com esse SKU.' : 'Já existe uma peça com esse modelo, marca, cor e tamanho.'
  if (x?.code === '23514' || x?.code === '22P02' || x?.code === '22003') return 'Algum campo tem um valor inválido. Confira e tente de novo.'
  if (x?.code === '42501') return 'Você não tem permissão para fazer isso.'
  if (/fetch|network/i.test(m)) return 'Sem conexão. Verifique a internet e tente de novo: o envio repetido não duplica.'
  return 'Não foi possível concluir. Tente de novo.'
}

export async function rpc<T = unknown>(nome: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await sb.rpc(nome, args)
  if (error) throw error
  return data as T
}

/** Lê a tabela inteira em páginas (o servidor entrega no máximo 1.000 linhas por vez). */
export async function tudo<T>(tabela: string, ordenar = 'id'): Promise<T[]> {
  const out: T[] = []
  for (;;) {
    const { data, error } = await sb.from(tabela).select('*').order(ordenar).range(out.length, out.length + 999)
    if (error) throw error
    out.push(...(data as T[]))
    if (data.length < 1000) return out
  }
}

/** Célula de planilha CSV para o Excel em português: vírgula decimal e texto que não vira fórmula. */
export function cel(v: unknown) {
  let s = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? '')
  if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s // a planilha não executa o texto como fórmula
  return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}
/** Baixa um CSV separado por ";" e com BOM, que o Excel abre com acentos e colunas certas. */
export const baixarCsv = (nome: string, cab: string[], linhas: unknown[][]) =>
  baixar(nome, '\ufeff' + [cab, ...linhas].map(l => l.map(cel).join(';')).join('\n'), 'text/csv')

export function baixar(nome: string, texto: string, tipo: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([texto], { type: tipo }))
  a.download = nome
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

export async function enviarFoto(file: File): Promise<string> {
  const bmp = await createImageBitmap(file).catch(() => { throw { code: 'P0001', message: 'Não foi possível ler a imagem. Use JPG, PNG ou WEBP.' } })
  const s = Math.min(1, 1200 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s)
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
  g.drawImage(bmp, 0, 0, c.width, c.height)
  const blob = await new Promise<Blob | null>(ok => c.toBlob(ok, 'image/jpeg', 0.85))
  const nome = crypto.randomUUID() + '.jpg'
  const { error } = await sb.storage.from('fotos').upload(nome, blob!, { contentType: 'image/jpeg' })
  if (error) throw { code: 'P0001', message: 'Não foi possível enviar a foto. Tente de novo.' }
  return nome
}
