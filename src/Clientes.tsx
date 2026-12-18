import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { brl, casaCliente, cpfFormatado, dataCurta, diaCurto, PAGAMENTOS, porNomeCliente, rotulo, rpc, sb, SITUACOES, type Cliente, type ContaCliente, type Situacao } from './lib'
import { Campo, Janela, parar, Titulo, useApp, Vazio } from './ui'

const ST_ENC = { apedir: 'A pedir', pedido: 'Pedido feito', recebido: 'Recebida' }
type VendaCliente = { id: string; data: string; total: number; pagamento: string | null; estornada_em: string | null; bolsa_id: string | null; situacao?: Situacao }

export function Clientes() {
  const { clientes } = useApp()
  const [q, setQ] = useState(''), [form, setForm] = useState<Cliente | 'novo' | null>(null), [ficha, setFicha] = useState<string | null>(null)
  const ativos = clientes.filter(c => !c.excluido)
  const lista = ativos.filter(c => casaCliente(c, q)).sort(porNomeCliente)
  const aberto = ficha ? clientes.find(c => c.id === ficha && !c.excluido) : undefined
  return <>
    <Titulo acoes={<button className="forte" onClick={() => setForm('novo')}>Novo cliente</button>}>Clientes</Titulo>
    <ContasPendentes />
    <div className="filtros"><input type="search" aria-label="Buscar cliente" value={q} onChange={e => setQ(e.target.value)} placeholder="Busque por nome ou telefone" /></div>
    {!ativos.length ? <Vazio>Nenhum cliente cadastrado. Cadastre aqui ou direto na venda, na encomenda ou na bolsa.</Vazio>
      : !lista.length ? <Vazio>Nenhum cliente encontrado.</Vazio>
      : <ul className="linhas">{lista.map(c => <li key={c.id}>
        <div className="quem"><strong>{c.nome}</strong><small>{[c.telefone || 'Sem telefone', c.email].filter(Boolean).join(', ')}</small></div>
        <div className="acoes"><button onClick={() => setFicha(c.id)} aria-label={`Ver ficha de ${c.nome}`}>Ver ficha</button></div></li>)}</ul>}
    {aberto && <Ficha cliente={aberto} fechar={() => setFicha(null)} editar={() => setForm(aberto)} />}
    {form && <ClienteForm cliente={form === 'novo' ? undefined : form} fechar={() => setForm(null)} salvo={c => { if (form === 'novo') setFicha(c.id) }} />}
  </>
}

const digitos = (t: string | null) => (t || '').replace(/\D/g, '')

