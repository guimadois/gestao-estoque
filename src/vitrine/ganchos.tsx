import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Bell } from 'lucide-react'
import { sb } from '../lib'
import { rotuloTamanho, type Peca } from './dados'
import { MinhaContaPainel, useConta } from './Conta'

// Pontos de extensão da vitrine. Cada issue futura troca o corpo de um destes componentes.

/** Issue "Avise-me": aparece na página da peça quando há tamanhos esgotados. */
export function AviseMe({ peca, tamanhos }: { peca: Peca; tamanhos: string[] }) {
  const id = useId(), titulo = useRef<HTMLHeadingElement>(null)
  const [aberto, setAberto] = useState(false), [tam, setTam] = useState(tamanhos[0] ?? ''), [nome, setNome] = useState('')
  const [tel, setTel] = useState(''), [ok, setOk] = useState(false), [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false)
  const [enviado, setEnviado] = useState<string | null>(null)
  const { conta } = useConta()
  // Com a cliente logada, nome e telefone já vêm preenchidos (ela pode trocar).
  useEffect(() => { if (conta) { setNome(n => n || conta.nome); setTel(t => t || conta.telefone || '') } }, [conta])
  // Outra peça ou outra cor: o formulário recomeça (nome e telefone ficam, para pedir vários tamanhos).
  useEffect(() => { setAberto(false); setEnviado(null); setErro(''); setTam(tamanhos[0] ?? '') }, [peca.slug]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (aberto) titulo.current?.focus() }, [aberto])
  if (!tamanhos.length) return null
  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (ocupado) return
    if (nome.trim().length < 2) return setErro('Informe seu nome.')
    if (!/^\d{10,11}$/.test(tel.replace(/\D/g, ''))) return setErro('Informe um WhatsApp válido, com DDD.')
    if (!ok) return setErro('Para pedir o aviso, aceite o uso do seu contato.')
    setErro(''); setOcupado(true)
    const { error } = await sb.rpc('pedir_aviso', { p_nome_peca: peca.nome, p_marca: peca.marca, p_cor: peca.cor, p_tamanho: tam, p_cliente_nome: nome, p_telefone: tel, p_consentimento: ok })
    setOcupado(false)
    // Mensagens do banco são escritas para a cliente; qualquer outro erro (rede, servidor) vira texto genérico.
    if (error) return setErro(error.code === 'P0001' ? error.message : 'Não foi possível enviar agora. Tente de novo em instantes.')
    setEnviado(tam); setAberto(false); setOk(false)
  }
  return <section className="vt-avise" aria-labelledby={id}>
    <h2 id={id} ref={titulo} tabIndex={-1}>{tamanhos.length === 1 ? `Tamanho ${rotuloTamanho(tamanhos[0])} esgotado` : 'Tamanhos esgotados'}</h2>
    <div role="status">{enviado !== null && <p className="vt-ok">Pronto! Pedimos à loja que avise você pelo WhatsApp quando o tamanho {rotuloTamanho(enviado)} voltar.</p>}</div>
    {!aberto ? <button type="button" className="cheio" aria-expanded="false" onClick={() => { setAberto(true); setEnviado(null) }}><Bell aria-hidden="true" /> Avise-me quando estiver disponível</button>
      : <form onSubmit={enviar} noValidate className="vt-avise-form">
        {tamanhos.length > 1 && <label className="vt-campo"><span>Tamanho</span>
          <select value={tam} onChange={e => setTam(e.target.value)}>{tamanhos.map(t => <option key={t} value={t}>{rotuloTamanho(t)}</option>)}</select></label>}
        <label className="vt-campo"><span>Seu nome</span><input value={nome} onChange={e => setNome(e.target.value)} autoComplete="name" maxLength={80} required /></label>
        <label className="vt-campo"><span>Seu WhatsApp, com DDD</span><input value={tel} onChange={e => setTel(e.target.value)} type="tel" inputMode="tel" autoComplete="tel" placeholder="(11) 91234-5678" maxLength={20} required /></label>
        <label className="vt-consente"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} />
          <span>Autorizo a loja a usar meu nome e WhatsApp só para me avisar sobre esta peça. Posso pedir a exclusão a qualquer momento.</span></label>
        <p className="erro" role="alert">{erro}</p>
        <div className="vt-acoes"><button className="forte" disabled={ocupado}>{ocupado ? 'Enviando…' : 'Pedir aviso'}</button><button type="button" disabled={ocupado} onClick={() => { setAberto(false); setErro('') }}>Cancelar</button></div>
      </form>}
  </section>
}

/** Issue "Minha conta": link no cabeçalho, ao lado do carrinho. */
export function MinhaConta() { return <MinhaContaPainel /> }
