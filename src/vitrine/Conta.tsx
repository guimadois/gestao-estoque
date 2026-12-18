import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { LogOut, User } from 'lucide-react'
import { brl, sb } from '../lib'
import type { MinhaContaDados } from './dados'

// Minha conta: login por código no e-mail (sem senha), ligado ao cadastro de clientes. Opcional: carrinho e avise-me
// funcionam sem conta. O navegador só chama as funções minha_conta, criar_minha_conta e salvar_minha_conta,
// que devolvem e gravam apenas os dados de quem está logada.

type Estado = {
  /** undefined: ainda descobrindo; null: sem login. */
  email: string | null | undefined
  /** null: logada, mas sem o primeiro cadastro. */
  conta: MinhaContaDados | null | undefined
  /** A pessoa logada é da equipe da loja, não cliente. */
  equipe: boolean
  falhou: boolean
  recarregar: () => Promise<void>
  sair: () => Promise<void>
}
const ContaCtx = createContext<Estado>(null!)
export const useConta = () => useContext(ContaCtx)

export function ContaProvider({ children }: { children: ReactNode }) {
  const [email, setEmail] = useState<string | null | undefined>()
  const [uid, setUid] = useState<string>()
  const [conta, setConta] = useState<MinhaContaDados | null | undefined>()
  const [equipe, setEquipe] = useState(false), [falhou, setFalhou] = useState(false)
  useEffect(() => {
    sb.auth.getSession().then(({ data }) => { setEmail(data.session?.user.email ?? null); setUid(data.session?.user.id) })
    // Sem await aqui dentro: o cliente de login trava se uma chamada esperar por ele neste ponto.
    const { data } = sb.auth.onAuthStateChange((_, s) => { setEmail(s?.user.email ?? null); setUid(s?.user.id) })
    return () => data.subscription.unsubscribe()
  }, [])
  const recarregar = useCallback(async () => {
    if (!uid) { setConta(undefined); setEquipe(false); setFalhou(false); return }
    const { data, error } = await sb.rpc('minha_conta')
    setEquipe(!!error && error.code === '42501'); setFalhou(!!error && error.code !== '42501')
    setConta(error ? undefined : data)
  }, [uid])
  useEffect(() => { recarregar() }, [recarregar])
  const sair = useCallback(async () => { await sb.auth.signOut() }, [])
  const valor = useMemo(() => ({ email, conta, equipe, falhou, recarregar, sair }), [email, conta, equipe, falhou, recarregar, sair])
  return <ContaCtx.Provider value={valor}>{children}</ContaCtx.Provider>
}

const ERROS_LOGIN: Record<string, string> = {
  over_email_send_rate_limit: 'Muitos e-mails enviados. Espere alguns minutos e tente de novo.',
  over_request_rate_limit: 'Muitas tentativas. Espere alguns minutos e tente de novo.',
  otp_expired: 'Esse código venceu ou não confere. Peça um novo.',
  validation_failed: 'Confira o e-mail digitado.',
  email_address_invalid: 'Confira o e-mail digitado.',
}
const erroLogin = (e: { code?: string }) => ERROS_LOGIN[e.code || ''] || 'Não foi possível concluir agora. Tente de novo em instantes.'
/** Mensagens do banco são escritas para a cliente; qualquer outro erro (rede, servidor) vira texto genérico. */
const erroBanco = (e: { code?: string; message: string }) => e.code === 'P0001' ? e.message : 'Não foi possível salvar agora. Tente de novo em instantes.'

const dia = (s: string) => new Date(s).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
const diaPrazo = (s: string) => new Date(s + 'T12:00:00').toLocaleDateString('pt-BR')

function Campo({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return <label className="vt-campo"><span>{rotulo}</span>{children}</label>
}

/** Passo 1: e-mail. Passo 2: código de 6 dígitos. */
function Entrada() {
  const [passo, setPasso] = useState<'email' | 'codigo'>('email')
  const [email, setEmail] = useState(''), [codigo, setCodigo] = useState(''), [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false)
  async function pedir(e?: FormEvent) {
    e?.preventDefault()
    if (ocupado) return
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return setErro('Informe um e-mail válido.')
    setErro(''); setOcupado(true)
    // "conta: cliente" faz o banco criar a conta sem perfil da equipe.
    const { error } = await sb.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true, data: { conta: 'cliente' } } })
    setOcupado(false)
    if (error) return setErro(erroLogin(error))
    setCodigo(''); setPasso('codigo')
  }
  async function entrar(e: FormEvent) {
    e.preventDefault()
    if (ocupado) return
    if (!/^\d{6}$/.test(codigo)) return setErro('O código tem 6 números.')
    setErro(''); setOcupado(true)
    const { error } = await sb.auth.verifyOtp({ email: email.trim(), token: codigo, type: 'email' })
    setOcupado(false)
    if (error) setErro(erroLogin(error))
  }
  if (passo === 'email') return <form onSubmit={pedir} noValidate className="vt-conta-form">
    <p>Entre para ver seus dados, suas compras e encomendas. Enviamos um código de 6 números para o seu e-mail, sem senha. Não precisa de conta para comprar.</p>
    <Campo rotulo="Seu e-mail"><input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" inputMode="email" maxLength={120} required autoFocus /></Campo>
    <p className="erro" role="alert">{erro}</p>
    <button className="forte" disabled={ocupado}>{ocupado ? 'Enviando…' : 'Enviar código'}</button>
  </form>
  return <form onSubmit={entrar} noValidate className="vt-conta-form">
    <p role="status">Enviamos um código para <strong>{email.trim()}</strong>. Pode demorar um minuto. Veja também a caixa de spam.</p>
    <Campo rotulo="Código de 6 números"><input value={codigo} onChange={e => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required autoFocus /></Campo>
    <p className="erro" role="alert">{erro}</p>
    <button className="forte" disabled={ocupado}>{ocupado ? 'Entrando…' : 'Entrar'}</button>
    <div className="vt-acoes">
      <button type="button" disabled={ocupado} onClick={() => pedir()}>Enviar outro código</button>
      <button type="button" className="leve" disabled={ocupado} onClick={() => { setPasso('email'); setErro('') }}>Trocar e-mail</button>
    </div>
  </form>
}