/** Contas da vitrine cujo telefone ou CPF já existiam: a equipe liga ao cliente certo ou cria um novo. */
function ContasPendentes() {
  const { contasPendentes, clientes, avisar, recarregar } = useApp()
  const [ligar, setLigar] = useState<ContaCliente | null>(null), [criar, setCriar] = useState<ContaCliente | null>(null), [alvo, setAlvo] = useState<Cliente | null>(null)
  if (!contasPendentes.length) return null
  const parecidos = (a: ContaCliente) => clientes.filter(c => !c.excluido && ((c.cpf && c.cpf === a.cpf) || (digitos(c.telefone) && (digitos(c.telefone).endsWith(digitos(a.telefone)) || digitos(a.telefone).endsWith(digitos(c.telefone))))))
  const ligarA = async (a: ContaCliente, c: Cliente) => { await rpc('vincular_conta', { p_conta: a.id, p_cliente: c.id }); avisar(`Conta ligada a ${c.nome}`); recarregar() }
  return <section aria-labelledby="contas-pendentes" className="atencao">
    <h2 id="contas-pendentes">Contas da vitrine para ligar</h2>
    <p className="dica">Estas pessoas criaram conta na vitrine com telefone ou CPF que já estavam no cadastro. Confira se é a mesma pessoa antes de ligar: ela passa a ver as compras desse cliente.</p>
    <ul className="linhas">{contasPendentes.map(a => <li key={a.id}>
      <div className="quem"><strong>{a.nome}</strong>
        <small>{[a.telefone, a.cpf && `CPF ${cpfFormatado(a.cpf)}`, a.email].filter(Boolean).join(' · ')}</small>
        {parecidos(a).map(c => <small key={c.id}>Mesmo telefone ou CPF de {c.nome}</small>)}</div>
      <div className="acoes">
        {parecidos(a).slice(0, 1).map(c => <button key={c.id} className="forte" onClick={() => ligarA(a, c)} aria-label={`Ligar a conta de ${a.nome} ao cliente ${c.nome}`}>Ligar a {c.nome}</button>)}
        <button onClick={() => { setAlvo(null); setLigar(a) }} aria-label={`Escolher o cliente da conta de ${a.nome}`}>Escolher cliente</button>
        <button onClick={() => setCriar(a)} aria-label={`Criar cliente novo para a conta de ${a.nome}`}>Criar cliente novo</button></div></li>)}</ul>
    {ligar && <Janela titulo={`Ligar a conta de ${ligar.nome}`} botao="Ligar" fechar={() => setLigar(null)} salvar={async () => {
      if (!alvo) parar('Escolha o cliente.')
      await ligarA(ligar, alvo!); setLigar(null) }}>
      <EscolheCliente valor={alvo} mudar={setAlvo} label="Cliente do cadastro" /></Janela>}
    {criar && <NovoDaConta conta={criar} fechar={() => setCriar(null)} />}
  </section>
}

function NovoDaConta({ conta, fechar }: { conta: ContaCliente; fechar: () => void }) {
  const { avisar, recarregar } = useApp()
  const [f, setF] = useState({ nome: conta.nome, telefone: conta.telefone, cpf: conta.cpf ? cpfFormatado(conta.cpf) : '' })
  const campo = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) })
  return <Janela titulo="Criar cliente novo" botao="Criar e ligar" fechar={fechar} salvar={async () => {
    await rpc('criar_cliente_da_conta', { p_conta: conta.id, p_dados: f }); avisar('Cliente criado e conta ligada'); fechar(); recarregar() }}>
    <p className="dica">Se o telefone ou o CPF já são de outro cliente, apague aqui o que repete. O e-mail da conta vai para o cadastro.</p>
    <div className="campos">
      <Campo label="Nome" largo><input {...campo('nome')} maxLength={80} /></Campo>
      <Campo label="Telefone"><input {...campo('telefone')} type="tel" maxLength={30} /></Campo>
      <Campo label="CPF (opcional)"><input {...campo('cpf')} inputMode="numeric" maxLength={14} /></Campo>
    </div></Janela>
}

