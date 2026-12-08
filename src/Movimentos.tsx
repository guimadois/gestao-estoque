import { useEffect, useRef, useState } from 'react'
import { baixarCsv, brl, dataHora, dataIso, diasAtras, diaSP, hoje, inteiro, msgErro, paraCampo, PAGAMENTOS, rpc, sb, SITUACOES, valor, type Movimento, type Recebimento, type Situacao, type VendaPagamento } from './lib'
import { Campo, EscolhePeca, Janela, parar, Titulo, useApp, Vazio } from './ui'
import type { Aba } from './Menu'
import { JanelaPagamento, SeloSituacao } from './Pagamento'

const TIPOS: Record<string, string> = { entrada: 'Entrada', saida: 'Venda', devolucao: 'Devolução', ajuste: 'Ajuste', estorno: 'Estorno', condicional: 'Condicional', retorno: 'Retorno' }
const DA_BOLSA = ['condicional', 'retorno']
const POR_VEZ = 50
/** O sentido vem do sinal da quantidade: ajustes e estornos caem em Entradas ou Saídas conforme o caso. */
const VISTAS = {
  entradas: { titulo: 'Entradas', sentido: 'entrada', tipos: ['entrada', 'devolucao', 'retorno', 'ajuste', 'estorno'], arquivo: 'entradas' },
  saidas: { titulo: 'Saídas', sentido: 'saida', tipos: ['saida', 'condicional', 'ajuste', 'estorno'], arquivo: 'saidas' },
  movimentos: { titulo: 'Consolidado', sentido: null, tipos: Object.keys(TIPOS), arquivo: 'historico' },
} as const
export type VistaHistorico = keyof typeof VISTAS
export const VISTAS_HISTORICO = Object.keys(VISTAS) as VistaHistorico[]
type Resumo = { entraram: number; sairam: number; linhas: number }
type Linha = {
  id: number; data: string; tipo: string; delta: number; saldo: number; sku: string; peca: string; modelo: string; marca: string
  preco: number | null; desconto: number | null; valor: number | null; pagamento: string; cliente: string; motivo: string
  pessoa: string; estornado: boolean; custo: number | null; custo_total: number | null; situacao: Situacao | ''; falta: number | null
}
const sinal = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n)

