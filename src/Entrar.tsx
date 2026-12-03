import { useState, type FormEvent } from 'react'
import { fotoUrl, sb, type Loja } from './lib'
import { Campo } from './ui'

const ERROS: Record<string, string> = {
  invalid_credentials: 'E-mail ou senha incorretos.',
  email_not_confirmed: 'Confirme seu e-mail pelo link que enviamos.',
  weak_password: 'Use uma senha mais forte, com ao menos 8 caracteres.',
  user_already_exists: 'Já existe uma conta com esse e-mail.',
  over_email_send_rate_limit: 'Muitos e-mails enviados. Espere alguns minutos.',
  same_password: 'A nova senha precisa ser diferente da atual.',
}
const texto = (e: { code?: string }) => ERROS[e.code || ''] || 'Não foi possível concluir. Tente de novo.'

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
    <div className="tela"><form className="porta" onSubmit={enviar}>
      <div className="etiqueta">{loja.logo ? <img src={fotoUrl(loja.logo)} alt={loja.nome} /> : <h1>{loja.nome}</h1>}</div>
      {modo === 'criar' && <Campo label="Seu nome"><input value={nome} onChange={e => setNome(e.target.value)} maxLength={80} autoComplete="name" /></Campo>}
      <Campo label="E-mail"><input type="email" required value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" /></Campo>
      {modo !== 'senha' && <Campo label="Senha"><input type="password" required value={senha} onChange={e => setSenha(e.target.value)} autoComplete={modo === 'criar' ? 'new-password' : 'current-password'} /></Campo>}
      <p className="erro" role="alert">{msg}</p>{ok && <p role="status">{ok}</p>}
      <button className="forte" disabled={ocupado}>{{ entrar: 'Entrar', criar: 'Criar conta', senha: 'Enviar link' }[modo]}</button>
      <div className="linha">
        {modo !== 'entrar' && <button type="button" className="leve" onClick={() => trocar('entrar')}>Já tenho conta</button>}
        {modo !== 'criar' && <button type="button" className="leve" onClick={() => trocar('criar')}>Criar conta</button>}
        {modo === 'entrar' && <button type="button" className="leve" onClick={() => trocar('senha')}>Esqueci a senha</button>}
      </div>
    </form></div>
  )
}

export function NovaSenha({ pronto }: { pronto: () => void }) {
  const [senha, setSenha] = useState(''), [msg, setMsg] = useState('')
  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (senha.length < 8) return setMsg('Use uma senha com ao menos 8 caracteres.')
    const { error } = await sb.auth.updateUser({ password: senha })
    if (error) setMsg(texto(error)); else pronto()
  }
  return <div className="tela"><form className="porta" onSubmit={enviar}><h1>Crie uma nova senha</h1>
    <Campo label="Nova senha"><input type="password" value={senha} onChange={e => setSenha(e.target.value)} autoComplete="new-password" /></Campo>
    <p className="erro" role="alert">{msg}</p><button className="forte">Salvar senha</button></form></div>
}
