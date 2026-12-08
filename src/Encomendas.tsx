import { useEffect, useRef, useState } from 'react'
import { brl, dataCurta, diasAtras, hoje, inteiro, msgErro, paraCampo, rotulo, rpc, situacao, valor, type Encomenda, type Produto, type Relatorio } from './lib'
import { EscolheCliente } from './Clientes'
import { Campo, EscolhePeca, EscolheTamanho, Foto, Janela, parar, Titulo, useApp, Vazio } from './ui'

const ST = { apedir: 'A pedir', pedido: 'Pedido feito', recebido: 'Recebida' }
const dadosDe = (e: Encomenda, status: string) => ({ produto_id: e.produto_id || '', marca: e.marca, nome: e.nome, cor: e.cor, tamanho: e.tamanho, qtd: e.qtd, cliente: e.cliente, cliente_id: e.cliente_id, obs: e.obs, status })

export function Encomendas() {
  const { encomendas, produtos, dono, recarregar, avisar, loja } = useApp()
  const [f, setF] = useState('abertas'), [form, setForm] = useState<Encomenda | 'nova' | null>(null), [receber, setReceber] = useState<Encomenda | null>(null)
  const [custo, setCusto] = useState(''), [texto, setTexto] = useState(''), [ocupado, setOcupado] = useState(false)
  const lista = encomendas.filter(e => f === '' || (f === 'abertas' ? e.status !== 'recebido' : e.status === f)).sort((a, b) => b.criada_em.localeCompare(a.criada_em))
  const grupos = new Map<string, Encomenda[]>()
  lista.forEach(e => grupos.set(e.marca, [...(grupos.get(e.marca) || []), e]))
  async function pedir(es: Encomenda[]) {
    setOcupado(true)
    try { for (const e of es) await rpc('salvar_encomenda', { p_id: e.id, p_dados: dadosDe(e, 'pedido') }); avisar('Marcado como pedido') } catch (x) { avisar(msgErro(x)) }
    await recarregar(); setOcupado(false)
  }
  async function copiar(marca: string, es: Encomenda[]) {
    const t = `Pedido ${loja.nome}${marca ? ` (${marca})` : ''}\n${dataCurta(new Date().toISOString())}\n\n` + es.filter(e => e.status !== 'recebido').map(e => `• ${rotulo(e)}: ${e.qtd} ${e.qtd === 1 ? 'peça' : 'peças'}`).join('\n')
    try { await navigator.clipboard.writeText(t); avisar('Lista copiada') } catch { setTexto(t) }
  }
  return <>
    <Titulo acoes={<><button className="forte" onClick={() => setForm('nova')}>Nova encomenda</button></>}>Encomendas</Titulo>
    <div className="filtros"><select aria-label="Situação" value={f} onChange={e => setF(e.target.value)}><option value="abertas">Em aberto</option>{Object.entries(ST).map(([k, t]) => <option key={k} value={k}>{t}</option>)}<option value="">Todas</option></select></div>
    {!lista.length && <Vazio>Nenhuma encomenda aqui. Anote o que pedir aos fornecedores ou use a aba Reposição.</Vazio>}
    {[...grupos].sort(([a], [b]) => a.localeCompare(b, 'pt-BR')).map(([m, es]) => <section key={m}>
      <div className="titulo sub"><h2>{m || 'Sem marca'}</h2><span>{es.reduce((a, e) => a + e.qtd, 0)} peças</span><span className="vao" />
        {es.some(e => e.status === 'apedir') && <button disabled={ocupado} onClick={() => pedir(es.filter(e => e.status === 'apedir'))}>Marcar todos como pedidos</button>}
        <button onClick={() => copiar(m, es)}>Copiar lista</button></div>
      <ul className="linhas com-qtd">{es.map(e => { const p = produtos.find(x => x.id === e.produto_id)
        return <li key={e.id}><Foto foto={p?.foto || null} p /><div className="quem"><strong>{rotulo(e)}</strong><small>{!e.produto_id && 'Peça ainda não cadastrada. '}{e.cliente && `Para ${e.cliente}. `}{e.obs}</small></div>
          <div className="dado"><strong>{e.qtd}</strong><small>{ST[e.status]} em {dataCurta(e.recebida_em || (e.status === 'pedido' && e.pedida_em) || e.criada_em)}</small></div>
          <div className="acoes">{e.status === 'apedir' && <button disabled={ocupado} onClick={() => pedir([e])}>Marcar pedido</button>}
            {e.status === 'pedido' && dono && <button className="forte" disabled={!p} title={p ? undefined : 'Cadastre a peça e vincule em Editar'} onClick={() => { setCusto(paraCampo(p?.custo)); setReceber(e) }}>Receber</button>}
            {e.status !== 'recebido' && <button onClick={() => setForm(e)}>Editar</button>}</div></li> })}</ul></section>)}
    {form && <EncForm enc={form === 'nova' ? undefined : form} fechar={() => setForm(null)} />}
    {receber && <Janela titulo="Receber encomenda" botao="Dar entrada" fechar={() => setReceber(null)} salvar={async () => {
      const c = valor(custo); if (Number.isNaN(c)) parar('Confira o custo. Exemplo: 45,00')
      await rpc('receber_encomenda', { p_id: receber.id, p_custo: c }); avisar('Encomenda recebida'); setReceber(null); recarregar() }}>
      <p>{receber.qtd} unidades de {rotulo(receber)} entram no estoque.</p><Campo label="Custo de cada (R$)"><input inputMode="decimal" value={custo} onChange={e => setCusto(e.target.value)} /></Campo></Janela>}
    {texto && <Janela titulo="Copie a lista" fechar={() => setTexto('')}><textarea readOnly rows={10} value={texto} onFocus={e => e.target.select()} /></Janela>}
  </>
}

