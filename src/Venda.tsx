import { useRef, useState } from 'react'
import { brl, casa, dataIso, hoje, inteiro, msgErro, rotulo, rpc, valor, type Cliente } from './lib'
import { EscolheCliente } from './Clientes'
import { argsPagamento, ESCOLHA, EscolhePagamento } from './Pagamento'
import { Campo, Foto, Titulo, useApp, Vazio } from './ui'

export function Venda() {
  const { produtos, carrinho, setCarrinho, vender, recarregar, avisar } = useApp()
  const [q, setQ] = useState(''), [pag, setPag] = useState(ESCOLHA), [desc, setDesc] = useState('')
  const [cliente, setCliente] = useState<Cliente | null>(null), [obs, setObs] = useState(''), [data, setData] = useState(hoje())
  const [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false)
  // Mesmo código até dar certo: reenviar a venda não desconta duas vezes.
  const id = useRef(crypto.randomUUID())
  const pagamento = useRef<HTMLElement>(null)
  const achados = q.trim() ? produtos.filter(p => p.qtd > 0 && casa(p, q)).slice(0, 12) : []
  const itens = carrinho.map(i => ({ ...i, p: produtos.find(p => p.id === i.produto_id) }))
  const sub = itens.reduce((a, i) => a + (inteiro(i.qtd) || 0) * (valor(i.preco) || 0), 0)
  const total = sub - (valor(desc) || 0)
  const muda = (pid: string, x: object) => setCarrinho(c => c.map(i => i.produto_id === pid ? { ...i, ...x } : i))

  async function fechar() {
    setErro('')
    for (const i of itens) {
      if (!i.p) return setErro('Uma peça desta venda foi excluída. Remova-a para continuar.')
      if (!(inteiro(i.qtd) > 0)) return setErro(`Informe a quantidade de ${rotulo(i.p)} em número inteiro.`)
      if (inteiro(i.qtd) > i.p.qtd) return setErro(`Só há ${i.p.qtd} em estoque de ${rotulo(i.p)}.`)
      if (Number.isNaN(valor(i.preco))) return setErro(`Confira o preço de ${rotulo(i.p)}.`)
    }
    const d = valor(desc)
    if (Number.isNaN(d) || total < 0) return setErro('O desconto não pode passar do total da venda.')
    const como = argsPagamento(pag, total)
    if (typeof como === 'string') return setErro(como)
    setOcupado(true)
    try {
      await rpc('registrar_venda', { p_id: id.current, p_itens: itens.map(i => ({ produto_id: i.produto_id, qtd: inteiro(i.qtd), preco: valor(i.preco) })), ...como, p_desconto: d, p_cliente: cliente?.nome || '', p_cliente_id: cliente?.id || null, p_motivo: obs.trim(), p_data: dataIso(data) })
      id.current = crypto.randomUUID()
      setCarrinho(() => []); setPag({ ...ESCOLHA, forma: pag.forma }); setDesc(''); setCliente(null); setObs(''); setQ(''); setData(hoje())
      avisar(`Venda de ${brl(total)} registrada`); await recarregar()
    } catch (e) { setErro(msgErro(e)) } finally { setOcupado(false) }
  }
  return <>
    <Titulo>Venda</Titulo>
    <div className="duas">
      <section>
        <Campo label="Adicionar peça"><input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Digite modelo, cor ou SKU" autoFocus /></Campo>
        {q.trim() && <ul className="linhas busca">{achados.map(p => <li key={p.id}><Foto foto={p.foto} p /><div className="quem"><strong>{rotulo(p)}</strong><small>{p.sku}, {p.qtd} em estoque</small></div><div className="dado"><strong>{brl(p.preco)}</strong></div><button onClick={() => vender(p)} aria-label={`Adicionar ${rotulo(p)}`}>Adicionar</button></li>)}{!achados.length && <li>Nenhuma peça com estoque foi encontrada.</li>}</ul>}
        {!itens.length ? !q.trim() && <Vazio>A venda está vazia. Busque uma peça aqui ou toque nela na grade do estoque.</Vazio> : <>
          <h2>Peças desta venda</h2>
          <ul className="linhas">{itens.map(i => <li key={i.produto_id}>
            <div className="quem"><strong>{i.p ? rotulo(i.p) : 'Peça excluída'}</strong><small>{i.p?.qtd ?? 0} em estoque</small></div>
            <Campo label="Qtd."><input className="curto" inputMode="numeric" value={i.qtd} onChange={e => muda(i.produto_id, { qtd: e.target.value })} /></Campo>
            <Campo label="Preço (R$)"><input className="medio" inputMode="decimal" value={i.preco} onChange={e => muda(i.produto_id, { preco: e.target.value })} /></Campo>
            <button className="leve" onClick={() => setCarrinho(c => c.filter(x => x.produto_id !== i.produto_id))} aria-label={`Remover ${i.p ? rotulo(i.p) : 'peça'}`}>Remover</button></li>)}</ul>
          {/* No celular o total acompanha a lista. Registrar fica junto do pagamento, que precisa ser conferido. */}
          <div className="barra-total"><p><span>Total</span> <strong>{brl(total)}</strong></p>
            <button onClick={() => pagamento.current?.scrollIntoView({ block: 'start' })}>Ir para o pagamento</button></div></>}
      </section>
      <section className="caixa" ref={pagamento}>
        <EscolhePagamento valor={pag} mudar={setPag} />
        <Campo label="Desconto (R$)"><input inputMode="decimal" value={desc} onChange={e => setDesc(e.target.value)} placeholder="0,00" /></Campo>
        <EscolheCliente label="Cliente (opcional)" valor={cliente} mudar={setCliente} />
        <Campo label="Observação, visível a toda a equipe"><input value={obs} onChange={e => setObs(e.target.value)} maxLength={140} /></Campo>
        <Campo label="Data"><input type="date" value={data} max={hoje()} onChange={e => setData(e.target.value)} /></Campo>
        <p className="total"><span>Total</span><strong>{brl(total)}</strong></p>
        <p className="erro" role="alert">{erro}</p>
        <button className="forte cheio" disabled={!itens.length || ocupado} onClick={fechar}>{ocupado ? 'Aguarde…' : 'Registrar venda'}</button>
      </section>
    </div></>
}
