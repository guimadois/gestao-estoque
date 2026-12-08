import { useState } from 'react'
import { brl, casa, type Produto } from './lib'
import { Titulo, useApp, Vazio } from './ui'

// As peças em condicional ainda são da loja: entram nos valores, como o Estoque sempre contou.
const qtd = (p: Produto) => p.qtd + p.em_condicional
const venda = (p: Produto) => qtd(p) * p.preco
const custo = (p: Produto) => qtd(p) * (p.custo || 0)
const pct = (lucro: number, total: number) => (total > 0 ? Math.round(lucro / total * 100) + '%' : '–')

const GRUPOS = { categoria: ['Categoria', 'Sem categoria'], marca: ['Marca', 'Sem marca'], colecao: ['Coleção', 'Sem coleção'] } as const
type Grupo = keyof typeof GRUPOS

/** Valores do estoque. Só dono e admin chegam aqui: o custo vem de produto_custos, que o banco só entrega a eles. */
export function Financeiro() {
  const { produtos } = useApp()
  const [q, setQ] = useState(''), [grupo, setGrupo] = useState<Grupo>('categoria')
  const soma = (ps: Produto[], f: (p: Produto) => number) => ps.reduce((a, p) => a + f(p), 0)
  const totalVenda = soma(produtos, venda), totalCusto = soma(produtos, custo), lucro = totalVenda - totalCusto
  const semCusto = produtos.filter(p => qtd(p) > 0 && !p.custo).length

  const porGrupo = new Map<string, Produto[]>()
  produtos.forEach(p => { const k = p[grupo].trim(); porGrupo.set(k, [...(porGrupo.get(k) || []), p]) })
  const linhas = [...porGrupo].map(([nome, ps]) => ({ nome, pecas: soma(ps, qtd), custo: soma(ps, custo), venda: soma(ps, venda) }))
    .filter(l => l.pecas > 0).sort((a, b) => b.custo - a.custo || a.nome.localeCompare(b.nome, 'pt-BR'))
  const lista = produtos.filter(p => casa(p, q))

  return <>
    <Titulo grupo="Gestão">Financeiro</Titulo>
    <dl className="contas"><div><dt>A preço de venda</dt><dd>{brl(totalVenda)}</dd></div><div><dt>Pelo custo</dt><dd>{brl(totalCusto)}</dd></div>
      <div className="destaque"><dt>Lucro possível</dt><dd>{brl(lucro)}</dd></div><div><dt>Margem média</dt><dd>{pct(lucro, totalVenda)}</dd></div></dl>
    <p className="dica">Os valores contam as peças em estoque e as que estão em condicional.{semCusto > 0 && ` ${semCusto} ${semCusto === 1 ? 'peça está' : 'peças estão'} sem custo cadastrado e ${semCusto === 1 ? 'entra' : 'entram'} com custo zero.`}</p>
    {!produtos.length ? <Vazio>Nenhuma peça cadastrada.</Vazio> : <>
      <section className="caixa fin">
        <div className="linha"><h2>Onde está o dinheiro</h2><span className="vao" />
          <div className="alterna" role="group" aria-label="Somar por">{(Object.keys(GRUPOS) as Grupo[]).map(g => <button key={g} aria-pressed={grupo === g} onClick={() => setGrupo(g)}>{GRUPOS[g][0]}</button>)}</div></div>
        <div className="rola"><table className="tab larga"><thead><tr><th scope="col">{GRUPOS[grupo][0]}</th><th scope="col">Peças</th><th scope="col">Pelo custo</th><th scope="col">A preço de venda</th><th scope="col">Lucro possível</th><th scope="col">Margem</th></tr></thead>
          <tbody>{linhas.map(l => <tr key={l.nome}><th scope="row">{l.nome || GRUPOS[grupo][1]}</th><td>{l.pecas}</td><td>{brl(l.custo)}</td><td>{brl(l.venda)}</td><td>{brl(l.venda - l.custo)}</td><td>{pct(l.venda - l.custo, l.venda)}</td></tr>)}</tbody></table></div>
      </section>
      <section className="caixa fin">
        <div className="linha"><h2>Por peça</h2></div>
        <div className="filtros"><input type="search" aria-label="Buscar" placeholder="Buscar modelo, cor ou SKU" value={q} onChange={e => setQ(e.target.value)} /></div>
        {!lista.length ? <Vazio>Nenhuma peça com essa busca.</Vazio> : <div className="rola"><table className="tab larga">
          <thead><tr><th scope="col">Modelo</th><th scope="col" className="txt">Cor</th><th scope="col" className="txt">Tamanho</th><th scope="col">Quantidade</th><th scope="col">Custo</th><th scope="col">Preço</th><th scope="col">Margem</th><th scope="col">Valor parado</th></tr></thead>
          <tbody>{lista.map(p => <tr key={p.id}><th scope="row">{p.nome}<small>{p.sku}</small></th><td className="txt">{p.cor || '–'}</td><td className="txt">{p.tamanho || 'Único'}</td>
            <td>{qtd(p)}{p.em_condicional > 0 && <small>{p.em_condicional} em condicional</small>}</td>
            <td>{p.custo === undefined ? '–' : brl(p.custo)}</td><td>{brl(p.preco)}</td><td>{p.custo === undefined ? '–' : pct(p.preco - p.custo, p.preco)}</td><td>{brl(custo(p))}</td></tr>)}</tbody>
          {q.trim() && <tfoot><tr><th scope="row">Total da busca</th><td /><td /><td>{soma(lista, qtd)}</td><td /><td /><td /><td>{brl(soma(lista, custo))}</td></tr></tfoot>}
        </table></div>}
      </section>
    </>}
  </>
}
