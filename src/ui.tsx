import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Image as ImageIcon } from 'lucide-react'
import { fotoUrl, msgErro, type Aviso, type Bolsa, type Cliente, type ContaCliente, type Encomenda, type Grade, type Loja, type Perfil, type Produto } from './lib'

export type Item = { produto_id: string; qtd: string; preco: string }
export type Ctx = {
  perfil: Perfil; loja: Loja; produtos: Produto[]; encomendas: Encomenda[]; bolsas: Bolsa[]; grades: Grade[]; clientes: Cliente[]; avisos: Aviso[]; contasPendentes: ContaCliente[]; versao: number
  dono: boolean; vende: boolean
  recarregar: () => Promise<void>; recarregarLoja: () => Promise<void>; avisar: (m: string) => void
  carrinho: Item[]; setCarrinho: (f: (c: Item[]) => Item[]) => void; vender: (p: Produto) => void
}
export const AppCtx = createContext<Ctx>(null!)
export const useApp = () => useContext(AppCtx)

/** Janela de formulário: cuida do envio, do erro e do botão travado. */
export function Janela({ titulo, fechar, salvar, botao = 'Salvar', perigo, extra, children }: {
  titulo: string; fechar: () => void; salvar?: () => Promise<void>; botao?: string; perigo?: boolean; extra?: ReactNode; children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal() }, [])
  async function enviar(e: FormEvent) {
    // Uma janela aberta de dentro de outra (pelo portal) não envia a de fora.
    e.preventDefault(); e.stopPropagation()
    if (!salvar || ocupado) return
    setErro(''); setOcupado(true)
    try { await salvar() } catch (x) { setErro(msgErro(x)) } finally { setOcupado(false) }
  }
  return (
    <dialog ref={ref} aria-label={titulo} onClose={e => { if (e.target === ref.current) fechar() }} onCancel={e => { if (e.target !== ref.current) return; e.preventDefault(); if (!ocupado) fechar() }}>
      <form onSubmit={enviar} noValidate>
        <h2>{titulo}</h2>
        {children}
        <p className="erro" role="alert">{erro}</p>
        <div className="pe">
          {extra}<span className="vao" />
          <button type="button" onClick={fechar} disabled={ocupado}>{salvar ? 'Cancelar' : 'Fechar'}</button>
          {salvar && <button className={perigo ? 'perigo' : 'forte'} disabled={ocupado}>{ocupado ? 'Aguarde…' : botao}</button>}
        </div>
      </form>
    </dialog>
  )
}

/** Erro de validação que aparece na própria janela. */
export const parar = (message: string): never => { throw { code: 'P0001', message } }

export function Campo({ label, children, largo }: { label: string; children: ReactNode; largo?: boolean }) {
  return <label className={'campo' + (largo ? ' largo' : '')}><span>{label}</span>{children}</label>
}

export function Foto({ foto, p }: { foto: string | null; p?: boolean }) {
  const [falhou, setFalhou] = useState(false)
  useEffect(() => setFalhou(false), [foto])
  const cls = 'foto' + (p ? ' mini' : '')
  if (!foto || falhou) return <span className={cls + ' sem-foto'} aria-hidden="true"><ImageIcon /></span>
  return <img className={cls} src={fotoUrl(foto)} alt="" loading="lazy" onError={() => setFalhou(true)} />
}

export function Titulo({ children, acoes }: { children: ReactNode; acoes?: ReactNode }) {
  return <div className="titulo"><div><h1>{children}</h1></div><span className="vao" />{acoes}</div>
}

export const Vazio = ({ children }: { children: ReactNode }) => <div className="vazio">{children}</div>

export function EscolhePeca({ valor, mudar, soCom, vazio }: { valor: string; mudar: (id: string) => void; soCom?: boolean; vazio?: string }) {
  const { produtos } = useApp()
  return (
    <select value={valor} onChange={e => mudar(e.target.value)}>
      <option value="">{vazio || 'Escolha a peça'}</option>
      {produtos.filter(p => !soCom || p.qtd > 0 || p.id === valor).map(p =>
        <option key={p.id} value={p.id}>{[p.nome, p.cor, p.tamanho].filter(Boolean).join(', ')} ({p.sku}) tem {p.qtd}</option>)}
    </select>
  )
}

/** Tamanho de uma peça só, agrupado por grade. Um tamanho fora das grades continua na lista. */
export function EscolheTamanho({ valor, mudar, disabled }: { valor: string; mudar: (t: string) => void; disabled?: boolean }) {
  const { grades } = useApp()
  const solto = valor && !grades.some(g => g.tamanhos.includes(valor))
  return (
    <select value={valor} onChange={e => mudar(e.target.value)} disabled={disabled}>
      <option value="">Sem tamanho</option>
      {solto && <option value={valor}>{valor}</option>}
      {grades.map(g => <optgroup key={g.id} label={g.nome}>{g.tamanhos.map(t => <option key={t} value={t}>{t}</option>)}</optgroup>)}
    </select>
  )
}
