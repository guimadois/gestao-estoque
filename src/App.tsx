import { useCallback, useEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { definirGrades, diasDeAtraso, ordem, paraCampo, porNome, sb, tudo, type Aviso, type Bolsa, type BolsaItem, type Cliente, type ContaCliente, type Encomenda, type Grade, type Loja, type Perfil, type Produto } from './lib'
import { AppCtx, type Item } from './ui'
import { Menu, useRecolhido, type Aba, type ItemMenu } from './Menu'
import { Entrar, NovaSenha } from './Entrar'
import { Estoque } from './Estoque'
import { Venda } from './Venda'
import { Condicionais } from './Condicionais'
import { Clientes } from './Clientes'
import { Avisos, comVolta } from './Avisos'
import { Movimentos, VISTAS_HISTORICO, type VistaHistorico } from './Movimentos'
import { Encomendas, Reposicao } from './Encomendas'
import { Relatorios } from './Relatorios'
import { Financeiro } from './Financeiro'
import { Gastos } from './Gastos'
import { Ajustes } from './Ajustes'

const PADRAO: Loja = { nome: 'Gestão de estoque', cor: '#2346c7', logo: null, whatsapp: null }

function textoSobre(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#181614' : '#ffffff'
}

export default function App() {
  const [sessao, setSessao] = useState<Session | null | undefined>()
  const [recuperar, setRecuperar] = useState(false)
  const [perfil, setPerfil] = useState<Perfil | null | undefined>()
  const [erroPerfil, setErroPerfil] = useState(false)
  const [loja, setLoja] = useState<Loja>(PADRAO)

  const recarregarLoja = useCallback(async () => {
    const { data } = await sb.from('loja').select('nome,cor,logo,whatsapp').single()
    if (data) setLoja(data)
  }, [])
  useEffect(() => {
    recarregarLoja()
    const { data } = sb.auth.onAuthStateChange((ev, s) => { if (ev === 'PASSWORD_RECOVERY') setRecuperar(true); setSessao(s) })
    return () => data.subscription.unsubscribe()
  }, [recarregarLoja])
  useEffect(() => {
    document.title = loja.nome
    document.documentElement.style.setProperty('--marca', loja.cor)
    document.documentElement.style.setProperty('--sobre', textoSobre(loja.cor))
  }, [loja])

  const uid = sessao?.user.id
  const lerPerfil = useCallback(async () => {
    if (!uid) { setPerfil(undefined); return }
    const { data, error } = await sb.from('perfis').select('id,nome,papel,ativo,trocar_senha').eq('id', uid).maybeSingle()
    setErroPerfil(!!error)
    if (!error) setPerfil(data)
  }, [uid])
  useEffect(() => { lerPerfil() }, [lerPerfil])

  if (sessao === undefined) return <div className="tela">Carregando…</div>
  if (!sessao) return <Entrar loja={loja} />
  if (recuperar) return <NovaSenha loja={loja} pronto={() => { setRecuperar(false); setPerfil(undefined); lerPerfil() }} />
  if (erroPerfil) return <div className="tela"><p>Não foi possível conectar. Verifique a internet.</p><button className="forte" onClick={lerPerfil}>Tentar de novo</button></div>
  if (perfil === undefined) return <div className="tela">Carregando…</div>
  if (perfil?.trocar_senha) return <NovaSenha loja={loja} primeira pronto={lerPerfil} />
  // Conta da vitrine (sem perfil): não entra no app.
  if (perfil === null) return (
    <div className="tela"><h1>Esta conta é de cliente</h1><p>O sistema da loja é só para a equipe. Suas compras e seus dados ficam em Minha conta, na vitrine.</p>
      <div className="linha"><button className="forte" onClick={() => { location.href = '/vitrine' }}>Ir para a vitrine</button><button onClick={() => sb.auth.signOut()}>Sair</button></div></div>
  )
  if (!perfil?.ativo) return (
    <div className="tela"><h1>Falta liberar seu acesso</h1><p>Sua conta foi criada. Peça para a pessoa dona da loja aprovar em Ajustes, na parte Equipe.</p>
      <div className="linha"><button className="forte" onClick={lerPerfil}>Já fui aprovado</button><button onClick={() => sb.auth.signOut()}>Sair</button></div></div>
  )
  return <Painel key={perfil.id} perfil={perfil} loja={loja} recarregarLoja={recarregarLoja} />
}

/** Contas da vitrine à espera de ligação com um cliente. */
async function contasSemVinculo() {
  const { data, error } = await sb.from('contas_cliente').select('*').is('cliente_id', null).order('criada_em')
  if (error) throw error
  return data as ContaCliente[]
}

function Painel({ perfil, loja, recarregarLoja }: { perfil: Perfil; loja: Loja; recarregarLoja: () => Promise<void> }) {
  // O admin tem todo o acesso do dono.
  const dono = perfil.papel === 'dono' || perfil.papel === 'admin', vende = perfil.papel !== 'leitor'
  const [aba, setAba] = useState<Aba>('estoque')
  const [recolhido, alternar] = useRecolhido()
  const [produtos, setProdutos] = useState<Produto[] | null>(null)
  const [encomendas, setEncomendas] = useState<Encomenda[]>([])
  const [bolsas, setBolsas] = useState<Bolsa[]>([])
  const [grades, setGrades] = useState<Grade[]>([])
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [avisos, setAvisos] = useState<Aviso[]>([])
  const [contasPendentes, setContasPendentes] = useState<ContaCliente[]>([])
  const [versao, setVersao] = useState(0)
  const [aviso, setAviso] = useState('')
  const [erro, setErro] = useState(false)
  const [carrinho, setCarrinho] = useState<Item[]>([])
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const pedido = useRef(0)

  const avisar = useCallback((m: string) => { setAviso(m); clearTimeout(timer.current); timer.current = setTimeout(() => setAviso(''), 3500) }, [])
  const recarregar = useCallback(async () => {
    const n = ++pedido.current
    try {
      const [ps, cs, es, bs, bi, gs, cl, av, ct] = await Promise.all([
        tudo<Produto>('produtos'),
        dono ? tudo<{ produto_id: string; custo: number; fornecedor: string }>('produto_custos', 'produto_id') : [],
        vende ? tudo<Encomenda>('encomendas') : [],
        vende ? tudo<Omit<Bolsa, 'itens'>>('bolsas') : [],
        vende ? tudo<BolsaItem>('bolsa_itens') : [],
        tudo<Grade>('grades'),
        vende ? tudo<Cliente>('clientes') : [],
        vende ? tudo<Aviso>('avisos') : [],
        vende ? contasSemVinculo() : [],
      ])
      if (n !== pedido.current) return
      // Antes de ordenar: a ordem dos tamanhos vem das grades.
      definirGrades(gs); setGrades([...gs].sort(porNome))
      const custos = new Map(cs.map(c => [c.produto_id, c]))
      setProdutos(ps.filter(p => !p.arquivado).map(p => ({ ...p, custo: custos.get(p.id)?.custo, fornecedor: custos.get(p.id)?.fornecedor })).sort(ordem))
      const itens = new Map<string, BolsaItem[]>()
      bi.forEach(i => itens.set(i.bolsa_id, [...(itens.get(i.bolsa_id) || []), i]))
      setBolsas(bs.map(b => ({ ...b, itens: itens.get(b.id) || [] })))
      setClientes(cl); setAvisos(av); setContasPendentes(ct); setEncomendas(es); setErro(false); setVersao(v => v + 1)
    } catch { if (n === pedido.current) setErro(true) }
  }, [dono, vende])

  useEffect(() => {
    recarregar()
    let t: ReturnType<typeof setTimeout>
    const depois = () => { clearTimeout(t); t = setTimeout(recarregar, 400) }
    const canal = sb.channel('estoque')
    for (const table of ['produtos', 'encomendas', 'movimentos', 'bolsas', 'bolsa_itens', 'grades', 'clientes', 'recebimentos', ...(vende ? ['avisos', 'contas_cliente'] : []), ...(dono ? ['eventos', 'gastos', 'categorias_gasto'] : [])]) canal.on('postgres_changes', { event: '*', schema: 'public', table }, depois)
    canal.subscribe()
    const voltar = () => { if (!document.hidden) depois() }
    document.addEventListener('visibilitychange', voltar)
    return () => { clearTimeout(t); sb.removeChannel(canal); document.removeEventListener('visibilitychange', voltar) }
  }, [recarregar, dono, vende])

  const vender = (p: Produto) => {
    setCarrinho(c => c.some(i => i.produto_id === p.id)
      ? c.map(i => i.produto_id === p.id ? { ...i, qtd: String((Number(i.qtd) || 0) + 1) } : i)
      : [...c, { produto_id: p.id, qtd: '1', preco: paraCampo(p.preco) }])
    avisar(`${[p.nome, p.cor, p.tamanho].filter(Boolean).join(', ')} na venda`)
  }
  const atrasadas = bolsas.filter(b => diasDeAtraso(b) > 0).length
  const voltaram = produtos ? comVolta(avisos, produtos).filter(g => g.voltou).length : 0
  const abertas = encomendas.filter(e => e.status !== 'recebido').length
  const itens: ItemMenu[] = [
    { aba: 'estoque', texto: 'Estoque', grupo: 'Dia a dia' },
    ...(vende ? [{ aba: 'venda', texto: 'Venda', grupo: 'Dia a dia', conta: carrinho.length } as ItemMenu] : []),
    { aba: 'movimentos', texto: 'Histórico', grupo: 'Dia a dia', sub: [{ aba: 'entradas', texto: 'Entradas' }, { aba: 'saidas', texto: 'Saídas' }, { aba: 'movimentos', texto: 'Consolidado' }] },
    ...(vende ? [{ aba: 'condicionais', texto: 'Condicionais', grupo: 'Dia a dia', conta: atrasadas } as ItemMenu] : []),
    ...(vende ? [{ aba: 'clientes', texto: 'Clientes', grupo: 'Dia a dia', conta: contasPendentes.length } as ItemMenu] : []),
    ...(vende ? [{ aba: 'avisos', texto: 'Avise-me', grupo: 'Dia a dia', conta: voltaram } as ItemMenu] : []),
    ...(vende ? [{ aba: 'encomendas', texto: 'Encomendas', grupo: 'Compras', conta: abertas } as ItemMenu] : []),
    { aba: 'reposicao', texto: 'Reposição', grupo: 'Compras' },
    { aba: 'relatorios', texto: 'Relatórios', grupo: 'Gestão' },
    ...(dono ? [{ aba: 'financeiro', texto: 'Financeiro', grupo: 'Gestão' } as ItemMenu] : []),
    ...(dono ? [{ aba: 'gastos', texto: 'Gastos', grupo: 'Gestão' } as ItemMenu] : []),
    { aba: 'ajustes', texto: dono ? 'Ajustes' : 'Conta', grupo: 'Gestão' },
  ]
  const ir = (a: Aba) => { setAba(a); window.scrollTo(0, 0) }
  return (
    <AppCtx.Provider value={{ perfil, loja, produtos: produtos || [], encomendas, bolsas, grades, clientes, avisos, contasPendentes, versao, dono, vende, recarregar, recarregarLoja, avisar, carrinho, setCarrinho, vender }}>
      <div className={recolhido ? 'recolhido' : undefined}>
      <Menu itens={itens} aba={aba} ir={ir} loja={loja} perfil={perfil} recolhido={recolhido} alternar={alternar} />
      <div className="conteudo">
      <main>
        {erro && <div className="faixa" role="alert">Não foi possível atualizar os dados. <button onClick={recarregar}>Tentar de novo</button></div>}
        {!produtos ? (!erro && <p>Carregando…</p>) : <>
          {aba === 'estoque' && <Estoque />}
          {aba === 'venda' && <Venda />}
          {VISTAS_HISTORICO.includes(aba as VistaHistorico) && <Movimentos vista={aba as VistaHistorico} ir={ir} />}
          {aba === 'condicionais' && <Condicionais />}
          {aba === 'clientes' && vende && <Clientes />}
          {aba === 'avisos' && vende && <Avisos />}
          {aba === 'encomendas' && <Encomendas />}
          {aba === 'reposicao' && <Reposicao />}
          {aba === 'relatorios' && <Relatorios />}
          {aba === 'financeiro' && dono && <Financeiro />}
          {aba === 'gastos' && dono && <Gastos />}
          {aba === 'ajustes' && <Ajustes />}
        </>}
      </main></div></div>
      <div className="aviso" role="status" aria-live="polite" data-on={!!aviso}>{aviso}</div>
    </AppCtx.Provider>
  )
}