function Ficha({ cliente: c, fechar, editar }: { cliente: Cliente; fechar: () => void; editar: () => void }) {
  const { encomendas, bolsas, produtos, versao, dono, avisar, recarregar } = useApp()
  const [vendas, setVendas] = useState<VendaCliente[] | null>(null), [erro, setErro] = useState(false), [apagar, setApagar] = useState(false)
  useEffect(() => {
    let vivo = true
    sb.from('vendas').select('id,data,total,pagamento,estornada_em,bolsa_id').eq('cliente_id', c.id).order('data', { ascending: false })
      .then(async ({ data, error }) => {
        const s = data?.length ? await sb.rpc('situacao_vendas', { p_ids: data.map(v => v.id) }) : null
        if (!vivo) return
        setErro(!!error || !!s?.error); if (error || s?.error) return
        const sit = new Map((s?.data as { id: string; situacao: Situacao }[] | undefined)?.map(x => [x.id, x.situacao]))
        setVendas((data as VendaCliente[]).map(v => ({ ...v, situacao: sit.get(v.id) })))
      })
    return () => { vivo = false }
  }, [c.id, versao])
  const encs = encomendas.filter(e => e.cliente_id === c.id).sort((a, b) => b.criada_em.localeCompare(a.criada_em))
  const bs = bolsas.filter(b => b.cliente_id === c.id).sort((a, b) => b.saida.localeCompare(a.saida))
  const valendo = (vendas || []).filter(v => !v.estornada_em)
  const nome = (id: string) => { const p = produtos.find(x => x.id === id); return p ? rotulo(p) : 'Peça excluída' }
  if (apagar) return <Janela titulo="Excluir cliente" botao="Excluir cliente" perigo fechar={() => setApagar(false)} salvar={async () => {
    await rpc('excluir_cliente', { p_id: c.id }); avisar('Cliente excluído'); fechar(); recarregar() }}>
    <p>{c.nome} sai da lista de clientes e das buscas. As vendas, encomendas e bolsas continuam guardadas com o nome.</p></Janela>
  return <Janela titulo={c.nome} fechar={fechar} extra={<>
    <button type="button" onClick={() => { fechar(); editar() }}>Editar</button>
    {dono && <button type="button" className="leve perigo-t" onClick={() => setApagar(true)}>Excluir</button>}</>}>
    <p>{[c.telefone || 'Sem telefone', c.cpf && `CPF ${cpfFormatado(c.cpf)}`, c.email].filter(Boolean).join(' · ')}</p>
    <p className="total"><span>Total comprado</span><strong>{vendas ? brl(valendo.reduce((a, v) => a + Number(v.total), 0)) : '…'}</strong></p>
    <h3>Compras</h3>
    {erro ? <p className="erro">Não foi possível carregar as compras.</p> : !vendas ? <p>Carregando…</p> : !vendas.length ? <p className="dica">Nenhuma compra.</p>
      : <ul className="linhas">{vendas.map(v => <li key={v.id} className={v.estornada_em ? 'riscado' : undefined}>
        <div className="quem"><strong>{dataCurta(v.data)}</strong><small>{[v.situacao && SITUACOES[v.situacao], v.pagamento && PAGAMENTOS[v.pagamento], v.bolsa_id && 'da bolsa de condicional'].filter(Boolean).join(', ')}</small></div>
        <div className="dado"><strong>{brl(v.total)}</strong></div></li>)}</ul>}
    <h3>Encomendas</h3>
    {!encs.length ? <p className="dica">Nenhuma encomenda.</p> : <ul className="linhas">{encs.map(e => <li key={e.id}>
      <div className="quem"><strong>{rotulo(e)}</strong><small>{e.qtd} {e.qtd === 1 ? 'peça' : 'peças'}, {ST_ENC[e.status].toLowerCase()}, criada em {dataCurta(e.criada_em)}</small></div></li>)}</ul>}
    <h3>Bolsas de condicional</h3>
    {!bs.length ? <p className="dica">Nenhuma bolsa.</p> : <ul className="linhas">{bs.map(b => <li key={b.id}>
      <span className="selo">{b.fechada_em ? 'Fechada' : 'Aberta'}</span>
      <div className="quem"><strong>Saiu em {dataCurta(b.saida)}, prazo {diaCurto(b.prazo)}</strong>
        <small>{b.itens.map(i => `${i.qtd} × ${nome(i.produto_id)}${i.vendida ? ` (${i.vendida} vendida${i.vendida > 1 ? 's' : ''})` : ''}`).join('; ')}</small></div></li>)}</ul>}
  </Janela>
}

