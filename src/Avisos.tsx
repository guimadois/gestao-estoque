import { useState } from 'react'
import { dataCurta, rotulo, rpc, type Aviso, type Produto } from './lib'
import { Janela, Titulo, useApp, Vazio } from './ui'
import { linkWhats } from './vitrine/dados'

export type GrupoAviso = { chave: string; nome: string; marca: string; cor: string; tamanho: string; pedidos: Aviso[]; abertos: number; voltou: boolean }

/** Junta os pedidos por peça (nome, marca, cor, tamanho). "Voltou" = há estoque e ainda há pedido sem aviso. */
export function comVolta(avisos: Aviso[], produtos: Produto[]): GrupoAviso[] {
  const mapa = new Map<string, GrupoAviso>()
  for (const a of avisos) {
    const chave = [a.nome_peca, a.marca, a.cor, a.tamanho].join('\u0000')
    const g = mapa.get(chave) ?? { chave, nome: a.nome_peca, marca: a.marca, cor: a.cor, tamanho: a.tamanho, pedidos: [], abertos: 0, voltou: false }
    g.pedidos.push(a); if (!a.avisado_em) g.abertos++
    mapa.set(chave, g)
  }
  for (const g of mapa.values()) {
    g.pedidos.sort((x, y) => x.criado_em.localeCompare(y.criado_em))
    g.voltou = g.abertos > 0 && produtos.some(p => p.nome === g.nome && p.marca === g.marca && p.cor === g.cor && p.tamanho === g.tamanho && p.qtd > 0)
  }
  return [...mapa.values()].sort((a, b) => Number(b.voltou) - Number(a.voltou) || b.abertos - a.abertos || a.nome.localeCompare(b.nome, 'pt-BR'))
}

const fone = (t: string) => { const d = t.replace(/^55/, ''); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` }

export function Avisos() {
  const { avisos, produtos, avisar, recarregar } = useApp()
  const [todos, setTodos] = useState(false), [apagar, setApagar] = useState<Aviso | null>(null)
  const grupos = comVolta(avisos, produtos).filter(g => todos || g.abertos > 0)
  const marcar = async (a: Aviso) => { await rpc('marcar_aviso', { p_id: a.id, p_avisado: !a.avisado_em }); avisar(a.avisado_em ? 'Pedido reaberto' : 'Marcada como avisada'); recarregar() }
  return <>
    <Titulo>Avise-me</Titulo>
    <p className="dica">Clientes que pediram aviso na vitrine quando a peça esgotada voltar. O app não avisa ninguém: chame a cliente pelo WhatsApp e marque como avisada.</p>
    <div className="filtros"><label><input type="checkbox" checked={todos} onChange={e => setTodos(e.target.checked)} /> Mostrar também os já avisados</label></div>
    {!grupos.length ? <Vazio>Nenhum pedido de aviso no momento.</Vazio> : <ul className="linhas">{grupos.map(g => <li key={g.chave} className="agrupado">
      <details open={g.voltou || undefined}>
        <summary><div className="quem"><strong>{rotulo({ nome: g.nome, cor: g.cor, tamanho: g.tamanho })}</strong><small>{g.marca}</small></div>
          {g.voltou && <span className="selo t-saida">Voltou ao estoque</span>}
          <span className="selo">{g.abertos} {g.abertos === 1 ? 'pedido' : 'pedidos'}</span></summary>
        <ul className="linhas">{g.pedidos.map(a => <li key={a.id} className={a.avisado_em ? 'riscado' : undefined}>
          <div className="quem"><strong>{a.cliente_nome}</strong><small><a href={linkWhats(a.telefone, `Olá, ${a.cliente_nome}! ${g.voltou ? 'Voltou ao estoque' : 'Sobre o aviso de'} ${rotulo({ nome: g.nome, cor: g.cor, tamanho: g.tamanho })}.`)} target="_blank" rel="noopener noreferrer" aria-label={`Abrir WhatsApp de ${a.cliente_nome}, ${fone(a.telefone)}`}>{fone(a.telefone)}</a>, pediu em {dataCurta(a.criado_em)}{a.avisado_em && `, avisada em ${dataCurta(a.avisado_em)}`}</small></div>
          <div className="acoes">
            <button onClick={() => marcar(a)}>{a.avisado_em ? 'Reabrir' : 'Marcar como avisada'}</button>
            <button className="leve perigo-t" onClick={() => setApagar(a)} aria-label={`Excluir pedido de ${a.cliente_nome}`}>Excluir</button></div></li>)}</ul>
      </details></li>)}</ul>}
    {apagar && <Janela titulo="Excluir pedido" botao="Excluir pedido" perigo fechar={() => setApagar(null)} salvar={async () => {
      await rpc('excluir_aviso', { p_id: apagar.id }); avisar('Pedido excluído'); setApagar(null); recarregar() }}>
      <p>O pedido de {apagar.cliente_nome} e o telefone dela saem da lista. Não dá para desfazer.</p></Janela>}
  </>
}