export function Movimentos({ vista, ir }: { vista: VistaHistorico; ir: (a: Aba) => void }) {
  const { versao, dono, vende, recarregar, avisar } = useApp()
  const v = VISTAS[vista]
  const [tipos, setTipos] = useState<string[]>([]), [q, setQ] = useState(''), [ate, setAte] = useState(POR_VEZ)
  const [de, setDe] = useState(diasAtras(29)), [fim, setFim] = useState(hoje()), [sem, setSem] = useState(false)
  const [lista, setLista] = useState<Movimento[] | null>(null), [vendas, setVendas] = useState<Record<string, VendaPagamento>>({})
  const [resumo, setResumo] = useState<Resumo | null>(null), [exportando, setExportando] = useState(false)
  const [mais, setMais] = useState(false), [erro, setErro] = useState(false), [vez, setVez] = useState(0)
  const [novo, setNovo] = useState(false), [estorno, setEstorno] = useState<Movimento | null>(null)
  const [aReceber, setAReceber] = useState(false), [pagando, setPagando] = useState('')
  const [maisFiltros, setMaisFiltros] = useState(false)
  // Os tipos marcados em outra parte do histórico que não cabem nesta ficam de fora.
  const ativos = tipos.filter(t => (v.tipos as readonly string[]).includes(t))
  const datasErradas = !!de && !!fim && de > fim
  // O que difere do padrão (30 dias, sem filtro): é o número do botão "Filtros" no celular.
  const marcados = [de !== diasAtras(29) || fim !== hoje(), ativos.length > 0, sem, vende && v.sentido !== 'entrada' && aReceber].filter(Boolean).length
  const filtro = { p_de: de || null, p_ate: fim || null, p_sentido: v.sentido, p_tipos: ativos.length ? ativos : null, p_q: q.trim() || null, p_sem_estornos: sem, p_a_receber: vende && v.sentido !== 'entrada' && aReceber }
  const chave = JSON.stringify(filtro)
  const mudar = <T,>(set: (x: T) => void) => (x: T) => { set(x); setAte(POR_VEZ) }
  useEffect(() => {
    if (datasErradas) return
    let vivo = true
    const t = setTimeout(async () => {
      const [r, s] = await Promise.all([sb.rpc('historico', filtro).order('id', { ascending: false }).range(0, ate), sb.rpc('resumo_historico', filtro)])
      if (!vivo) return
      setErro(!!r.error || !!s.error); if (r.error || s.error) return
      const data = r.data as Movimento[]
      setMais(data.length > ate); setLista(data.slice(0, ate)); setResumo(s.data as Resumo)
      const ids = [...new Set(data.map(m => m.venda_id).filter(Boolean))]
      const achadas: Record<string, VendaPagamento> = {}
      for (let i = 0; vende && i < ids.length; i += 100) {
        const lote = ids.slice(i, i + 100)
        const [a, b, c] = await Promise.all([sb.from('vendas').select('id,cliente').in('id', lote), sb.rpc('situacao_vendas', { p_ids: lote }),
          sb.from('recebimentos').select('*').in('venda_id', lote).order('data').order('criado_em')])
        if (!vivo) return
        if (a.error || b.error || c.error) return setErro(true)
        const clientes = new Map(a.data.map(x => [x.id, x.cliente]))
        ;(b.data as Omit<VendaPagamento, 'cliente' | 'recebimentos'>[]).forEach(s => {
          achadas[s.id] = { ...s, cliente: clientes.get(s.id) || '', recebimentos: (c.data as Recebimento[]).filter(r => r.venda_id === s.id) }
        })
      }
      if (vivo) setVendas(achadas)
    }, 200)
    return () => { vivo = false; clearTimeout(t) }
  }, [chave, ate, versao, vende, vez])

  // Todas as linhas do filtro, 1.000 por vez. O custo só vem do banco para o dono.
  async function exportar() {
    setExportando(true)
    try {
      const linhas: Linha[] = []
      for (let antes: number | null = null; ;) {
        const pag: Linha[] = await rpc<Linha[]>('exportar_historico', { ...filtro, p_antes: antes })
        linhas.push(...pag)
        if (pag.length < 1000) break
        antes = pag[pag.length - 1].id
      }
      const cab = ['Data', 'Tipo', 'Sentido', 'SKU', 'Peça', 'Modelo', 'Marca', 'Quantidade', 'Saldo depois', 'Preço unitário', 'Desconto', 'Valor', 'Pagamento', 'Cliente', 'Motivo', 'Pessoa', 'Estornado', 'Situação', 'Falta receber', ...(dono ? ['Custo unitário', 'Custo total'] : [])]
      const desde = de || (linhas.length ? diaSP(new Date(linhas[linhas.length - 1].data)) : hoje())
      baixarCsv(`${v.arquivo}-${desde}_a_${fim || hoje()}.csv`, cab, linhas.map(l => [
        dataHora(l.data).replace(',', ''), TIPOS[l.tipo], l.delta > 0 ? 'Entrada' : 'Saída', l.sku, l.peca, l.modelo, l.marca, l.delta, l.saldo,
        l.preco, l.desconto, l.valor, l.pagamento.split(',').map(x => PAGAMENTOS[x] || x).join(' + '), l.cliente, l.motivo, l.pessoa, l.estornado ? 'Sim' : 'Não',
        l.situacao ? SITUACOES[l.situacao] : '', l.falta,
        ...(dono ? [l.custo, l.custo_total] : [])]))
    } catch (e) { avisar(msgErro(e)) } finally { setExportando(false) }
  }

  const periodo = (n: number, t: string) => <button aria-pressed={de === diasAtras(n - 1) && fim === hoje()} onClick={() => { setDe(diasAtras(n - 1)); setFim(hoje()); setAte(POR_VEZ) }}>{t}</button>
  const tocar = (t: string) => mudar(setTipos)(ativos.includes(t) ? ativos.filter(x => x !== t) : [...ativos, t])
  return <>
    <Titulo acoes={<>{vende && <button onClick={exportar} disabled={exportando || datasErradas || !resumo?.linhas}>{exportando ? 'Exportando…' : 'Exportar planilha'}</button>}
      {vende && <button className="forte" onClick={() => setNovo(true)}>{dono ? 'Registrar movimento' : 'Registrar devolução'}</button>}</>}>{v.titulo}</Titulo>
    <div className="alterna so-celular" role="group" aria-label="Parte do histórico">{VISTAS_HISTORICO.map(x => <button key={x} aria-pressed={x === vista} onClick={() => ir(x)}>{VISTAS[x].titulo}</button>)}</div>
    <div className="filtros historico">
      <input type="search" aria-label="Buscar peça" placeholder="Buscar peça ou SKU" value={q} onChange={e => mudar(setQ)(e.target.value)} />
      {/* No celular os filtros ficam atrás deste botão, como no Estoque. */}
      <button className="abre-filtros" aria-expanded={maisFiltros} aria-controls="filtros-historico" onClick={() => setMaisFiltros(!maisFiltros)}>Filtros ({marcados})</button>
      <div id="filtros-historico" className="mais-filtros" data-aberto={maisFiltros}>
        <div className="alterna" role="group" aria-label="Período">{periodo(1, 'Hoje')}{periodo(7, '7 dias')}{periodo(30, '30 dias')}
          <button aria-pressed={!de && !fim} onClick={() => { setDe(''); setFim(''); setAte(POR_VEZ) }}>Tudo</button></div>
        <Campo label="De"><input type="date" max={hoje()} value={de} onChange={e => mudar(setDe)(e.target.value)} /></Campo>
        <Campo label="Até"><input type="date" max={hoje()} value={fim} onChange={e => mudar(setFim)(e.target.value)} /></Campo>
        <fieldset><legend>Tipo</legend><div className="chips tipos">{v.tipos.map(t => <label key={t}><input type="checkbox" checked={ativos.includes(t)} onChange={() => tocar(t)} /><span>{TIPOS[t]}</span></label>)}</div></fieldset>
        <label className="check"><input type="checkbox" checked={sem} onChange={e => mudar(setSem)(e.target.checked)} /> Ocultar estornos</label>
        {/* Dívida antiga não pode sumir atrás do período: ligar o filtro mostra tudo. */}
        {vende && v.sentido !== 'entrada' && <label className="check"><input type="checkbox" checked={aReceber} onChange={e => { mudar(setAReceber)(e.target.checked); if (e.target.checked) { setDe(''); setFim('') } }} /> A receber</label>}
      </div></div>
    {datasErradas ? <div className="faixa" role="alert">A data inicial precisa vir antes da final.</div>
      : erro ? <div className="faixa" role="alert">Não foi possível carregar o histórico. <button onClick={() => setVez(v => v + 1)}>Tentar de novo</button></div>
      : !lista || !resumo ? <p>Carregando…</p> : <>
      <dl className="contas faixa-numeros">
        {v.sentido !== 'saida' && <div><dt>Peças que entraram</dt><dd>{resumo.entraram}</dd></div>}
        {v.sentido !== 'entrada' && <div><dt>Peças que saíram</dt><dd>{resumo.sairam}</dd></div>}
        {!v.sentido && <div><dt>Saldo do período</dt><dd>{sinal(resumo.entraram - resumo.sairam)}</dd></div>}
        <div><dt>Movimentos</dt><dd>{resumo.linhas}</dd></div></dl>
      {!lista.length ? <Vazio>Nenhum movimento aqui.</Vazio>
      : <ul className="linhas">{lista.map((m, i) => { const v = m.venda_id ? vendas[m.venda_id] : undefined
        const venda = m.tipo === 'saida' ? v : undefined
        // Venda com várias peças ocupa várias linhas: o que falta e o botão aparecem só na primeira.
        const primeira = !!venda && lista.findIndex(x => x.tipo === 'saida' && x.venda_id === m.venda_id) === i
        const recebidos = v?.recebimentos.filter(r => !r.desfeito).map(r => `${brl(r.valor)} ${PAGAMENTOS[r.forma]}`).join(' + ')
        return <li key={m.id} className={m.estornado ? 'riscado' : ''}><div className="sentido"><span className={'selo t-' + m.tipo}>{TIPOS[m.tipo]}</span>
            {/* Só ajuste e estorno podem ir para os dois lados: nos outros o selo já diz o sentido. */}
            {vista === 'movimentos' && (m.tipo === 'ajuste' || m.tipo === 'estorno') && <small className={m.delta > 0 ? 's-entrada' : 's-saida'}>{m.delta > 0 ? 'Entrada' : 'Saída'}</small>}
            {venda && <SeloSituacao situacao={venda.situacao} />}</div>
          <div className="quem"><strong>{m.produto_nome}</strong><small>{dataHora(m.data)}, por {m.usuario_nome}{v?.cliente && `, para ${v.cliente}`}{recebidos && `. Recebido: ${recebidos}`}{m.motivo && `. ${m.motivo}`}{m.estornado && '. Estornado'}</small></div>
          <div className="dado"><strong>{sinal(m.delta)}</strong><small>saldo {m.saldo}</small></div>
          <div className="dado">{(m.tipo === 'saida' || m.tipo === 'devolucao') && <strong>{brl(Math.abs(m.delta) * m.preco - m.desconto)}</strong>}
            {primeira && venda.falta > 0 && <small className="falta">falta {brl(venda.falta)}</small>}</div>
          <div className="acoes">{primeira && (venda.falta > 0 || venda.recebimentos.length > 0) && <button className={venda.falta > 0 ? 'forte' : 'leve'} onClick={() => setPagando(venda.id)}>{venda.falta > 0 ? 'Receber' : 'Recebimentos'}</button>}
            {dono && m.tipo !== 'estorno' && !DA_BOLSA.includes(m.tipo) && !m.estornado && <button className="leve" onClick={() => setEstorno(m)}>Estornar</button>}</div></li> })}</ul>}
    </>}
    {mais && !datasErradas && !erro && <button onClick={() => setAte(a => a + POR_VEZ)}>Ver mais</button>}
    {vendas[pagando] && <JanelaPagamento venda={vendas[pagando]} fechar={() => setPagando('')} />}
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