/** Cadastro e edição. `salvo` recebe o cliente gravado. */
export function ClienteForm({ cliente, inicial = '', fechar, salvo }: { cliente?: Cliente; inicial?: string; fechar: () => void; salvo?: (c: Cliente) => void }) {
  const { recarregar, avisar } = useApp()
  const id = useRef(cliente?.id || crypto.randomUUID())
  // O que foi digitado na busca já vem no campo certo.
  const soNumero = /^[\d\s().+-]+$/.test(inicial.trim())
  const [f, setF] = useState({ nome: cliente?.nome || (soNumero ? '' : inicial.trim()), telefone: cliente?.telefone || (soNumero ? inicial.trim() : ''), cpf: cliente?.cpf ? cpfFormatado(cliente.cpf) : '', email: cliente?.email || '' })
  const campo = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) })
  async function salvar() {
    if (!f.nome.trim()) parar('Informe o nome do cliente.')
    await rpc('salvar_cliente', { p_id: id.current, p_dados: f })
    avisar(cliente ? 'Cliente salvo' : 'Cliente cadastrado')
    salvo?.({ id: id.current, nome: f.nome.trim().replace(/\s+/g, ' '), telefone: f.telefone.trim() || null, cpf: f.cpf.replace(/\D/g, '') || null, email: f.email.trim() || null, excluido: false, criado_em: cliente?.criado_em || new Date().toISOString() })
    fechar(); recarregar()
  }
  return <Janela titulo={cliente ? 'Editar cliente' : 'Novo cliente'} fechar={fechar} salvar={salvar} botao={cliente ? 'Salvar' : 'Cadastrar'}>
    <div className="campos">
      <Campo label="Nome" largo><input {...campo('nome')} maxLength={80} autoFocus /></Campo>
      <Campo label="Telefone (opcional)"><input {...campo('telefone')} type="tel" maxLength={30} /></Campo>
      <Campo label="CPF (opcional)"><input {...campo('cpf')} inputMode="numeric" maxLength={14} placeholder="000.000.000-00" /></Campo>
      <Campo label="E-mail (opcional)" largo><input {...campo('email')} type="email" maxLength={120} /></Campo>
    </div></Janela>
}

/** Escolhe um cliente do cadastro, ou cadastra um novo sem sair da tela. */
export function EscolheCliente({ valor, mudar, label = 'Cliente', vazio }: { valor: Cliente | null; mudar: (c: Cliente | null) => void; label?: string; vazio?: string }) {
  const { clientes } = useApp()
  const [q, setQ] = useState(''), [novo, setNovo] = useState(false)
  // O cadastro pode ter mudado em outro aparelho.
  const atual = (valor && clientes.find(c => c.id === valor.id)) || valor
  if (atual) return <div className="campo largo"><span>{label}</span>
    <div className="escolhido"><div className="quem"><strong>{atual.nome}</strong><small>{atual.telefone || 'Sem telefone'}{atual.excluido && '. Cliente excluído'}</small></div>
      <button type="button" className="leve" onClick={() => mudar(null)} aria-label={`Trocar ${atual.nome}`}>Trocar</button></div></div>
  const achados = q.trim() ? clientes.filter(c => !c.excluido && casaCliente(c, q)).sort(porNomeCliente).slice(0, 8) : []
  return <div className="largo escolhe">
    <Campo label={label}><input type="search" value={q} placeholder="Busque por nome ou telefone" onChange={e => setQ(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} /></Campo>
    {vazio && !q.trim() && <small>{vazio}</small>}
    {q.trim() && <ul className="linhas">{achados.map(c => <li key={c.id}><div className="quem"><strong>{c.nome}</strong><small>{c.telefone || 'Sem telefone'}</small></div>
      <button type="button" onClick={() => { mudar(c); setQ('') }} aria-label={`Escolher ${c.nome}`}>Escolher</button></li>)}
      {!achados.length && <li>Nenhum cliente encontrado.</li>}</ul>}
    <button type="button" onClick={() => setNovo(true)}>Novo cliente</button>
    {/* Fora do formulário de fora: um form dentro de outro não é permitido. */}
    {novo && createPortal(<ClienteForm inicial={q} fechar={() => setNovo(false)} salvo={c => { mudar(c); setQ('') }} />, document.body)}
  </div>
}
