import { useRef, useState } from 'react'
import { brl, casa, dataCurta, dataIso, diaCurto, diaSP, diasDeAtraso, hoje, inteiro, paraCampo, pendente, rotulo, rpc, valor, type Bolsa, type Cliente } from './lib'
import { EscolheCliente } from './Clientes'
import { argsPagamento, ESCOLHA, EscolhePagamento } from './Pagamento'
import { Campo, Janela, parar, Titulo, useApp, Vazio } from './ui'

const PRAZO_PADRAO = 3
const somaDias = (dia: string, n: number) => diaSP(new Date(Date.parse(dia + 'T12:00:00-03:00') + n * 864e5))
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`
const FILTROS: Record<string, (b: Bolsa) => boolean> = { abertas: b => !b.fechada_em, atrasadas: b => diasDeAtraso(b) > 0, fechadas: b => !!b.fechada_em, todas: () => true }

export function Condicionais() {
  const { bolsas, produtos } = useApp()
  const [f, setF] = useState('abertas'), [nova, setNova] = useState(false), [fechando, setFechando] = useState<Bolsa | null>(null)
  const nome = (id: string) => { const p = produtos.find(x => x.id === id); return p ? rotulo(p) : 'Peça excluída' }
  // O prazo mais antigo vem primeiro, então as atrasadas abrem a lista. As fechadas ficam no fim.
  const lista = bolsas.filter(FILTROS[f]).sort((a, b) => Number(!!a.fechada_em) - Number(!!b.fechada_em)
    || (a.fechada_em && b.fechada_em ? b.fechada_em.localeCompare(a.fechada_em) : a.prazo.localeCompare(b.prazo)))
  return <>
    <Titulo acoes={<button className="forte" onClick={() => setNova(true)}>Abrir bolsa</button>}>Condicionais</Titulo>
    <div className="filtros"><select aria-label="Situação" value={f} onChange={e => setF(e.target.value)}><option value="abertas">Em aberto</option><option value="atrasadas">Atrasadas</option><option value="fechadas">Fechadas</option><option value="todas">Todas</option></select></div>
    {!lista.length ? <Vazio>Nenhuma bolsa aqui. Abra uma quando a cliente levar peças para provar em casa.</Vazio>
      : <ul className="linhas">{lista.map(b => { const dias = diasDeAtraso(b)
        return <li key={b.id}>{b.fechada_em ? <span className="selo">Fechada</span> : dias > 0 ? <span className="selo t-estorno">Atrasada há {plural(dias, 'dia', 'dias')}</span> : <span className="selo t-saida">No prazo</span>}
          <div className="quem"><strong className="corta" title={b.cliente}>{b.cliente}</strong><small>{b.telefone}</small>
            <ul>{b.itens.filter(i => b.fechada_em || pendente(i) > 0).map(i => <li className="peca" key={i.id}>{b.fechada_em ? i.qtd : pendente(i)} × {nome(i.produto_id)}{(i.devolvida > 0 || i.vendida > 0) && <small>{[i.devolvida && plural(i.devolvida, 'devolvida', 'devolvidas'), i.vendida && plural(i.vendida, 'vendida', 'vendidas')].filter(Boolean).join(', ')}</small>}</li>)}</ul></div>
          <div className="dado datas"><strong>Até {diaCurto(b.prazo)}</strong><small>saiu em {dataCurta(b.saida)}</small><small className="corta" title={b.aberta_por_nome}>aberta por {b.aberta_por_nome}</small>{b.fechada_em && <small className="corta" title={b.fechada_por_nome || undefined}>fechada em {dataCurta(b.fechada_em)} por {b.fechada_por_nome}</small>}</div>
          <div className="acoes">{!b.fechada_em && <button aria-label={`Fechar bolsa de ${b.cliente}`} onClick={() => setFechando(b)}>Fechar</button>}</div></li> })}</ul>}
    {nova && <Abrir fechar={() => setNova(false)} />}
    {fechando && <Fechar bolsa={fechando} nome={nome} fechar={() => setFechando(null)} />}
  </>
}

function Abrir({ fechar }: { fechar: () => void }) {
  const { produtos, clientes, recarregar, avisar } = useApp()
  const id = useRef(crypto.randomUUID())
  const [cliente, setCliente] = useState<Cliente | null>(null), [fone, setFone] = useState(''), [saida, setSaida] = useState(hoje()), [prazo, setPrazo] = useState(somaDias(hoje(), PRAZO_PADRAO))
  const [q, setQ] = useState(''), [itens, setItens] = useState<{ produto_id: string; qtd: string }[]>([])
  const achados = q.trim() ? produtos.filter(p => p.qtd > 0 && casa(p, q) && !itens.some(i => i.produto_id === p.id)).slice(0, 8) : []
  // O telefone vem do cadastro. Sem ele, o que for digitado aqui é gravado no cadastro.
  const foneCadastro = (cliente && clientes.find(c => c.id === cliente.id) || cliente)?.telefone || ''
  const mudaSaida = (d: string) => { setSaida(d); if (d) setPrazo(somaDias(d, PRAZO_PADRAO)) }
  async function salvar() {
    if (!cliente) parar('Escolha a cliente ou cadastre uma nova.')
    if (!foneCadastro && !fone.trim()) parar('Informe o telefone da cliente.')
    if (!saida || !prazo) parar('Informe a saída e o prazo.')
    if (prazo < saida) parar('O prazo não pode vir antes da saída.')
    if (!itens.length) parar('Adicione ao menos uma peça.')
    for (const i of itens) {
      const p = produtos.find(x => x.id === i.produto_id)
      if (!p) parar('Uma peça desta bolsa foi excluída. Remova-a para continuar.')
      if (!(inteiro(i.qtd) > 0)) parar(`Informe a quantidade de ${rotulo(p!)} em número inteiro.`)
      if (inteiro(i.qtd) > p!.qtd) parar(`Só há ${p!.qtd} em estoque de ${rotulo(p!)}.`)
    }
    await rpc('abrir_bolsa', { p_id: id.current, p_itens: itens.map(i => ({ produto_id: i.produto_id, qtd: inteiro(i.qtd) })), p_cliente: cliente!.nome, p_telefone: foneCadastro || fone.trim(), p_cliente_id: cliente!.id, p_saida: dataIso(saida), p_prazo: prazo })
    avisar('Bolsa aberta'); fechar(); recarregar()
  }
  return <Janela titulo="Abrir bolsa" botao="Abrir bolsa" fechar={fechar} salvar={salvar}>
    <div className="campos">
      <EscolheCliente valor={cliente} mudar={setCliente} />
      {cliente && !foneCadastro && <Campo label="Telefone, gravado no cadastro" largo><input type="tel" value={fone} maxLength={30} onChange={e => setFone(e.target.value)} /></Campo>}
      <Campo label="Saída"><input type="date" max={hoje()} value={saida} onChange={e => mudaSaida(e.target.value)} /></Campo>
      <Campo label="Prazo de devolução"><input type="date" min={saida} value={prazo} onChange={e => setPrazo(e.target.value)} /></Campo>
      {/* Enter na busca não envia o formulário. */}
      <Campo label="Adicionar peça" largo><input type="search" value={q} placeholder="Digite modelo, cor ou SKU" onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} /></Campo>
    </div>
    {q.trim() && <ul className="linhas">{achados.map(p => <li key={p.id}><div className="quem"><strong>{rotulo(p)}</strong><small>{p.sku}, {p.qtd} em estoque</small></div><button type="button" aria-label={`Adicionar ${rotulo(p)}`} onClick={() => { setItens([...itens, { produto_id: p.id, qtd: '1' }]); setQ('') }}>Adicionar</button></li>)}{!achados.length && <li>Nenhuma outra peça com estoque foi encontrada.</li>}</ul>}
    {itens.length > 0 && <ul className="linhas">{itens.map(i => { const p = produtos.find(x => x.id === i.produto_id), r = p ? rotulo(p) : 'Peça excluída'
      return <li key={i.produto_id}><div className="quem"><strong>{r}</strong><small>{p?.qtd ?? 0} em estoque</small></div>
        <Campo label="Qtd."><input className="curto" inputMode="numeric" value={i.qtd} onChange={e => setItens(itens.map(x => x.produto_id === i.produto_id ? { ...x, qtd: e.target.value } : x))} /></Campo>
        <button type="button" className="leve" aria-label={`Remover ${r}`} onClick={() => setItens(itens.filter(x => x.produto_id !== i.produto_id))}>Remover</button></li> })}</ul>}
  </Janela>
}

function Fechar({ bolsa, nome, fechar }: { bolsa: Bolsa; nome: (id: string) => string; fechar: () => void }) {
  const { recarregar, avisar } = useApp()
  const id = useRef(crypto.randomUUID())
  const [itens, setItens] = useState(() => bolsa.itens.filter(i => pendente(i) > 0).map(i => ({ ...i, resta: pendente(i), d: '0', v: '0', p: paraCampo(i.preco) })))
  const [pag, setPag] = useState(ESCOLHA), [desc, setDesc] = useState('')
  const muda = (iid: string, x: object) => setItens(itens.map(i => i.id === iid ? { ...i, ...x } : i))
  const sub = itens.reduce((a, i) => a + (inteiro(i.v) || 0) * (valor(i.p) || 0), 0), vende = itens.some(i => inteiro(i.v) > 0)
  const total = sub - (valor(desc) || 0)
  const ficam = itens.reduce((a, i) => a + i.resta - (inteiro(i.d) || 0) - (inteiro(i.v) || 0), 0)
  async function salvar() {
    for (const i of itens) {
      const d = inteiro(i.d), v = inteiro(i.v), n = nome(i.produto_id)
      if (Number.isNaN(d) || Number.isNaN(v)) parar(`Informe as quantidades de ${n} em número inteiro.`)
      if (d + v > i.resta) parar(`A cliente só está com ${i.resta} de ${n}.`)
      if (v > 0 && (!i.p.trim() || Number.isNaN(valor(i.p)))) parar(`Confira o preço de ${n}.`)
    }
    if (!itens.some(i => inteiro(i.d) + inteiro(i.v) > 0)) parar('Informe o que foi devolvido ou vendido.')
    if (vende && (Number.isNaN(valor(desc)) || total < 0)) parar('O desconto não pode passar do total da venda.')
    const como = vende ? argsPagamento(pag, total) : { p_pagamento: null, p_recebido: null }
    if (typeof como === 'string') parar(como)
    await rpc('fechar_bolsa', { p_id: id.current, p_bolsa: bolsa.id, p_itens: itens.map(i => ({ produto_id: i.produto_id, devolvida: inteiro(i.d), vendida: inteiro(i.v), preco: valor(i.p) })), ...como as object, p_desconto: vende ? valor(desc) : 0 })
    avisar(ficam > 0 ? 'Registrado. A bolsa continua aberta' : 'Bolsa fechada'); fechar(); recarregar()
  }
  return <Janela titulo={`Fechar bolsa de ${bolsa.cliente}`} botao="Registrar" fechar={fechar} salvar={salvar}>
    {/* Fora do rodapé: com três botões, "Registrar" caía sozinho na segunda linha no celular. */}
    <div className="linha"><button type="button" onClick={() => setItens(itens.map(i => ({ ...i, d: String(Math.max(0, i.resta - (inteiro(i.v) || 0))) })))}>Devolver tudo</button></div>
    <ul className="linhas">{itens.map(i => <li key={i.id}><div className="quem"><strong>{nome(i.produto_id)}</strong><small>{i.resta} com a cliente</small></div>
      <Campo label="Devolvidas"><input className="curto" inputMode="numeric" value={i.d} onChange={e => muda(i.id, { d: e.target.value })} /></Campo>
      <Campo label="Vendidas"><input className="curto" inputMode="numeric" value={i.v} onChange={e => muda(i.id, { v: e.target.value })} /></Campo>
      {inteiro(i.v) > 0 && <Campo label="Preço (R$)"><input className="medio" inputMode="decimal" value={i.p} onChange={e => muda(i.id, { p: e.target.value })} /></Campo>}</li>)}</ul>
    {vende && <><div className="campos">
      <EscolhePagamento valor={pag} mudar={setPag} />
      <Campo label="Desconto (R$)"><input inputMode="decimal" value={desc} placeholder="0,00" onChange={e => setDesc(e.target.value)} /></Campo></div>
      <p className="total"><span>Total</span><strong>{brl(total)}</strong></p></>}
    <p className="dica">{ficam > 0 ? `${plural(ficam, 'peça continua', 'peças continuam')} com a cliente.` : 'Todas as peças foram resolvidas. A bolsa será fechada.'}</p>
  </Janela>
}
