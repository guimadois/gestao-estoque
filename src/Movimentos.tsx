import { useEffect, useRef, useState } from 'react'
import { brl, dataHora, dataIso, hoje, inteiro, paraCampo, PAGAMENTOS, rpc, sb, valor, type Movimento } from './lib'
import { Campo, EscolhePeca, Janela, parar, Titulo, useApp, Vazio } from './ui'

const TIPOS: Record<string, string> = { entrada: 'Entrada', saida: 'Venda', devolucao: 'Devolução', ajuste: 'Ajuste', estorno: 'Estorno', condicional: 'Condicional', retorno: 'Retorno' }
const DA_BOLSA = ['condicional', 'retorno']
const POR_VEZ = 50
type Venda = { id: string; cliente: string; pagamento: string }

export function Movimentos() {
  const { versao, dono, vende, recarregar, avisar } = useApp()
  const [tipo, setTipo] = useState(''), [q, setQ] = useState(''), [ate, setAte] = useState(POR_VEZ)
  const [lista, setLista] = useState<Movimento[] | null>(null), [vendas, setVendas] = useState<Record<string, Venda>>({})
  const [mais, setMais] = useState(false), [erro, setErro] = useState(false), [vez, setVez] = useState(0)
  const [novo, setNovo] = useState(false), [estorno, setEstorno] = useState<Movimento | null>(null)
  useEffect(() => {
    let vivo = true
    const t = setTimeout(async () => {
      let b = sb.from('movimentos').select('*').order('id', { ascending: false }).range(0, ate)
      if (tipo) b = b.eq('tipo', tipo)
      const limpo = q.replace(/[,()%*\\"]/g, ' ').trim()
      if (limpo) b = b.or(`produto_nome.ilike.%${limpo}%,sku.ilike.%${limpo}%`)
      const { data, error } = await b
      if (!vivo) return
      setErro(!!error); if (error) return
      setMais(data.length > ate); setLista((data as Movimento[]).slice(0, ate))
      const ids = [...new Set(data.map(m => m.venda_id).filter(Boolean))]
      const achadas: Record<string, Venda> = {}
      for (let i = 0; vende && i < ids.length; i += 100) {
        const r = await sb.from('vendas').select('id,cliente,pagamento').in('id', ids.slice(i, i + 100))
        r.data?.forEach(v => { achadas[v.id] = v })
      }
      if (vivo) setVendas(achadas)
    }, 200)
    return () => { vivo = false; clearTimeout(t) }
  }, [tipo, q, ate, versao, vende, vez])
  return <>
    <Titulo grupo="Dia a dia" acoes={<>{vende && <button className="forte" onClick={() => setNovo(true)}>{dono ? 'Registrar movimento' : 'Registrar devolução'}</button>}</>}>Histórico</Titulo>
    <div className="filtros"><input type="search" aria-label="Buscar peça" placeholder="Buscar peça ou SKU" value={q} onChange={e => { setQ(e.target.value); setAte(POR_VEZ) }} />
      <select aria-label="Tipo" value={tipo} onChange={e => { setTipo(e.target.value); setAte(POR_VEZ) }}><option value="">Tipo: todos</option>{Object.entries(TIPOS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
    {erro ? <div className="faixa" role="alert">Não foi possível carregar o histórico. <button onClick={() => setVez(v => v + 1)}>Tentar de novo</button></div>
      : !lista ? <p>Carregando…</p> : !lista.length ? <Vazio>Nenhum movimento aqui.</Vazio>
      : <ul className="linhas">{lista.map(m => { const v = m.venda_id ? vendas[m.venda_id] : undefined
        return <li key={m.id} className={m.estornado ? 'riscado' : ''}><span className={'selo t-' + m.tipo}>{TIPOS[m.tipo]}</span>
          <div className="quem"><strong>{m.produto_nome}</strong><small>{dataHora(m.data)}, por {m.usuario_nome}{v && `, ${PAGAMENTOS[v.pagamento]}${v.cliente ? `, para ${v.cliente}` : ''}`}{m.motivo && `. ${m.motivo}`}{m.estornado && '. Estornado'}</small></div>
          <div className="dado"><strong>{m.delta > 0 ? '+' : '−'}{Math.abs(m.delta)}</strong><small>saldo {m.saldo}</small></div>
          <div className="dado">{(m.tipo === 'saida' || m.tipo === 'devolucao') && <strong>{brl(Math.abs(m.delta) * m.preco - m.desconto)}</strong>}</div>
          <div className="acoes">{dono && m.tipo !== 'estorno' && !DA_BOLSA.includes(m.tipo) && !m.estornado && <button className="leve" onClick={() => setEstorno(m)}>Estornar</button>}</div></li> })}</ul>}
    {mais && <button onClick={() => setAte(a => a + POR_VEZ)}>Ver mais</button>}
    {novo && <MovimentoForm tipo={dono ? 'entrada' : 'devolucao'} fechar={() => setNovo(false)} />}
    {estorno && <Janela titulo="Estornar" botao="Estornar" perigo fechar={() => setEstorno(null)} salvar={async () => { await rpc('estornar', { p_mov: estorno.id, p_motivo: '' }); avisar('Estornado'); setEstorno(null); recarregar() }}>
      <p>{estorno.tipo === 'saida' ? 'A venda inteira será desfeita, com todas as peças. Elas voltam ao estoque.' : `O movimento de ${estorno.produto_nome} será desfeito e o saldo será corrigido.`} O registro continua no histórico.</p>
      {estorno.tipo === 'entrada' && <p>O custo médio não volta sozinho. Se precisar, corrija o custo na peça.</p>}</Janela>}
  </>
}

export function MovimentoForm({ tipo: t0, peca = '', fechar }: { tipo: string; peca?: string; fechar: () => void }) {
  const { produtos, dono, recarregar, avisar } = useApp()
  const chave = useRef(crypto.randomUUID())
  const [tipo, setTipo] = useState(t0), [pid, setPid] = useState(peca), [qtd, setQtd] = useState('1')
  const p = produtos.find(x => x.id === pid)
  const padrao = (t: string, x = p) => paraCampo(t === 'entrada' ? x?.custo : x?.preco)
  const [val, setVal] = useState(padrao(t0)), [motivo, setMotivo] = useState(''), [data, setData] = useState(hoje())
  const n = inteiro(qtd), novo = p && !Number.isNaN(n) ? (tipo === 'ajuste' ? n : p.qtd + n) : null
  async function salvar() {
    if (!p) parar('Escolha a peça.')
    if (Number.isNaN(n) || (tipo !== 'ajuste' && n === 0)) parar('Informe a quantidade em número inteiro.')
    if (tipo !== 'ajuste' && Number.isNaN(valor(val))) parar('Confira o valor. Exemplo: 89,90')
    await rpc('registrar_movimento', { p_chave: chave.current, p_produto: pid, p_tipo: tipo, p_qtd: n, p_valor: tipo === 'ajuste' ? 0 : valor(val), p_motivo: motivo.trim(), p_data: dataIso(data) })
    avisar(`${TIPOS[tipo]} registrada`.replace('Ajuste registrada', 'Ajuste registrado')); fechar(); recarregar()
  }
  return <Janela titulo={dono ? 'Registrar movimento' : 'Registrar devolução'} fechar={fechar} salvar={salvar} botao="Registrar">
    {dono && <div className="alterna" role="group" aria-label="Tipo">{['entrada', 'devolucao', 'ajuste'].map(t => <button type="button" key={t} aria-pressed={tipo === t} onClick={() => { setTipo(t); setVal(padrao(t)) }}>{TIPOS[t]}</button>)}</div>}
    <div className="campos">
      <Campo label="Peça" largo><EscolhePeca valor={pid} mudar={id => { setPid(id); setVal(padrao(tipo, produtos.find(x => x.id === id))) }} /></Campo>
      <Campo label={tipo === 'ajuste' ? 'Quantidade contada' : 'Quantidade'}><input inputMode="numeric" value={qtd} onChange={e => setQtd(e.target.value)} /></Campo>
      {tipo !== 'ajuste' && <Campo label={tipo === 'entrada' ? 'Custo de cada (R$)' : 'Valor devolvido por peça (R$)'}><input inputMode="decimal" value={val} onChange={e => setVal(e.target.value)} /></Campo>}
      <Campo label="Data"><input type="date" max={hoje()} value={data} onChange={e => setData(e.target.value)} /></Campo>
      <Campo label="Motivo ou documento"><input maxLength={140} value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="NF 1234" /></Campo>
    </div>
    {p && <p className="dica">Saldo atual: {p.qtd}.{novo !== null && ` Depois: ${novo}.`}{tipo === 'ajuste' && p.em_condicional > 0 && ` Conte só o que está na loja: ${p.em_condicional} em condicional.`}{tipo === 'devolucao' && ' Se for troca, registre a nova peça na aba Venda.'}</p>}
  </Janela>
}
