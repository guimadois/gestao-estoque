import { useEffect, useState } from 'react'
import { brl, diasAtras, hoje, PAGAMENTOS, rpc, type LinhaRel, type Relatorio } from './lib'
import { Campo, Titulo, useApp, Vazio } from './ui'

export function Relatorios() {
  const { produtos, dono, versao } = useApp()
  const [de, setDe] = useState(diasAtras(29)), [ate, setAte] = useState(hoje()), [marca, setMarca] = useState('')
  const [r, setR] = useState<Relatorio | null>(null), [erro, setErro] = useState(''), [feito, setFeito] = useState('')
  // Enquanto o resultado na tela for de outro filtro, os números antigos não aparecem. Recarga em segundo plano não pisca.
  const chave = [de, ate, marca].join('|'), carregando = !!de && !!ate && !erro && feito !== chave
  useEffect(() => {
    if (!de || !ate) return
    if (de > ate) { setErro('A data inicial precisa vir antes da final.'); return }
    let vivo = true
    setErro('')
    rpc<Relatorio>('relatorio', { p_de: de, p_ate: ate, p_marca: marca || null }).then(x => { if (vivo) { setR(x); setFeito(chave); setErro('') } }, () => vivo && setErro('Não foi possível carregar o relatório.'))
    return () => { vivo = false }
  }, [de, ate, marca, versao])
  const marcas = [...new Set(produtos.map(p => p.marca).filter(Boolean))].sort()
  const periodo = (n: number, t: string) => <button aria-pressed={de === diasAtras(n - 1) && ate === hoje()} onClick={() => { setDe(diasAtras(n - 1)); setAte(hoje()) }}>{t}</button>
  const tabela = (titulo: string, linhas: LinhaRel[], vazio: string) => <section><h2>{titulo}</h2><div className="rola presa"><table className="tab"><thead><tr><th scope="col">Nome</th><th scope="col">Peças</th><th scope="col">Vendas</th>{dono && linhas[0]?.lucro !== undefined && <th scope="col">Lucro</th>}</tr></thead>
    <tbody>{linhas.map(l => <tr key={l.nome}><th scope="row">{l.nome || vazio}</th><td>{l.pecas}</td><td>{brl(l.valor)}</td>{dono && l.lucro !== undefined && <td>{brl(l.lucro || 0)}</td>}</tr>)}</tbody></table></div></section>
  return <>
    <Titulo>Relatórios</Titulo>
    <div className="filtros"><div className="alterna" role="group" aria-label="Período">{periodo(1, 'Hoje')}{periodo(7, '7 dias')}{periodo(30, '30 dias')}</div>
      <Campo label="De"><input type="date" value={de} onChange={e => setDe(e.target.value)} /></Campo><Campo label="Até"><input type="date" value={ate} onChange={e => setAte(e.target.value)} /></Campo>
      <select aria-label="Marca" value={marca} onChange={e => setMarca(e.target.value)}><option value="">Marca: todas</option>{marcas.map(m => <option key={m}>{m}</option>)}</select></div>
    {erro && <div className="faixa" role="alert">{erro}</div>}
    {carregando && <p role="status">Carregando…</p>}
    {r && !erro && !carregando && <>
      <dl className="contas"><div><dt>Vendas, menos devoluções</dt><dd>{brl(r.faturamento)}</dd></div>
        {dono && <><div><dt>Custo das peças</dt><dd>{brl(r.custo || 0)}</dd></div><div className="destaque"><dt>Lucro bruto</dt><dd>{brl(r.lucro || 0)}</dd></div></>}
        {r.a_receber !== null && <div><dt>A receber das vendas do período</dt><dd>{brl(r.a_receber)}</dd></div>}
        <div><dt>Peças vendidas</dt><dd>{r.vendidas}</dd></div><div><dt>Devolvidas</dt><dd>{r.devolvidas}</dd></div><div><dt>Descontos dados</dt><dd>{brl(r.descontos)}</dd></div></dl>
      {dono && <p className="dica">O lucro bruto não desconta aluguel, impostos nem taxas de cartão.</p>}
      {!r.vendidas && !r.devolvidas ? <Vazio>Nenhuma venda neste período.</Vazio> : <div className="quadros">
        {tabela('Mais vendidos', r.modelos, '')}{tabela('Por marca', r.marcas, 'Sem marca')}{tabela('Por pessoa', r.vendedores, '')}
        {r.pagamentos.length > 0 && <section><h2>Pagamento, antes de devoluções</h2><table className="tab"><tbody>{r.pagamentos.map(x => <tr key={x.nome}><th scope="row">{x.nome === 'areceber' ? 'A receber' : PAGAMENTOS[x.nome] || x.nome}</th><td>{brl(x.valor)}</td></tr>)}</tbody></table></section>}</div>}
    </>}
  </>
}
