import { useCallback, useEffect, useState } from 'react'
import { baixar, enviarFoto, hoje, msgErro, PAPEIS, rpc, sb, type Papel, type Perfil } from './lib'
import { CamposSenha, gravarSenha, texto } from './Entrar'
import { Campo, Janela, parar, Titulo, useApp } from './ui'

export function Ajustes() {
  const { perfil, dono } = useApp()
  const [senha, setSenha] = useState(false)
  return <>
    <Titulo grupo="Gestão">{dono ? 'Ajustes' : 'Conta'}</Titulo>
    <div className="quadros">{dono && <><Equipe /><LojaForm /><Copia /></>}
      <section><h2>Sua conta</h2><p>{perfil.nome}, {PAPEIS[perfil.papel].toLowerCase()}</p><div className="linha"><button onClick={() => setSenha(true)}>Trocar senha</button><button onClick={() => sb.auth.signOut()}>Sair</button></div></section></div>
    {senha && <TrocarSenha fechar={() => setSenha(false)} />}
  </>
}

function TrocarSenha({ fechar }: { fechar: () => void }) {
  const { avisar } = useApp()
  const [atual, setAtual] = useState(''), [senha, setSenha] = useState(''), [repetir, setRepetir] = useState('')
  async function salvar() {
    const { data } = await sb.auth.getSession()
    // Entrar de novo confirma que quem está na tela sabe a senha atual.
    const { error } = await sb.auth.signInWithPassword({ email: data.session?.user.email || '', password: atual })
    if (error) parar(error.code === 'invalid_credentials' ? 'A senha atual está incorreta.' : texto(error))
    const erro = await gravarSenha(senha, repetir)
    if (erro) parar(erro)
    avisar('Senha trocada'); fechar()
  }
  return <Janela titulo="Trocar senha" botao="Trocar senha" fechar={fechar} salvar={salvar}>
    <Campo label="Senha atual"><input type="password" value={atual} onChange={e => setAtual(e.target.value)} autoComplete="current-password" /></Campo>
    <CamposSenha {...{ senha, setSenha, repetir, setRepetir }} /></Janela>
}

function Equipe() {
  const { perfil, avisar } = useApp()
  const [lista, setLista] = useState<Perfil[]>([]), [erro, setErro] = useState('')
  const ler = useCallback(async () => {
    const { data, error } = await sb.from('perfis').select('id,nome,papel,ativo').order('criado_em')
    if (error) setErro('Não foi possível carregar a equipe.'); else { setLista((data as Perfil[]).filter(p => p.papel !== 'admin')); setErro('') }
  }, [])
  useEffect(() => { ler() }, [ler])
  async function salvar(p: Perfil) {
    try { await rpc('salvar_perfil', { p_id: p.id, p_nome: p.nome, p_papel: p.papel, p_ativo: p.ativo }); avisar('Acesso salvo'); await ler() } catch (e) { setErro(msgErro(e)) }
  }
  return <section><h2>Equipe</h2><p className="dica">Cada pessoa cria a própria conta na tela de entrada. Depois, libere o acesso aqui.</p><p className="erro" role="alert">{erro}</p>
    <ul className="linhas">{lista.map(p => <li key={p.id}><div className="quem"><strong>{p.nome}</strong><small>{p.ativo ? 'Com acesso' : 'Sem acesso'}</small></div>
      <select aria-label={`Papel de ${p.nome}`} value={p.papel} disabled={p.id === perfil.id} onChange={e => salvar({ ...p, papel: e.target.value as Papel })}>{Object.entries(PAPEIS).filter(([k]) => k !== 'admin').map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      {p.id !== perfil.id && <button className={p.ativo ? '' : 'forte'} onClick={() => salvar({ ...p, ativo: !p.ativo })}>{p.ativo ? 'Bloquear' : 'Liberar'}</button>}</li>)}</ul></section>
}

function LojaForm() {
  const { loja, recarregarLoja, avisar } = useApp()
  const [nome, setNome] = useState(loja.nome), [cor, setCor] = useState(loja.cor), [logo, setLogo] = useState(loja.logo), [arq, setArq] = useState<File | null>(null)
  const [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false)
  async function salvar() {
    setErro('')
    if (!nome.trim()) return setErro('Informe o nome da loja.')
    setOcupado(true)
    try { const l = arq ? await enviarFoto(arq) : logo; await rpc('salvar_loja', { p_nome: nome, p_cor: cor, p_logo: l || '' }); setLogo(l); setArq(null); await recarregarLoja(); avisar('Loja salva') } catch (e) { setErro(msgErro(e)) } finally { setOcupado(false) }
  }
  return <section><h2>Loja</h2><div className="campos"><Campo label="Nome"><input value={nome} maxLength={80} onChange={e => setNome(e.target.value)} /></Campo><Campo label="Cor"><input type="color" value={cor} onChange={e => setCor(e.target.value)} /></Campo>
    <Campo label="Logo" largo><input type="file" accept="image/*" onChange={e => setArq(e.target.files?.[0] || null)} /></Campo></div>
    {logo && <button className="leve" onClick={() => setLogo(null)}>Remover logo</button>}<p className="erro" role="alert">{erro}</p><button className="forte" disabled={ocupado} onClick={salvar}>Salvar loja</button></section>
}

function Copia() {
  const { recarregar, recarregarLoja, avisar } = useApp()
  const [arq, setArq] = useState<File | null>(null), [ocupado, setOcupado] = useState(false)
  async function fazer() {
    setOcupado(true)
    try { baixar(`backup-estoque-${hoje()}.json`, JSON.stringify(await rpc('baixar_backup')), 'application/json') } catch (e) { avisar(msgErro(e)) } finally { setOcupado(false) }
  }
  return <section><h2>Backup</h2><p className="dica">Guarda peças, vendas, encomendas, bolsas e histórico. Não inclui os arquivos de fotos nem as contas. O arquivo contém custos, nomes e telefones de clientes.</p>
    <button disabled={ocupado} onClick={fazer}>Baixar backup</button>
    <Campo label="Restaurar, só com o estoque vazio"><input type="file" accept=".json,application/json" onChange={e => { setArq(e.target.files?.[0] || null); e.target.value = '' }} /></Campo>
    {arq && <Janela titulo="Restaurar backup" botao="Restaurar" fechar={() => setArq(null)} salvar={async () => {
      let p; try { p = JSON.parse(await arq.text()) } catch { throw { code: 'P0001', message: 'Este arquivo não é um backup válido.' } }
      await rpc('restaurar_backup', { p }); avisar('Backup restaurado'); setArq(null); recarregarLoja(); recarregar() }}><p>Os dados de {arq.name} serão gravados neste estoque.</p></Janela>}</section>
}
