import { useCallback, useEffect, useRef, useState } from 'react'
import { baixar, enviarFoto, hoje, inteiro, msgErro, PAPEIS, rpc, sb, type Grade, type Papel, type Perfil } from './lib'
import { CamposSenha, gravarSenha, texto } from './Entrar'
import { Campo, Janela, parar, Titulo, useApp } from './ui'
import { Banners } from './AjustesBanners'

export function Ajustes() {
  const { perfil, dono } = useApp()
  const [senha, setSenha] = useState(false)
  return <>
    <Titulo>{dono ? 'Ajustes' : 'Conta'}</Titulo>
    <div className="quadros">{dono && <><Equipe /><LojaForm /><Banners /><Grades /><Copia /></>}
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
  const [lista, setLista] = useState<Perfil[] | null>(null), [erro, setErro] = useState('')
  const ler = useCallback(async () => {
    const { data, error } = await sb.from('perfis').select('id,nome,papel,ativo').order('criado_em')
    if (error) setErro('Não foi possível carregar a equipe.'); else { setLista((data as Perfil[]).filter(p => p.papel !== 'admin')); setErro('') }
  }, [])
  useEffect(() => { ler() }, [ler])
  async function salvar(p: Perfil) {
    try { await rpc('salvar_perfil', { p_id: p.id, p_nome: p.nome, p_papel: p.papel, p_ativo: p.ativo }); avisar('Acesso salvo'); await ler() } catch (e) { setErro(msgErro(e)) }
  }
  return <section><h2>Equipe</h2><p className="dica">Quem administra o sistema cria a conta de cada pessoa no painel do Supabase, com senha provisória. Depois, libere o acesso aqui.</p><p className="erro" role="alert">{erro}</p>
    {!lista ? !erro && <p role="status">Carregando…</p> : <ul className="linhas">{lista.map(p => <li key={p.id}><div className="quem"><strong>{p.nome}</strong><small>{p.ativo ? 'Com acesso' : 'Sem acesso'}</small></div>
      <select aria-label={`Papel de ${p.nome}`} value={p.papel} disabled={p.id === perfil.id} onChange={e => salvar({ ...p, papel: e.target.value as Papel })}>{Object.entries(PAPEIS).filter(([k]) => k !== 'admin').map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      {p.id !== perfil.id && <button onClick={() => salvar({ ...p, ativo: !p.ativo })}>{p.ativo ? 'Bloquear' : 'Liberar'}</button>}</li>)}</ul>}</section>
}

function LojaForm() {
  const { loja, recarregarLoja, avisar } = useApp()
  const [nome, setNome] = useState(loja.nome), [cor, setCor] = useState(loja.cor), [logo, setLogo] = useState(loja.logo), [whats, setWhats] = useState(loja.whatsapp || ''), [arq, setArq] = useState<File | null>(null)
  const [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false)
  async function salvar() {
    setErro('')
    if (!nome.trim()) return setErro('Informe o nome da loja.')
    if (whats.trim() && !/^\d{10,15}$/.test(whats.replace(/\D/g, ''))) return setErro('Confira o WhatsApp: DDD e número, com 10 a 15 dígitos.')
    setOcupado(true)
    try { const l = arq ? await enviarFoto(arq) : logo; await rpc('salvar_loja', { p_nome: nome, p_cor: cor, p_logo: l || '', p_whatsapp: whats }); setLogo(l); setArq(null); await recarregarLoja(); avisar('Loja salva') } catch (e) { setErro(msgErro(e)) } finally { setOcupado(false) }
  }
  return <section><h2>Loja</h2><div className="campos"><Campo label="Nome"><input value={nome} maxLength={80} onChange={e => setNome(e.target.value)} /></Campo><Campo label="Cor"><input type="color" value={cor} onChange={e => setCor(e.target.value)} /></Campo>
    <Campo label="WhatsApp da loja (vitrine)"><input type="tel" value={whats} maxLength={20} placeholder="(11) 91234-5678" onChange={e => setWhats(e.target.value)} /></Campo><Campo label="Logo" largo><input type="file" accept="image/*" onChange={e => setArq(e.target.files?.[0] || null)} /></Campo></div>
    {logo && <button className="leve" onClick={() => setLogo(null)}>Remover logo</button>}<p className="erro" role="alert">{erro}</p><button className="forte" disabled={ocupado} onClick={salvar}>Salvar loja</button></section>
}

function Grades() {
  const { grades } = useApp()
  const [form, setForm] = useState<Grade | 'nova' | null>(null)
  return <section><h2>Grades de tamanho</h2><p className="dica">No cadastro de peça, você escolhe uma grade e marca os tamanhos dela. Mudar ou excluir uma grade não muda as peças já cadastradas.</p>
    {grades.length > 0 && <ul className="linhas">{grades.map(g => <li key={g.id}><div className="quem"><strong>{g.nome}</strong><small>{g.tamanhos.join(' · ')}</small></div>
      <button onClick={() => setForm(g)}>Editar</button></li>)}</ul>}
    <button onClick={() => setForm('nova')}>Nova grade</button>
    {form && <GradeForm grade={form === 'nova' ? undefined : form} fechar={() => setForm(null)} />}</section>
}

const MAX_TAMS = 60
function GradeForm({ grade, fechar }: { grade?: Grade; fechar: () => void }) {
  const { recarregar, avisar } = useApp()
  const id = useRef(grade?.id || crypto.randomUUID())
  const [nome, setNome] = useState(grade?.nome || ''), [tams, setTams] = useState<string[]>(grade?.tamanhos || [])
  const [novo, setNovo] = useState(''), [de, setDe] = useState(''), [ate, setAte] = useState(''), [passo, setPasso] = useState('1')
  const [erro, setErro] = useState(''), [excluir, setExcluir] = useState(false)
  /** Junta à grade o que ainda não está nela. Devolve o erro, se houver. */
  function juntar(novos: string[]): string {
    const ts = [...tams]
    for (const t of novos.map(x => x.trim()).filter(Boolean)) {
      if (/[.,]/.test(t)) return 'Meio número não é aceito. Use números inteiros ou letras.'
      if (t.length > 10) return 'Cada tamanho pode ter até 10 letras.'
      if (!ts.some(x => x.toLowerCase() === t.toLowerCase())) ts.push(t)
    }
    if (ts.length > MAX_TAMS) return `A grade pode ter até ${MAX_TAMS} tamanhos.`
    setTams(ts); return ''
  }
  function adicionar() { const e = juntar([novo]); setErro(e); if (!e) setNovo('') }
  function gerar() {
    const a = inteiro(de), b = inteiro(ate), n = Number(passo)
    if (Number.isNaN(a) || Number.isNaN(b)) return setErro('Use números inteiros em "de" e "até".')
    if (b < a) return setErro('O "até" precisa ser maior que o "de".')
    if ((b - a) / n + 1 > MAX_TAMS) return setErro(`A grade pode ter até ${MAX_TAMS} tamanhos.`)
    const e = juntar(Array.from({ length: Math.floor((b - a) / n) + 1 }, (_, i) => String(a + i * n)))
    setErro(e); if (!e) { setDe(''); setAte('') }
  }
  const mover = (i: number, d: number) => { const ts = [...tams]; [ts[i], ts[i + d]] = [ts[i + d], ts[i]]; setTams(ts) }
  async function salvar() {
    if (!nome.trim()) parar('Dê um nome para a grade.')
    if (!tams.length) parar('Adicione ao menos um tamanho.')
    await rpc('salvar_grade', { p_id: id.current, p_nome: nome, p_tamanhos: tams }); avisar('Grade salva'); fechar(); recarregar()
  }
  if (excluir && grade) return <Janela key="x" titulo="Excluir grade" botao="Excluir grade" perigo fechar={() => setExcluir(false)} salvar={async () => { await rpc('excluir_grade', { p_id: grade.id }); avisar('Grade excluída'); fechar(); recarregar() }}>
    <p>A grade {grade.nome} sai da lista do cadastro. As peças já cadastradas continuam com os mesmos tamanhos.</p></Janela>
  return <Janela titulo={grade ? 'Editar grade' : 'Nova grade'} botao="Salvar grade" fechar={fechar} salvar={salvar}
    extra={grade && <button type="button" className="leve perigo-t" onClick={() => setExcluir(true)}>Excluir</button>}>
    <div className="campos">
      <Campo label="Nome" largo><input value={nome} maxLength={40} placeholder="Calçados" onChange={e => setNome(e.target.value)} /></Campo>
      <fieldset className="largo"><legend>Tamanhos, na ordem em que aparecem</legend>
        {tams.length ? <ol className="tams">{tams.map((t, i) => <li key={t}><span>{t}</span>
          <button type="button" className="leve" aria-label={`Mover ${t} para antes`} disabled={i === 0} onClick={() => mover(i, -1)}>‹</button>
          <button type="button" className="leve" aria-label={`Mover ${t} para depois`} disabled={i === tams.length - 1} onClick={() => mover(i, 1)}>›</button>
          <button type="button" className="leve" aria-label={`Tirar ${t}`} onClick={() => setTams(tams.filter(x => x !== t))}>✕</button></li>)}</ol>
          : <p className="dica">Nenhum tamanho ainda.</p>}</fieldset>
      <Campo label="Adicionar tamanho"><input value={novo} maxLength={10} placeholder="GG2" onChange={e => setNovo(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); adicionar() } }} /></Campo>
      <div className="linha fim"><button type="button" onClick={adicionar} disabled={!novo.trim()}>Adicionar</button></div>
      <fieldset className="largo"><legend>Ou gere uma sequência de números</legend><div className="campos">
        <Campo label="De"><input value={de} inputMode="numeric" placeholder="32" onChange={e => setDe(e.target.value)} /></Campo>
        <Campo label="Até"><input value={ate} inputMode="numeric" placeholder="45" onChange={e => setAte(e.target.value)} /></Campo>
        <Campo label="De quanto em quanto"><select value={passo} onChange={e => setPasso(e.target.value)}><option value="1">De 1 em 1</option><option value="2">De 2 em 2</option></select></Campo>
        <div className="linha fim"><button type="button" onClick={gerar} disabled={!de.trim() || !ate.trim()}>Gerar</button></div></div></fieldset>
    </div>
    <p className="erro" role="alert">{erro}</p></Janela>
}

