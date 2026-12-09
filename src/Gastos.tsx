import { useCallback, useEffect, useState } from 'react'
import { brl, diaCurto, hoje, msgErro, paraCampo, sb, valor, type CategoriaGasto, type Evento, type Gasto } from './lib'
import { Campo, Janela, parar, Titulo, useApp, Vazio } from './ui'

type Pessoa = { id: string; nome: string; ativo: boolean }
type Parte = 'lancamentos' | 'eventos' | 'consolidado' | 'categorias'
const PARTES: [Parte, string][] = [['lancamentos', 'Lançamentos'], ['eventos', 'Eventos'], ['consolidado', 'Consolidado'], ['categorias', 'Categorias']]
const OUTRA = '__outra'

const mesAtual = () => hoje().slice(0, 7)
const soma = (gs: Gasto[]) => gs.reduce((a, g) => a + Number(g.valor), 0)
const maisRecentes = (a: Gasto, b: Gasto) => b.data.localeCompare(a.data) || b.criado_em.localeCompare(a.criado_em)
const porTexto = (a: string, b: string) => a.localeCompare(b, 'pt-BR')
const chaveComprador = (g: Gasto) => (g.comprador_id ? 'p:' + g.comprador_id : 'n:' + (g.comprador_nome || '').toLowerCase())

/** Troca a mensagem genérica do banco por uma que explica o que fazer. */
async function tratar(fn: () => PromiseLike<{ error: unknown }>, mensagens: Record<string, string>) {
  const { error } = await fn()
  if (!error) return
  const code = (error as { code?: string }).code || ''
  if (mensagens[code]) parar(mensagens[code])
  throw error
}

/** Só dono e admin chegam aqui: o banco recusa a leitura e a escrita de qualquer outro papel. */
export function Gastos() {
  const { versao, avisar } = useApp()
  const [parte, setParte] = useState<Parte>('lancamentos')
  const [dados, setDados] = useState<{ gastos: Gasto[]; eventos: Evento[]; categorias: CategoriaGasto[]; pessoas: Pessoa[] } | null>(null)
  const [erro, setErro] = useState(false)
  const carregar = useCallback(async () => {
    const [g, e, c, p] = await Promise.all([
      sb.from('gastos').select('*').order('data', { ascending: false }).range(0, 4999),
      sb.from('eventos').select('*').order('data', { ascending: false }),
      sb.from('categorias_gasto').select('*').order('nome'),
      sb.from('perfis').select('id,nome,ativo'),
    ])
    if (g.error || e.error || c.error || p.error) { setErro(true); return }
    setErro(false)
    setDados({ gastos: g.data as Gasto[], eventos: e.data as Evento[], categorias: c.data as CategoriaGasto[], pessoas: p.data as Pessoa[] })
  }, [])
  // `versao` muda quando outro aparelho grava (tempo real).
  useEffect(() => { carregar() }, [carregar, versao])

  return <>
    <Titulo>Gastos</Titulo>
    <div className="alterna" role="group" aria-label="Parte dos gastos">
      {PARTES.map(([k, t]) => <button key={k} aria-pressed={parte === k} onClick={() => setParte(k)}>{t}</button>)}
    </div>
    {erro && <div className="faixa" role="alert">Não foi possível carregar os gastos. <button onClick={carregar}>Tentar de novo</button></div>}
    {!dados ? (!erro && <p>Carregando…</p>) : <>
      {parte === 'lancamentos' && <Lancamentos {...dados} carregar={carregar} avisar={avisar} />}
      {parte === 'eventos' && <Eventos {...dados} carregar={carregar} avisar={avisar} />}
      {parte === 'consolidado' && <Consolidado {...dados} />}
      {parte === 'categorias' && <Categorias {...dados} carregar={carregar} avisar={avisar} />}
    </>}
  </>
}

type Base = { gastos: Gasto[]; eventos: Evento[]; categorias: CategoriaGasto[]; pessoas: Pessoa[] }
type Acao = Base & { carregar: () => Promise<void>; avisar: (m: string) => void }

const nomeCategoria = (cs: CategoriaGasto[], id: string) => cs.find(c => c.id === id)?.nome || 'Categoria'
const nomeComprador = (g: Gasto, ps: Pessoa[]) => g.comprador_nome || ps.find(p => p.id === g.comprador_id)?.nome || 'Pessoa da equipe'

