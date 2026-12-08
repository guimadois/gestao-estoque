import { useRef, useState } from 'react'
import { brl, dataCurta, dataIso, hoje, msgErro, PAGAMENTOS, paraCampo, rpc, SITUACOES, valor, type Recebimento, type VendaPagamento } from './lib'
import { Campo, Janela, parar, useApp } from './ui'

const QUANDO = { agora: 'Pago agora', parte: 'Pago em parte', depois: 'A receber' }
export type Escolha = { quando: keyof typeof QUANDO; forma: string; recebido: string }
export const ESCOLHA: Escolha = { quando: 'agora', forma: 'pix', recebido: '' }

const Formas = ({ valor, mudar }: { valor: string; mudar: (f: string) => void }) =>
  <select value={valor} onChange={e => mudar(e.target.value)}>{Object.entries(PAGAMENTOS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>

/** Campos de como a venda será paga, na Venda e no fechamento da bolsa. */
export function EscolhePagamento({ valor: e, mudar }: { valor: Escolha; mudar: (e: Escolha) => void }) {
  return <>
    <Campo label="Recebimento"><select value={e.quando} onChange={x => mudar({ ...e, quando: x.target.value as Escolha['quando'] })}>{Object.entries(QUANDO).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Campo>
    {e.quando === 'parte' && <Campo label="Valor recebido agora (R$)"><input inputMode="decimal" value={e.recebido} placeholder="0,00" onChange={x => mudar({ ...e, recebido: x.target.value })} /></Campo>}
    {e.quando !== 'depois' && <Campo label="Pagamento"><Formas valor={e.forma} mudar={forma => mudar({ ...e, forma })} /></Campo>}
  </>
}

/** O que vai para o banco: p_recebido nulo é o total, 0 é nada. Devolve o erro em texto. */
export function argsPagamento(e: Escolha, total: number): { p_pagamento: string | null; p_recebido: number | null } | string {
  if (e.quando === 'agora') return { p_pagamento: e.forma, p_recebido: null }
  if (e.quando === 'depois') return { p_pagamento: null, p_recebido: 0 }
  const v = valor(e.recebido)
  if (!(v > 0)) return 'Informe quanto foi recebido agora.'
  if (Math.round(v * 100) >= Math.round(total * 100)) return 'O valor recebido precisa ser menor que o total. Se recebeu tudo, escolha Pago agora.'
  return { p_pagamento: e.forma, p_recebido: v }
}

export const SeloSituacao = ({ situacao }: { situacao: VendaPagamento['situacao'] }) =>
  <span className={'selo p-' + situacao}>{SITUACOES[situacao]}</span>

/** Recebimentos de uma venda, com o formulário para receber o que falta. */
export function JanelaPagamento({ venda, fechar }: { venda: VendaPagamento; fechar: () => void }) {
  const { dono, recarregar, avisar } = useApp()
  // Mesmo código até dar certo: reenviar não recebe duas vezes.
  const id = useRef(crypto.randomUUID())
  const [val, setVal] = useState(paraCampo(venda.falta)), [forma, setForma] = useState('pix'), [data, setData] = useState(hoje())
  const [desfazendo, setDesfazendo] = useState(''), [erro, setErro] = useState('')
  const aberta = venda.falta > 0
  async function receber() {
    const v = valor(val)
    if (!(v > 0)) parar('Informe um valor maior que zero.')
    if (Math.round(v * 100) > Math.round(venda.falta * 100)) parar(`O valor passa do que falta receber (${brl(venda.falta)}).`)
    await rpc('receber_venda', { p_id: id.current, p_venda: venda.id, p_valor: v, p_forma: forma, p_data: dataIso(data) })
    avisar(`Recebimento de ${brl(v)} registrado`); fechar(); recarregar()
  }
  async function desfazer(r: Recebimento) {
    if (desfazendo !== r.id) return setDesfazendo(r.id)
    setErro('')
    try {
      await rpc('desfazer_recebimento', { p_id: r.id })
      // O que falta mudou: o formulário passa a sugerir o novo valor.
      setVal(paraCampo(venda.falta + Number(r.valor))); setDesfazendo(''); avisar('Recebimento desfeito'); await recarregar()
    } catch (e) { setErro(msgErro(e)) }
  }
  return <Janela titulo={aberta ? 'Receber' : 'Recebimentos'} botao="Receber" fechar={fechar} salvar={aberta ? receber : undefined}>
    <p>{venda.cliente && <>{venda.cliente}. </>}<SeloSituacao situacao={venda.situacao} /></p>
    <dl className="contas"><div><dt>Total da venda</dt><dd>{brl(venda.total)}</dd></div><div><dt>Recebido</dt><dd>{brl(venda.recebido)}</dd></div><div><dt>Falta receber</dt><dd>{brl(venda.falta)}</dd></div></dl>
    {venda.recebimentos.length ? <ul className="linhas">{venda.recebimentos.map(r => <li key={r.id} className={r.desfeito ? 'riscado' : undefined}>
      <div className="quem"><strong>{brl(r.valor)}, {PAGAMENTOS[r.forma]}</strong><small>{dataCurta(r.data)}, por {r.usuario_nome}{r.desfeito && `. Desfeito por ${r.desfeito_por_nome}`}</small></div>
      {dono && !r.desfeito && <div className="acoes"><button type="button" className="leve perigo-t" onClick={() => desfazer(r)}>{desfazendo === r.id ? 'Confirmar desfazer' : 'Desfazer'}</button></div>}</li>)}</ul>
      : <p className="dica">Nada foi recebido ainda.</p>}
    <p className="erro" role="alert">{erro}</p>
    {aberta && <div className="campos">
      <Campo label="Valor (R$)"><input inputMode="decimal" value={val} onChange={e => setVal(e.target.value)} /></Campo>
      <Campo label="Pagamento"><Formas valor={forma} mudar={setForma} /></Campo>
      <Campo label="Data"><input type="date" max={hoje()} value={data} onChange={e => setData(e.target.value)} /></Campo></div>}
  </Janela>
}