/** Primeiro acesso: nome, telefone e CPF (opcional). */
function Cadastro() {
  const { recarregar } = useConta()
  const [nome, setNome] = useState(''), [tel, setTel] = useState(''), [cpf, setCpf] = useState(''), [ok, setOk] = useState(false)
  const [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false)
  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (ocupado) return
    if (nome.trim().length < 2) return setErro('Informe seu nome.')
    if (!/^\d{10,13}$/.test(tel.replace(/\D/g, ''))) return setErro('Informe um telefone válido, com DDD.')
    if (!ok) return setErro('Para criar a conta, aceite o uso dos seus dados.')
    setErro(''); setOcupado(true)
    const { error } = await sb.rpc('criar_minha_conta', { p_nome: nome, p_telefone: tel, p_cpf: cpf })
    if (error) { setOcupado(false); return setErro(erroBanco(error)) }
    await recarregar(); setOcupado(false)
  }
  return <form onSubmit={enviar} noValidate className="vt-conta-form">
    <p>Primeiro acesso: conte um pouco sobre você.</p>
    <Campo rotulo="Seu nome"><input value={nome} onChange={e => setNome(e.target.value)} autoComplete="name" maxLength={80} required autoFocus /></Campo>
    <Campo rotulo="Telefone ou WhatsApp, com DDD"><input type="tel" value={tel} onChange={e => setTel(e.target.value)} inputMode="tel" autoComplete="tel" placeholder="(11) 91234-5678" maxLength={20} required /></Campo>
    <Campo rotulo="CPF (opcional)"><input value={cpf} onChange={e => setCpf(e.target.value)} inputMode="numeric" autoComplete="off" placeholder="000.000.000-00" maxLength={14} /></Campo>
    <label className="vt-consente"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} />
      <span>Autorizo a loja a guardar meus dados para me atender e registrar minhas compras. Só eu e a equipe da loja vemos esses dados. Posso pedir a correção ou a exclusão a qualquer momento.</span></label>
    <p className="erro" role="alert">{erro}</p>
    <button className="forte" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Criar minha conta'}</button>
  </form>
}

function Dados({ c }: { c: MinhaContaDados }) {
  const { recarregar } = useConta()
  const [nome, setNome] = useState(c.nome), [tel, setTel] = useState(c.telefone ?? ''), [cpf, setCpf] = useState(c.cpf ?? '')
  const [erro, setErro] = useState(''), [ok, setOk] = useState(false), [ocupado, setOcupado] = useState(false)
  // A conta pode mudar por fora (a equipe liga ao cadastro): o formulário acompanha.
  useEffect(() => { setNome(c.nome); setTel(c.telefone ?? ''); setCpf(c.cpf ?? '') }, [c.nome, c.telefone, c.cpf])
  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (ocupado) return
    if (nome.trim().length < 2) return setErro('Informe seu nome.')
    if (!/^\d{10,13}$/.test(tel.replace(/\D/g, ''))) return setErro('Informe um telefone válido, com DDD.')
    setErro(''); setOk(false); setOcupado(true)
    const { error } = await sb.rpc('salvar_minha_conta', { p_nome: nome, p_telefone: tel, p_cpf: cpf })
    if (error) { setOcupado(false); return setErro(erroBanco(error)) }
    await recarregar(); setOcupado(false); setOk(true)
  }
  return <form onSubmit={salvar} noValidate className="vt-conta-form">
    <Campo rotulo="Nome"><input value={nome} onChange={e => { setNome(e.target.value); setOk(false) }} autoComplete="name" maxLength={80} required /></Campo>
    <Campo rotulo="Telefone ou WhatsApp, com DDD"><input type="tel" value={tel} onChange={e => { setTel(e.target.value); setOk(false) }} inputMode="tel" autoComplete="tel" maxLength={20} required /></Campo>
    <Campo rotulo="CPF (opcional)"><input value={cpf} onChange={e => { setCpf(e.target.value); setOk(false) }} inputMode="numeric" autoComplete="off" maxLength={14} /></Campo>
    <Campo rotulo="E-mail de acesso"><input value={c.email} readOnly aria-describedby="vt-email-nota" /></Campo>
    <small id="vt-email-nota">O e-mail é o do seu login e não muda por aqui.</small>
    <p className="erro" role="alert">{erro}</p>
    <div role="status">{ok && <p className="vt-ok">Dados salvos.</p>}</div>
    <button className="forte" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Salvar dados'}</button>
  </form>
}