function Lancamentos({ gastos, eventos, categorias, pessoas, carregar, avisar }: Acao) {
  const [mes, setMes] = useState(mesAtual()), [cat, setCat] = useState(''), [ev, setEv] = useState(''), [quem, setQuem] = useState('')
  const [form, setForm] = useState<Gasto | 'novo' | null>(null), [apagar, setApagar] = useState<Gasto | null>(null)
  const compradores = new Map<string, string>()
  gastos.forEach(g => compradores.set(chaveComprador(g), nomeComprador(g, pessoas)))
  // `data` é um dia sem hora: o mês sai do próprio texto, sem depender do fuso.
  const lista = gastos.filter(g => (!mes || g.data.startsWith(mes)) && (!cat || g.categoria_id === cat) && (!ev || g.evento_id === ev) && (!quem || chaveComprador(g) === quem)).sort(maisRecentes)
  return <>
    <div className="filtros">
      <Campo label="Mês"><input type="month" value={mes} onChange={e => setMes(e.target.value)} /></Campo>
      <Campo label="Categoria"><select value={cat} onChange={e => setCat(e.target.value)}><option value="">Todas</option>
        {categorias.map(c => <option key={c.id} value={c.id}>{c.nome}{!c.ativa && ' (desativada)'}</option>)}</select></Campo>
      <Campo label="Evento"><select value={ev} onChange={e => setEv(e.target.value)}><option value="">Todos</option>
        {eventos.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}</select></Campo>
      <Campo label="Quem comprou"><select value={quem} onChange={e => setQuem(e.target.value)}><option value="">Todos</option>
        {[...compradores].sort((a, b) => porTexto(a[1], b[1])).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Campo>
      <button className="forte" onClick={() => setForm('novo')}>Novo gasto</button>
    </div>
    {!lista.length ? <Vazio>{gastos.length ? 'Nenhum gasto com esses filtros.' : 'Nenhum gasto lançado ainda.'}</Vazio> : <>
      <p className="dica">{lista.length} {lista.length === 1 ? 'gasto' : 'gastos'}, total {brl(soma(lista))}</p>
      <ul className="linhas">{lista.map(g => <li key={g.id}>
        <div className="quem"><strong>{g.descricao}</strong>
          <small>{[diaCurto(g.data), nomeCategoria(categorias, g.categoria_id), g.evento_id && eventos.find(e => e.id === g.evento_id)?.nome, `comprou ${nomeComprador(g, pessoas)}`].filter(Boolean).join(', ')}{g.obs && `. ${g.obs}`}</small></div>
        <div className="dado"><strong>{brl(g.valor)}</strong></div>
        <div className="acoes"><button onClick={() => setForm(g)} aria-label={`Editar ${g.descricao}`}>Editar</button>
          <button className="leve perigo-t" onClick={() => setApagar(g)} aria-label={`Apagar ${g.descricao}`}>Apagar</button></div></li>)}</ul></>}
    {form && <GastoForm gasto={form === 'novo' ? undefined : form} eventos={eventos} categorias={categorias} pessoas={pessoas} fechar={() => setForm(null)} carregar={carregar} avisar={avisar} />}
    {apagar && <Janela titulo="Apagar gasto" botao="Apagar gasto" perigo fechar={() => setApagar(null)} salvar={async () => {
      await tratar(() => sb.from('gastos').delete().eq('id', apagar.id), {})
      avisar('Gasto apagado'); setApagar(null); await carregar() }}>
      <p>Apagar "{apagar.descricao}", de {brl(apagar.valor)}? O total do evento e o do mês deixam de contar esse gasto.</p></Janela>}
  </>
}

/** Cadastro e edição de um gasto. `eventoInicial` vem da ficha do evento. */
function GastoForm({ gasto, eventoInicial = '', eventos, categorias, pessoas, fechar, carregar, avisar }: {
  gasto?: Gasto; eventoInicial?: string; eventos: Evento[]; categorias: CategoriaGasto[]; pessoas: Pessoa[]
  fechar: () => void; carregar: () => Promise<void>; avisar: (m: string) => void
}) {
  const { perfil } = useApp()
  // Pessoa inativa só aparece se for a do gasto que está sendo editado.
  const equipe = pessoas.filter(p => p.ativo || p.id === gasto?.comprador_id)
  if (!equipe.some(p => p.id === perfil.id) && perfil.ativo) equipe.push({ id: perfil.id, nome: perfil.nome, ativo: true })
  equipe.sort((a, b) => porTexto(a.nome, b.nome))
  const [f, setF] = useState({
    descricao: gasto?.descricao || '', valor: gasto ? paraCampo(gasto.valor) : '', data: gasto?.data || hoje(),
    categoria: gasto?.categoria_id || '', evento: gasto?.evento_id || eventoInicial,
    quem: gasto ? (gasto.comprador_id || OUTRA) : '', nome: gasto?.comprador_nome || '', obs: gasto?.obs || '',
  })
  const set = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) })
  // Categoria desativada só aparece se já for a do gasto.
  const cats = categorias.filter(c => c.ativa || c.id === gasto?.categoria_id)
  async function salvar() {
    const descricao = f.descricao.trim().replace(/\s+/g, ' '), v = valor(f.valor), nome = f.nome.trim().replace(/\s+/g, ' '), obs = f.obs.trim()
    if (!descricao) parar('Informe a descrição do gasto.')
    if (!(v > 0)) parar('Informe um valor maior que zero.')
    if (!f.data) parar('Informe a data do gasto.')
    if (!f.categoria) parar('Escolha a categoria.')
    if (!f.quem) parar('Informe quem comprou.')
    if (f.quem === OUTRA && !nome) parar('Escreva o nome de quem comprou.')
    const linha = {
      descricao, valor: Math.round(v * 100) / 100, data: f.data, categoria_id: f.categoria, evento_id: f.evento || null,
      comprador_id: f.quem === OUTRA ? null : f.quem, comprador_nome: f.quem === OUTRA ? nome : null, obs,
    }
    await tratar(() => gasto ? sb.from('gastos').update(linha).eq('id', gasto.id) : sb.from('gastos').insert(linha),
      { '23503': 'O evento, a categoria ou a pessoa escolhida não existe mais. Feche e abra de novo.' })
    avisar(gasto ? 'Gasto salvo' : 'Gasto lançado'); fechar(); await carregar()
  }
  return <Janela titulo={gasto ? 'Editar gasto' : 'Novo gasto'} fechar={fechar} salvar={salvar} botao={gasto ? 'Salvar' : 'Lançar gasto'}>
    <div className="campos">
      <Campo label="Descrição" largo><input {...set('descricao')} maxLength={120} placeholder="Ex.: gelo 10kg" autoFocus /></Campo>
      <Campo label="Valor total"><input {...set('valor')} inputMode="decimal" placeholder="0,00" /></Campo>
      <Campo label="Data"><input {...set('data')} type="date" /></Campo>
      <Campo label="Categoria"><select {...set('categoria')}><option value="">Escolha</option>
        {cats.map(c => <option key={c.id} value={c.id}>{c.nome}{!c.ativa && ' (desativada)'}</option>)}</select></Campo>
      <Campo label="Evento (opcional)"><select {...set('evento')}><option value="">Sem evento</option>
        {eventos.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}</select></Campo>
      <Campo label="Quem comprou" largo={f.quem !== OUTRA}><select {...set('quem')}><option value="">Escolha</option>
        {equipe.map(p => <option key={p.id} value={p.id}>{p.nome}{!p.ativo && ' (inativa)'}</option>)}
        <option value={OUTRA}>Outra pessoa</option></select></Campo>
      {f.quem === OUTRA && <Campo label="Nome de quem comprou"><input {...set('nome')} maxLength={80} /></Campo>}
      <Campo label="Observação (opcional)" largo><textarea {...set('obs')} rows={3} maxLength={400} placeholder="Ex.: nota fiscal 123, pago no Pix, dividido com a Ana" /></Campo>
    </div></Janela>
}