function Copia() {
  const { recarregar, recarregarLoja, avisar } = useApp()
  const [arq, setArq] = useState<File | null>(null), [ocupado, setOcupado] = useState(false)
  async function fazer() {
    setOcupado(true)
    try { baixar(`backup-estoque-${hoje()}.json`, JSON.stringify(await rpc('baixar_backup')), 'application/json') } catch (e) { avisar(msgErro(e)) } finally { setOcupado(false) }
  }
  return <section><h2>Backup</h2><p className="dica">Guarda peças, grades de tamanho, clientes, vendas, recebimentos, encomendas, bolsas e histórico. Não inclui os arquivos de fotos nem as contas. O arquivo contém custos e os dados dos clientes.</p>
    <button disabled={ocupado} onClick={fazer}>Baixar backup</button>
    <Campo label="Restaurar, só com o estoque vazio"><input type="file" accept=".json,application/json" onChange={e => { setArq(e.target.files?.[0] || null); e.target.value = '' }} /></Campo>
    {arq && <Janela titulo="Restaurar backup" botao="Restaurar" fechar={() => setArq(null)} salvar={async () => {
      let p; try { p = JSON.parse(await arq.text()) } catch { throw { code: 'P0001', message: 'Este arquivo não é um backup válido.' } }
      await rpc('restaurar_backup', { p }); avisar('Backup restaurado'); setArq(null); recarregarLoja(); recarregar() }}><p>Os dados de {arq.name} serão gravados neste estoque.</p></Janela>}</section>
}