function EncForm({ enc, fechar }: { enc?: Encomenda; fechar: () => void }) {
  const { produtos, clientes, recarregar, avisar } = useApp()
  const id = useRef(enc?.id || crypto.randomUUID())
  const [f, setF] = useState({ produto_id: enc?.produto_id || '', marca: enc?.marca || '', nome: enc?.nome || '', cor: enc?.cor || '', tamanho: enc?.tamanho || '', qtd: String(enc?.qtd || 1), cliente: enc?.cliente || '', cliente_id: enc?.cliente_id || '', obs: enc?.obs || '', status: enc?.status || 'apedir' })
  const [cli, setCli] = useState(() => clientes.find(c => c.id === enc?.cliente_id) || null)
  const [apagar, setApagar] = useState(false)
  const campo = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) })
  const preso = !!f.produto_id
  async function salvar() {
    const qtd = inteiro(f.qtd)
    if (!f.produto_id && !f.nome.trim()) parar('Escolha uma peça ou escreva o modelo.')
    if (!(qtd > 0)) parar('Informe a quantidade em número inteiro.')
    await rpc('salvar_encomenda', { p_id: id.current, p_dados: { ...f, qtd } }); avisar('Encomenda salva'); fechar(); recarregar()
  }
  if (apagar) return <Janela key="x" titulo="Excluir encomenda" botao="Excluir encomenda" perigo fechar={() => setApagar(false)} salvar={async () => { await rpc('excluir_encomenda', { p_id: id.current }); avisar('Encomenda excluída'); fechar(); recarregar() }}><p>A encomenda será apagada de vez. O estoque não muda.</p></Janela>
  return <Janela titulo={enc ? 'Editar encomenda' : 'Nova encomenda'} fechar={fechar} salvar={salvar} botao="Salvar encomenda" extra={enc && <button type="button" className="leve perigo-t" onClick={() => setApagar(true)}>Excluir</button>}>
    <div className="campos">
      <Campo label="Peça cadastrada" largo><EscolhePeca vazio="Peça nova, ainda não cadastrada" valor={f.produto_id} mudar={pid => { const p = produtos.find(x => x.id === pid); setF({ ...f, produto_id: pid, ...(p && { marca: p.marca, nome: p.nome, cor: p.cor, tamanho: p.tamanho }) }) }} /></Campo>
      <Campo label="Modelo"><input {...campo('nome')} disabled={preso} maxLength={120} /></Campo><Campo label="Marca"><input {...campo('marca')} disabled={preso} maxLength={60} /></Campo>
      <Campo label="Cor"><input {...campo('cor')} disabled={preso} maxLength={40} /></Campo>
      <Campo label="Tamanho"><EscolheTamanho valor={f.tamanho} mudar={t => setF({ ...f, tamanho: t })} disabled={preso} /></Campo>
      <Campo label="Quantidade"><input {...campo('qtd')} inputMode="numeric" /></Campo>
      <Campo label="Situação"><select {...campo('status')}><option value="apedir">A pedir</option><option value="pedido">Pedido feito</option></select></Campo>
      <Campo label="Observação" largo><input {...campo('obs')} maxLength={140} /></Campo>
      {/* Encomenda de antes do cadastro guarda só o nome: ele continua até alguém escolher um cliente. */}
      <EscolheCliente label="Cliente (opcional)" valor={cli} mudar={c => { setCli(c); setF(x => ({ ...x, cliente_id: c?.id || '', cliente: c?.nome || '' })) }}
        vazio={!f.cliente_id && f.cliente ? `Registrada para “${f.cliente}”, sem cadastro.` : undefined} />
    </div></Janela>
}