function Eventos({ gastos, eventos, categorias, pessoas, carregar, avisar }: Acao) {
  const [form, setForm] = useState<Evento | 'novo' | null>(null), [ficha, setFicha] = useState<string | null>(null)
  const [apagar, setApagar] = useState<Evento | null>(null), [gasto, setGasto] = useState<{ g?: Gasto; evento: string } | null>(null)
  const aberto = ficha ? eventos.find(e => e.id === ficha) : undefined
  const doEvento = (id: string) => gastos.filter(g => g.evento_id === id).sort(maisRecentes)
  return <>
    <div className="filtros"><span className="vao" /><button className="forte" onClick={() => setForm('novo')}>Novo evento</button></div>
    {!eventos.length ? <Vazio>Nenhum evento cadastrado.</Vazio> : <ul className="linhas">{eventos.map(e => <li key={e.id}>
      <div className="quem"><strong>{e.nome}</strong><small>{diaCurto(e.data)}, {e.box}</small></div>
      <div className="dado"><strong>{brl(soma(doEvento(e.id)))}</strong><small>{doEvento(e.id).length} {doEvento(e.id).length === 1 ? 'gasto' : 'gastos'}</small></div>
      <div className="acoes"><button onClick={() => setFicha(e.id)} aria-label={`Ver gastos de ${e.nome}`}>Ver gastos</button></div></li>)}</ul>}
    {aberto && !gasto && !apagar && !form && <Janela titulo={aberto.nome} fechar={() => setFicha(null)} extra={<>
      <button type="button" onClick={() => setForm(aberto)}>Editar</button>
      <button type="button" className="leve perigo-t" onClick={() => setApagar(aberto)}>Apagar</button></>}>
      <p>{diaCurto(aberto.data)}, {aberto.box}</p>
      <p className="total"><span>Total gasto</span><strong>{brl(soma(doEvento(aberto.id)))}</strong></p>
      <button type="button" onClick={() => setGasto({ evento: aberto.id })}>Novo gasto neste evento</button>
      {!doEvento(aberto.id).length ? <p className="dica">Nenhum gasto ligado a este evento.</p>
        : <ul className="linhas">{doEvento(aberto.id).map(g => <li key={g.id}>
          <div className="quem"><strong>{g.descricao}</strong><small>{[diaCurto(g.data), nomeCategoria(categorias, g.categoria_id), `comprou ${nomeComprador(g, pessoas)}`].join(', ')}{g.obs && `. ${g.obs}`}</small></div>
          <div className="dado"><strong>{brl(g.valor)}</strong></div>
          <div className="acoes"><button type="button" onClick={() => setGasto({ g, evento: aberto.id })} aria-label={`Editar ${g.descricao}`}>Editar</button></div></li>)}</ul>}
    </Janela>}
    {form && <EventoForm evento={form === 'novo' ? undefined : form} fechar={() => setForm(null)} carregar={carregar} avisar={avisar} />}
    {gasto && <GastoForm gasto={gasto.g} eventoInicial={gasto.evento} eventos={eventos} categorias={categorias} pessoas={pessoas} fechar={() => setGasto(null)} carregar={carregar} avisar={avisar} />}
    {apagar && <Janela titulo="Apagar evento" botao="Apagar evento" perigo fechar={() => setApagar(null)} salvar={async () => {
      if (doEvento(apagar.id).length) parar('Este evento tem gastos ligados e não pode ser apagado. Apague os gastos ou ligue-os a outro evento antes.')
      await tratar(() => sb.from('eventos').delete().eq('id', apagar.id),
        { '23503': 'Este evento tem gastos ligados e não pode ser apagado. Apague os gastos ou ligue-os a outro evento antes.' })
      avisar('Evento apagado'); setApagar(null); setFicha(null); await carregar() }}>
      <p>Apagar o evento "{apagar.nome}"? Um evento com gastos ligados não pode ser apagado.</p></Janela>}
  </>
}