const STATUS_ENCOMENDA = { apedir: 'Registrada, ainda a pedir ao fornecedor', pedido: 'Pedida ao fornecedor' }

function Historico({ c }: { c: MinhaContaDados }) {
  const h = useId()
  return <>
    <section aria-labelledby={h + 'c'} className="vt-conta-bloco"><h3 id={h + 'c'}>Minhas compras</h3>
      {!c.compras.length ? <p className="vt-vazio">Nenhuma compra registrada ainda.</p> : <ul>{c.compras.map((v, i) => <li key={i}>
        <div><strong>{dia(v.data)}</strong><small>{v.pecas.map(p => `${p.qtd}x ${p.nome}`).join(', ') || 'Peças da compra'}</small></div>
        <span className="vt-sub-total">{brl(v.valor)}</span></li>)}</ul>}</section>
    <section aria-labelledby={h + 'e'} className="vt-conta-bloco"><h3 id={h + 'e'}>Encomendas em aberto</h3>
      {!c.encomendas.length ? <p className="vt-vazio">Nenhuma encomenda em aberto.</p> : <ul>{c.encomendas.map((e, i) => <li key={i}>
        <div><strong>{e.qtd}x {e.nome}</strong><small>{STATUS_ENCOMENDA[e.status]}, desde {dia(e.data)}</small></div></li>)}</ul>}</section>
    <section aria-labelledby={h + 'b'} className="vt-conta-bloco"><h3 id={h + 'b'}>Bolsas de condicional abertas</h3>
      {!c.bolsas.length ? <p className="vt-vazio">Nenhuma bolsa aberta.</p> : <ul>{c.bolsas.map((b, i) => <li key={i}>
        <div><strong>Saiu em {dia(b.saida)}, devolver até {diaPrazo(b.prazo)}</strong><small>{b.pecas.map(p => `${p.qtd}x ${p.nome}`).join(', ')}</small></div></li>)}</ul>}</section>
  </>
}

/** Conteúdo da gaveta: muda conforme a pessoa esteja sem login, sem cadastro, pendente ou ligada. */
function Corpo() {
  const { email, conta, equipe, falhou, recarregar } = useConta()
  if (email === undefined || (email && conta === undefined && !equipe && !falhou)) return <p role="status" className="vt-vazio">Carregando…</p>
  if (!email) return <Entrada />
  if (equipe) return <p>Este e-mail é da equipe da loja. Para ver Minha conta, entre com o e-mail de cliente.</p>
  if (falhou) return <><p>Não foi possível carregar sua conta. Verifique a internet.</p><button className="forte" onClick={recarregar}>Tentar de novo</button></>
  if (!conta) return <Cadastro />
  return <>
    {conta.pendente && <p className="vt-ok" role="status">Recebemos seu cadastro. A loja vai confirmar seus dados e ligar sua conta ao cadastro de clientes. Até lá, você vê só o que informou aqui.</p>}
    <section aria-labelledby="vt-dados" className="vt-conta-bloco"><h3 id="vt-dados">Meus dados</h3><Dados c={conta} /></section>
    {!conta.pendente && <Historico c={conta} />}
  </>
}

/** Botão do cabeçalho e a gaveta de Minha conta. */
export function MinhaContaPainel() {
  const { email, conta, sair } = useConta()
  const [aberto, setAberto] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current; if (!d) return; if (aberto && !d.open) d.showModal(); if (!aberto && d.open) d.close() }, [aberto])
  return <>
    <button className="vt-contato" onClick={() => setAberto(true)} aria-haspopup="dialog"><User aria-hidden="true" />&nbsp;Minha conta</button>
    <dialog ref={ref} className="vt-gaveta" aria-label="Minha conta" onClose={() => setAberto(false)} onClick={e => { if (e.target === ref.current) setAberto(false) }}>
      <div className="vt-gaveta-corpo">
        <header><h2>{conta ? `Olá, ${conta.nome.split(' ')[0]}` : 'Minha conta'}</h2><button className="leve" onClick={() => setAberto(false)} aria-label="Fechar Minha conta">Fechar</button></header>
        <div className="vt-conta-corpo">{aberto && <Corpo />}</div>
        {email && <footer><button onClick={async () => { await sair(); setAberto(false) }}><LogOut aria-hidden="true" /> Sair da conta</button></footer>}
      </div>
    </dialog>
  </>
}
