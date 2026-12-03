import { useState, type FormEvent, type ReactNode } from 'react'
import { sb, type Loja } from './lib'
import { Icone, NomeLoja, type Aba } from './Menu'
import { Campo } from './ui'

const ERROS: Record<string, string> = {
  invalid_credentials: 'E-mail ou senha incorretos.',
  email_not_confirmed: 'Confirme seu e-mail pelo link que enviamos.',
  weak_password: 'Use uma senha mais forte, com ao menos 8 caracteres.',
  user_already_exists: 'Já existe uma conta com esse e-mail.',
  over_email_send_rate_limit: 'Muitos e-mails enviados. Espere alguns minutos.',
  reauthentication_needed: 'Por segurança, saia, entre de novo e tente outra vez.',
  same_password: 'A nova senha precisa ser diferente da atual.',
}
export const texto = (e: { code?: string }) => ERROS[e.code || ''] || 'Não foi possível concluir. Tente de novo.'

const PARTES: [Aba, string, string][] = [
  ['estoque', 'Estoque', 'cada cor e tamanho numa grade'],
  ['venda', 'Venda', 'baixa as peças na hora'],
  ['movimentos', 'Histórico', 'quem mexeu, quando e por quê'],
  ['encomendas', 'Encomendas', 'o que foi pedido ao fornecedor'],
  ['reposicao', 'Reposição', 'o que está acabando'],
  ['relatorios', 'Relatórios', 'o que vende mais no período'],
]

function Acesso({ loja, children }: { loja: Loja; children: ReactNode }) {
  return <div className="acesso">
    <aside className="vitrine"><div><span className="sobrelinha">Gestão de estoque</span><p className="display">Saiba o que tem na loja, peça por peça.</p></div>
      <ul>{PARTES.map(([aba, nome, texto]) => <li key={aba}><Icone aba={aba} /><div><strong>{nome}</strong><small>{texto}</small></div></li>)}</ul></aside>
    <main className="lado"><div className="nome"><NomeLoja loja={loja} /></div>{children}</main>
  </div>
}

export function Entrar({ loja }: { loja: Loja }) {
  const [modo, setModo] = useState<'entrar' | 'criar' | 'senha'>('entrar')
  const [nome, setNome] = useState(''), [email, setEmail] = useState(''), [senha, setSenha] = useState('')
  const [msg, setMsg] = useState(''), [ok, setOk] = useState(''), [ocupado, setOcupado] = useState(false)
  const trocar = (m: typeof modo) => { setModo(m); setMsg(''); setOk('') }
  async function enviar(e: FormEvent) {
    e.preventDefault(); setMsg(''); setOk('')
    if (modo === 'criar' && !nome.trim()) return setMsg('Informe seu nome.')
    if (modo === 'criar' && senha.length < 8) return setMsg('Use uma senha com ao menos 8 caracteres.')
    setOcupado(true)
    const r = modo === 'entrar' ? await sb.auth.signInWithPassword({ email, password: senha })
      : modo === 'criar' ? await sb.auth.signUp({ email, password: senha, options: { data: { nome: nome.trim() }, emailRedirectTo: location.origin } })
      : await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin })
    setOcupado(false)
    if (r.error) return setMsg(texto(r.error))
    if (modo === 'criar') setOk('Se o e-mail ainda não tinha conta, enviamos um link para confirmar.')
    if (modo === 'senha') setOk('Se o e-mail tiver conta, enviamos um link para trocar a senha.')
  }
  return (
    <Acesso loja={loja}><form className="porta" onSubmit={enviar}>
      <h1>{{ entrar: 'Entre na sua conta', criar: 'Crie sua conta', senha: 'Recupere sua senha' }[modo]}</h1>
      {modo === 'criar' && <Campo label="Seu nome"><input value={nome} onChange={e => setNome(e.target.value)} maxLength={80} autoComplete="name" /></Campo>}
      <Campo label="E-mail"><input type="email" required value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" /></Campo>
      {modo !== 'senha' && <Campo label="Senha"><input type="password" required value={senha} onChange={e => setSenha(e.target.value)} autoComplete={modo === 'criar' ? 'new-password' : 'current-password'} /></Campo>}
      <p className="erro" role="alert">{msg}</p>{ok && <p role="status">{ok}</p>}
      <button className="forte cheio" disabled={ocupado}>{{ entrar: 'Entrar', criar: 'Criar conta', senha: 'Enviar link' }[modo]}</button>
      <div className="linha">
        {modo !== 'entrar' && <button type="button" className="leve" onClick={() => trocar('entrar')}>Já tenho conta</button>}
        {modo !== 'criar' && <button type="button" className="leve" onClick={() => trocar('criar')}>Criar conta</button>}
        {modo === 'entrar' && <button type="button" className="leve" onClick={() => trocar('senha')}>Esqueci a senha</button>}
      </div>
    </form></Acesso>
  )
}

/** Grava a nova senha e encerra o acesso nos outros aparelhos. Devolve o erro, ou texto vazio. */
export async function gravarSenha(senha: string, repetir: string): Promise<string> {
  if (senha.length < 8) return 'Use uma senha com ao menos 8 caracteres.'
  if (senha !== repetir) return 'As duas senhas precisam ser iguais.'
  const { error } = await sb.auth.updateUser({ password: senha })
  if (error) return texto(error)
  await sb.auth.signOut({ scope: 'others' }).catch(() => {})
  return ''
}

export function CamposSenha({ senha, setSenha, repetir, setRepetir }: { senha: string; setSenha: (s: string) => void; repetir: string; setRepetir: (s: string) => void }) {
  return <>
    <Campo label="Nova senha"><input type="password" value={senha} onChange={e => setSenha(e.target.value)} autoComplete="new-password" /></Campo>
    <Campo label="Repita a nova senha"><input type="password" value={repetir} onChange={e => setRepetir(e.target.value)} autoComplete="new-password" /></Campo>
  </>
}

/** Usada no link de recuperação e no primeiro acesso com senha provisória. */
export function NovaSenha({ loja, primeira, pronto }: { loja: Loja; primeira?: boolean; pronto: () => void }) {
  const [senha, setSenha] = useState(''), [repetir, setRepetir] = useState(''), [msg, setMsg] = useState(''), [ocupado, setOcupado] = useState(false)
  async function enviar(e: FormEvent) {
    e.preventDefault(); setMsg(''); setOcupado(true)
    const erro = await gravarSenha(senha, repetir)
    setOcupado(false)
    if (erro) setMsg(erro); else pronto()
  }
  return <Acesso loja={loja}><form className="porta" onSubmit={enviar}><h1>Crie uma nova senha</h1>
    {primeira && <p>Sua senha atual é provisória. Escolha uma que só você saiba para começar a usar o app.</p>}
    <CamposSenha {...{ senha, setSenha, repetir, setRepetir }} />
    <p className="erro" role="alert">{msg}</p><button className="forte cheio" disabled={ocupado}>{ocupado ? 'Aguarde…' : 'Salvar senha'}</button>
    {primeira && <div className="linha"><button type="button" className="leve" onClick={() => sb.auth.signOut()}>Sair</button></div>}</form></Acesso>
}