function EventoForm({ evento, fechar, carregar, avisar }: { evento?: Evento; fechar: () => void; carregar: () => Promise<void>; avisar: (m: string) => void }) {
  const [f, setF] = useState({ nome: evento?.nome || '', data: evento?.data || hoje(), box: evento?.box || '' })
  const set = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) })
  async function salvar() {
    const linha = { nome: f.nome.trim().replace(/\s+/g, ' '), data: f.data, box: f.box.trim().replace(/\s+/g, ' ') }
    if (!linha.nome) parar('Informe o nome do evento.')
    if (!linha.data) parar('Informe a data do evento.')
    if (!linha.box) parar('Informe o box.')
    await tratar(() => evento ? sb.from('eventos').update(linha).eq('id', evento.id) : sb.from('eventos').insert(linha), {})
    avisar(evento ? 'Evento salvo' : 'Evento cadastrado'); fechar(); await carregar()
  }
  return <Janela titulo={evento ? 'Editar evento' : 'Novo evento'} fechar={fechar} salvar={salvar} botao={evento ? 'Salvar' : 'Cadastrar'}>
    <div className="campos">
      <Campo label="Nome" largo><input {...set('nome')} maxLength={80} autoFocus /></Campo>
      <Campo label="Data"><input {...set('data')} type="date" /></Campo>
      <Campo label="Box"><input {...set('box')} maxLength={80} placeholder="Nome do box" /></Campo>
    </div></Janela>
}