export function Reposicao() {
  const { produtos, encomendas, versao, dono, vende, recarregar, avisar } = useApp()
  const [vendido, setVendido] = useState<Record<string, number> | null>(null), [erro, setErro] = useState(false), [ocupado, setOcupado] = useState(false), [vez, setVez] = useState(0)
  useEffect(() => { let vivo = true
    rpc<Relatorio>('relatorio', { p_de: diasAtras(29), p_ate: hoje() }).then(r => { if (vivo) { setVendido(r.por_produto); setErro(false) } }, () => vivo && setErro(true))
    return () => { vivo = false } }, [versao, vez])
  const aberto = (id: string) => encomendas.filter(e => e.produto_id === id && e.status !== 'recebido').reduce((a, e) => a + e.qtd, 0)
  const lista = produtos.filter(p => p.minimo > 0 && situacao(p) !== 'ok').map(p => {
    const ja = aberto(p.id)
    return { p, ja, comprar: Math.max(0, Math.max(p.minimo * 2, vendido?.[p.id] || 0) - p.qtd - p.em_condicional - ja) }
  })
  const falta = lista.filter(l => l.comprar > 0)
  async function encomendar(xs: { p: Produto; comprar: number }[]) {
    setOcupado(true)
    try { for (const { p, comprar } of xs) await rpc('salvar_encomenda', { p_id: crypto.randomUUID(), p_dados: { produto_id: p.id, qtd: comprar, obs: 'Reposição de estoque', status: 'apedir' } }); avisar('Adicionado às encomendas') } catch (x) { avisar(msgErro(x)) }
    await recarregar(); setOcupado(false)
  }
  return <>
    <Titulo acoes={<>{vende && falta.length > 0 && <button className="forte" disabled={ocupado || !vendido} onClick={() => encomendar(falta)}>Encomendar todas</button>}</>}>Reposição</Titulo>
    <p className="dica">Peças no mínimo ou abaixo dele. A sugestão cobre o dobro do mínimo ou o que saiu em 30 dias, o que for maior.{dono && falta.length > 0 && ` Custo estimado: ${brl(falta.reduce((a, l) => a + l.comprar * (l.p.custo || 0), 0))}.`}</p>
    {erro && <div className="faixa" role="alert">Não foi possível calcular as vendas recentes. <button onClick={() => { setErro(false); setVez(v => v + 1) }}>Tentar de novo</button></div>}
    {!lista.length ? <Vazio>Nenhuma peça precisa de reposição.</Vazio> : <ul className="linhas com-qtd">{lista.map(({ p, ja, comprar }) => <li key={p.id}><Foto foto={p.foto} p /><div className="quem"><strong>{rotulo(p)}</strong><small>{p.marca && p.marca + ', '}tem {p.qtd}, mínimo {p.minimo}{p.em_condicional > 0 && `, ${p.em_condicional} em condicional`}{ja > 0 && `, ${ja} já encomendadas`}</small></div>
      <div className="dado"><strong>{comprar || '–'}</strong><small>comprar</small></div><div className="acoes">{vende && comprar > 0 && <button disabled={ocupado || !vendido} onClick={() => encomendar([{ p, comprar }])}>Encomendar</button>}</div></li>)}</ul>}
  </>
}
