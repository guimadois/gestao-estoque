import { useCallback, useEffect, useRef, useState } from 'react'
import { enviarFoto, msgErro, rpc, sb } from './lib'
import { Foto, Campo, Janela, parar, useApp } from './ui'
import type { Banner } from './vitrine/dados'

type Linha = Banner & { ativo: boolean; ordem: number }
const DESTINOS = { todas: 'Todas as peças', categoria: 'Uma categoria', colecao: 'Uma coleção' }

/** Cadastro dos banners rotativos da vitrine. Só o dono vê (Ajustes). */
export function Banners() {
  const { avisar } = useApp()
  const [lista, setLista] = useState<Linha[] | null>(null), [erro, setErro] = useState('')
  const [form, setForm] = useState<Linha | 'novo' | null>(null)
  const ler = useCallback(async () => {
    const { data, error } = await sb.from('banners').select('*').order('ordem').order('id')
    if (error) setErro('Não foi possível carregar os banners.'); else { setLista(data as Linha[]); setErro('') }
  }, [])
  useEffect(() => { ler() }, [ler])
  async function agir(f: () => Promise<unknown>) { try { await f(); await ler(); setErro('') } catch (e) { setErro(msgErro(e)) } }
  const mover = (i: number, d: number) => { const ids = lista!.map(b => b.id); [ids[i], ids[i + d]] = [ids[i + d], ids[i]]; return agir(() => rpc('ordenar_banners', { p_ids: ids })) }
  const salvar = (b: Linha, ativo: boolean) => agir(() => rpc('salvar_banner', { p_id: b.id, p_dados: { ...b, ativo } }))
  return <section><h2>Banners da vitrine</h2><p className="dica">Passam no topo da vitrine, na ordem desta lista. Só os ativos aparecem; um banner só fica parado.</p>
    <p className="erro" role="alert">{erro}</p>
    {!lista ? !erro && <p role="status">Carregando…</p> : lista.length > 0 && <ul className="linhas">{lista.map((b, i) => <li key={b.id}>
      <Foto foto={b.foto} p /><div className="quem"><strong>{b.titulo}</strong><small>{b.ativo ? 'Ativo' : 'Desativado'} · {DESTINOS[b.destino_tipo]}{b.destino_valor && `: ${b.destino_valor}`}</small></div>
      <button className="leve" aria-label={`Mover ${b.titulo} para antes`} disabled={i === 0} onClick={() => mover(i, -1)}>‹</button>
      <button className="leve" aria-label={`Mover ${b.titulo} para depois`} disabled={i === lista.length - 1} onClick={() => mover(i, 1)}>›</button>
      <button onClick={() => salvar(b, !b.ativo)}>{b.ativo ? 'Desativar' : 'Ativar'}</button>
      <button onClick={() => setForm(b)}>Editar</button></li>)}</ul>}
    <button onClick={() => setForm('novo')}>Novo banner</button>
    {form && <BannerForm banner={form === 'novo' ? undefined : form} fechar={() => setForm(null)} depois={() => { avisar('Banner salvo'); ler() }} />}</section>
}

function BannerForm({ banner, fechar, depois }: { banner?: Linha; fechar: () => void; depois: () => void }) {
  const { produtos } = useApp()
  const id = useRef(banner?.id || crypto.randomUUID())
  const [titulo, setTitulo] = useState(banner?.titulo || ''), [sub, setSub] = useState(banner?.subtitulo || ''), [botao, setBotao] = useState(banner?.botao || '')
  const [tipo, setTipo] = useState<Banner['destino_tipo']>(banner?.destino_tipo || 'todas'), [valor, setValor] = useState(banner?.destino_valor || '')
  const [ativo, setAtivo] = useState(banner?.ativo ?? true), [arq, setArq] = useState<File | null>(null)
  const opcoes = [...new Set(produtos.map(p => tipo === 'colecao' ? p.colecao : p.categoria).filter(Boolean).concat(tipo === banner?.destino_tipo && valor ? [valor] : []))].sort((a, b) => a.localeCompare(b, 'pt-BR'))
  async function gravar() {
    if (!titulo.trim()) parar('Dê um título para o banner.')
    if (!arq && !banner) parar('Escolha a foto do banner.')
    if (tipo !== 'todas' && !valor) parar(tipo === 'colecao' ? 'Escolha a coleção do botão.' : 'Escolha a categoria do botão.')
    const foto = arq ? await enviarFoto(arq) : banner!.foto
    await rpc('salvar_banner', { p_id: id.current, p_dados: { foto, titulo, subtitulo: sub, botao, destino_tipo: tipo, destino_valor: tipo === 'todas' ? '' : valor, ativo } })
    fechar(); depois()
  }
  return <Janela titulo={banner ? 'Editar banner' : 'Novo banner'} botao="Salvar banner" fechar={fechar} salvar={gravar}>
    <div className="campos">
      <Campo label="Título" largo><input value={titulo} maxLength={60} placeholder="Coleção verão" onChange={e => setTitulo(e.target.value)} /></Campo>
      <Campo label="Subtítulo (opcional)" largo><input value={sub} maxLength={140} onChange={e => setSub(e.target.value)} /></Campo>
      <Campo label="Texto do botão (vazio: sem botão)"><input value={botao} maxLength={30} placeholder="Ver peças" onChange={e => setBotao(e.target.value)} /></Campo>
      <Campo label="O botão leva para"><select value={tipo} onChange={e => { setTipo(e.target.value as Banner['destino_tipo']); setValor('') }}>
        {Object.entries(DESTINOS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Campo>
      {tipo !== 'todas' && <Campo label={tipo === 'colecao' ? 'Coleção' : 'Categoria'}><select value={valor} onChange={e => setValor(e.target.value)}>
        <option value="">Escolha…</option>{opcoes.map(o => <option key={o} value={o}>{o}</option>)}</select></Campo>}
      <Campo label={banner ? 'Trocar a foto' : 'Foto'} largo><input type="file" accept="image/*" onChange={e => setArq(e.target.files?.[0] || null)} /></Campo>
      <p className="dica largo">A foto fica à direita. Prefira imagens largas, com o assunto no lado direito.</p>
      <label className="largo"><input type="checkbox" checked={ativo} onChange={e => setAtivo(e.target.checked)} /> Ativo (aparece na vitrine)</label>
    </div></Janela>
}