function Consolidado({ gastos, categorias }: Base) {
  const [mes, setMes] = useState(mesAtual())
  const doMes = gastos.filter(g => g.data.startsWith(mes))
  const linhas = categorias.map(c => ({ c, gs: doMes.filter(g => g.categoria_id === c.id) })).filter(l => l.gs.length)
    .sort((a, b) => soma(b.gs) - soma(a.gs) || porTexto(a.c.nome, b.c.nome))
  return <>
    <div className="filtros"><Campo label="Mês"><input type="month" value={mes} onChange={e => setMes(e.target.value)} /></Campo></div>
    {!mes ? <Vazio>Escolha o mês.</Vazio> : <>
      <dl className="contas"><div className="destaque"><dt>Total gasto no mês</dt><dd>{brl(soma(doMes))}</dd></div><div><dt>Lançamentos</dt><dd>{doMes.length}</dd></div></dl>
      {!linhas.length ? <Vazio>Nenhum gasto neste mês.</Vazio> : <ul className="linhas">{linhas.map(({ c, gs }) => <li key={c.id}>
        <div className="quem"><strong>{c.nome}</strong><small>{gs.length} {gs.length === 1 ? 'gasto' : 'gastos'}</small></div>
        <div className="dado"><strong>{brl(soma(gs))}</strong></div></li>)}</ul>}</>}
  </>
}

function Categorias({ categorias, carregar, avisar }: Acao) {
  const [form, setForm] = useState<CategoriaGasto | 'nova' | null>(null)
  return <>
    <div className="filtros"><span className="vao" /><button className="forte" onClick={() => setForm('nova')}>Nova categoria</button></div>
    <ul className="linhas">{categorias.map(c => <li key={c.id}>
      <div className="quem"><strong>{c.nome}</strong>{!c.ativa && <small>Desativada: some do formulário, mas continua nos lançamentos antigos</small>}</div>
      <div className="acoes"><button onClick={() => setForm(c)} aria-label={`Renomear ${c.nome}`}>Renomear</button>
        <button onClick={async () => {
          const { error } = await sb.from('categorias_gasto').update({ ativa: !c.ativa }).eq('id', c.id)
          if (error) avisar(msgErro(error)); else { avisar(c.ativa ? 'Categoria desativada' : 'Categoria ativada'); await carregar() }
        }} aria-label={`${c.ativa ? 'Desativar' : 'Ativar'} ${c.nome}`}>{c.ativa ? 'Desativar' : 'Ativar'}</button></div></li>)}</ul>
    {form && <CategoriaForm categoria={form === 'nova' ? undefined : form} categorias={categorias} fechar={() => setForm(null)} carregar={carregar} avisar={avisar} />}
  </>
}

function CategoriaForm({ categoria, categorias, fechar, carregar, avisar }: { categoria?: CategoriaGasto; categorias: CategoriaGasto[]; fechar: () => void; carregar: () => Promise<void>; avisar: (m: string) => void }) {
  const [nome, setNome] = useState(categoria?.nome || '')
  async function salvar() {
    const n = nome.trim().replace(/\s+/g, ' ')
    if (!n) parar('Informe o nome da categoria.')
    const repetido = 'Já existe uma categoria com esse nome. Escolha outro nome.'
    if (categorias.some(c => c.id !== categoria?.id && c.nome.toLowerCase() === n.toLowerCase())) parar(repetido)
    await tratar(() => categoria ? sb.from('categorias_gasto').update({ nome: n }).eq('id', categoria.id) : sb.from('categorias_gasto').insert({ nome: n }), { '23505': repetido })
    avisar(categoria ? 'Categoria renomeada' : 'Categoria criada'); fechar(); await carregar()
  }
  return <Janela titulo={categoria ? 'Renomear categoria' : 'Nova categoria'} fechar={fechar} salvar={salvar} botao={categoria ? 'Salvar' : 'Criar'}>
    <div className="campos"><Campo label="Nome" largo><input value={nome} onChange={e => setNome(e.target.value)} maxLength={40} autoFocus /></Campo></div></Janela>
}
