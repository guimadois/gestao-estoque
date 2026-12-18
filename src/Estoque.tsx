import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { brl, casa, compararTam, diaCurto, gerarSku, enviarFoto, hoje, baixarCsv, inteiro, paraCampo, pendente, rotulo, rpc, sb, situacao, SIT, valor, type Produto } from './lib'
import { Campo, EscolheTamanho, Foto, Janela, parar, Titulo, useApp, Vazio } from './ui'
import { MovimentoForm } from './Movimentos'

type Abrir = { id?: Produto; base?: Produto }
type Bloco = { chave: string; cor: string; qtds: Record<string, string>; fora: string[] }
const UNICO = 'unico'
const novoBloco = (cor: string): Bloco => ({ chave: crypto.randomUUID(), cor, qtds: {}, fora: [] })
const unicos = (a: string[]) => [...new Set(a.filter(Boolean))].sort((x, y) => x.localeCompare(y, 'pt-BR'))

export function Estoque() {
  const { produtos, bolsas, dono, vende, vender } = useApp()
  const [q, setQ] = useState(''), [marca, setMarca] = useState(''), [cat, setCat] = useState(''), [tam, setTam] = useState(''), [sit, setSit] = useState('')
  const [modo, setModo] = useState<'grade' | 'lista'>('grade')
  const [form, setForm] = useState<Abrir | null>(null)
  const [entrada, setEntrada] = useState<Produto | null>(null)
  const [maisFiltros, setMaisFiltros] = useState(false)
  const ativos = [marca, cat, tam, sit].filter(Boolean).length
  const lista = produtos.filter(p => casa(p, q) && (!marca || p.marca === marca) && (!cat || p.categoria === cat) && (!tam || p.tamanho === tam) && (!sit || situacao(p) === sit))
  const soma = (f: (p: Produto) => number) => lista.reduce((a, p) => a + f(p), 0)
  const comQuem = (p: Produto) => bolsas.flatMap(b => b.itens.filter(i => !b.fechada_em && i.produto_id === p.id && pendente(i) > 0)
    .map(i => `${pendente(i)} com ${b.cliente}, até ${diaCurto(b.prazo)}`))
  const filtro = (nome: string, v: string, set: (s: string) => void, ops: string[]) => ops.length > 0 &&
    <select aria-label={nome} value={v} onChange={e => set(e.target.value)}><option value="">{nome}</option>{ops.map(o => <option key={o}>{o}</option>)}</select>

  function csv() {
    const cab = ['SKU', 'Modelo', 'Marca', 'Cor', 'Tamanho', 'Categoria', 'Coleção', 'Quantidade', 'Em condicional', 'Mínimo', 'Preço', 'Local', ...(dono ? ['Custo', 'Fornecedor'] : [])]
    baixarCsv(`estoque-${hoje()}.csv`, cab, lista.map(p => [p.sku, p.nome, p.marca, p.cor, p.tamanho, p.categoria, p.colecao, p.qtd, p.em_condicional, p.minimo, p.preco, p.local, ...(dono ? [p.custo, p.fornecedor] : [])]))
  }

  // Abre a edição no primeiro tamanho da cor. Na janela dá para trocar o tamanho.
  const editarCor = (ps: Produto[], cor: string) => setForm({ id: ps.filter(p => p.cor === cor).sort((a, b) => compararTam(a.tamanho, b.tamanho))[0] })
  const grupos = new Map<string, Produto[]>()
  lista.forEach(p => { const k = p.nome + '|' + p.marca; grupos.set(k, [...(grupos.get(k) || []), p]) })
  const porCor = new Map<string, Produto[]>()
  lista.forEach(p => { const k = JSON.stringify([p.nome, p.marca, p.cor]); porCor.set(k, [...(porCor.get(k) || []), p]) })
  /** Uma peça na visão Lista: dados, quantidade, preço e botões. */
  const linha = (p: Produto, titulo: string, marca?: string) => { const s = situacao(p)
    return <>
      <div className="quem"><strong>{titulo}</strong><small>{p.sku}{marca && `, ${marca}`}{p.local && `, em ${p.local}`}</small>{p.em_condicional > 0 && <small>+{p.em_condicional} em condicional{vende && `: ${comQuem(p).join('; ')}`}</small>}</div>
      <div className="dado"><strong>{p.qtd}</strong><small className={'cor-' + s}>{SIT[s]}, mín. {p.minimo}</small></div>
      <div className="dado"><strong>{brl(p.preco)}</strong></div>
      <div className="acoes">{vende && <button className="forte" disabled={p.qtd <= 0} onClick={() => vender(p)}>Vender</button>}{dono && <><button onClick={() => setEntrada(p)}>Entrada</button><button onClick={() => setForm({ id: p })}>Editar</button></>}</div>
    </> }
  return <>
    <Titulo acoes={<><button onClick={csv} disabled={!lista.length}>Exportar planilha</button>
      {dono && <button className="forte" onClick={() => setForm({})}>Cadastrar peça</button>}</>}>Estoque</Titulo>
    {/* Valores do estoque (venda, custo, margem) ficam na aba Financeiro, longe do balcão. */}
    <dl className="contas numeros"><div><dt>Peças</dt><dd>{soma(p => p.qtd)}</dd></div><div><dt>Em condicional</dt><dd>{soma(p => p.em_condicional)}</dd></div>
      <div><dt>Estoque baixo</dt><dd>{lista.filter(p => situacao(p) === 'baixo').length}</dd></div><div><dt>Esgotadas</dt><dd>{lista.filter(p => situacao(p) === 'zerado').length}</dd></div></dl>
    <div className="filtros">
      <input type="search" aria-label="Buscar" placeholder="Buscar modelo, cor ou SKU" value={q} onChange={e => setQ(e.target.value)} />
      {/* No celular os filtros ficam atrás deste botão. No computador ficam sempre à vista. */}
      <button className="abre-filtros" aria-expanded={maisFiltros} aria-controls="mais-filtros" onClick={() => setMaisFiltros(!maisFiltros)}>Filtros ({ativos})</button>
      <div id="mais-filtros" className="mais-filtros" data-aberto={maisFiltros}>
      {filtro('Marca', marca, setMarca, unicos(produtos.map(p => p.marca)))}
      {filtro('Categoria', cat, setCat, unicos(produtos.map(p => p.categoria)))}
      {filtro('Tamanho', tam, setTam, [...new Set(produtos.map(p => p.tamanho).filter(Boolean))].sort(compararTam))}
      <select aria-label="Situação" value={sit} onChange={e => setSit(e.target.value)}><option value="">Situação</option>{Object.entries(SIT).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      </div>
      <div className="alterna" role="group" aria-label="Forma de ver">{(['grade', 'lista'] as const).map(m => <button key={m} aria-pressed={modo === m} onClick={() => setModo(m)}>{m === 'grade' ? 'Grade' : 'Lista'}</button>)}</div>
    </div>
    {!produtos.length ? <Vazio>Nenhuma peça cadastrada.{dono && <button className="forte" onClick={() => setForm({})}>Cadastrar a primeira</button>}</Vazio>
      : !lista.length ? <Vazio>Nenhuma peça com esses filtros.</Vazio>
      : modo === 'grade' ? <>
        {vende && <p className="dica">{dono ? 'Número põe na venda. Lápis edita.' : 'Toque no número para pôr na venda.'}</p>}
        <div className="modelos">{[...grupos.values()].map(ps => {
          const tams = [...new Set(ps.map(p => p.tamanho))].sort(compararTam), cores = [...new Set(ps.map(p => p.cor))]
          const precos = ps.map(p => p.preco), menor = Math.min(...precos), maior = Math.max(...precos)
          return <section className="modelo" key={ps[0].id}>
            <header><Foto foto={ps.find(p => p.foto)?.foto || null} /><div><h2>{ps[0].nome}</h2><p>{ps[0].marca}</p><p><strong>{ps.reduce((a, p) => a + p.qtd, 0)}</strong> peças, {menor === maior ? brl(menor) : `${brl(menor)} a ${brl(maior)}`}</p></div></header>
            <div className="rola"><table className="grade"><thead><tr><td />{tams.map(t => <th key={t} scope="col">{t || 'Único'}</th>)}</tr></thead>
              <tbody>{cores.map(cor => <tr key={cor}><th scope="row">{dono ? <div className="cor">
                <button className="leve" onClick={() => editarCor(ps, cor)}>{cor || 'Sem cor'}</button>
                <button className="lapis" aria-label={`Editar ${ps[0].nome}, ${cor || 'sem cor'}`} title="Editar" onClick={() => editarCor(ps, cor)}><Pencil aria-hidden="true" /></button></div> : cor || 'Sem cor'}</th>
                {tams.map(t => { const p = ps.find(x => x.cor === cor && x.tamanho === t)
                  if (!p) return <td key={t} className="sem">–</td>
                  const s = situacao(p), dica = `${rotulo(p)}: ${p.qtd} em estoque, ${SIT[s].toLowerCase()}`
                  return <td key={t}>{vende ? <button className={'tag ' + s} disabled={p.qtd <= 0} aria-label={`Vender ${dica}`} title={dica} onClick={() => vender(p)}>{p.qtd}</button> : <span className={'tag ' + s} title={dica}>{p.qtd}</span>}{p.em_condicional > 0 && <small className="fora">+{p.em_condicional} fora</small>}</td> })}</tr>)}</tbody></table></div>
            {ps.some(p => p.em_condicional > 0) && <div className="condicional"><strong>Em condicional</strong>{ps.filter(p => p.em_condicional > 0).map(p => <small key={p.id}>{[p.cor, p.tamanho].filter(Boolean).join(', ') || p.nome}: {vende ? comQuem(p).join('; ') : p.em_condicional}</small>)}</div>}
          </section> })}</div></>
      : <ul className="linhas">{[...porCor].map(([chave, ps]) => {
          const nome = `${ps[0].nome}, ${ps[0].cor || 'Sem cor'}`, foto = ps.find(p => p.foto)?.foto || null
          // Tamanho único não tem o que abrir: a peça aparece direto.
          if (ps.every(p => !p.tamanho)) return ps.map(p => <li key={p.id}><Foto foto={p.foto} p />{linha(p, nome, p.marca)}</li>)
          const total = ps.reduce((a, p) => a + p.qtd, 0)
          const zerados = ps.filter(p => situacao(p) === 'zerado').length, baixos = ps.filter(p => situacao(p) === 'baixo').length
          // Filtro de tamanho, ou busca que só casa por causa do SKU, já abre a linha.
          const aberta = !!tam || ps.some(p => !casa({ ...p, sku: '' }, q))
          return <li key={chave} className="agrupado"><details open={aberta}>
            <summary><Foto foto={foto} p />
              <span className="quem"><strong>{nome}</strong><small>{ps[0].marca}</small></span>
              <span className="dado"><strong>{total} {total === 1 ? 'peça' : 'peças'}</strong>
                <small className={'cor-' + (zerados ? 'zerado' : baixos ? 'baixo' : 'ok')}>{zerados ? `${zerados} ${zerados === 1 ? 'esgotado' : 'esgotados'}` : baixos ? `${baixos} abaixo do mínimo` : SIT.ok}</small></span></summary>
            <ul>{[...ps].sort((a, b) => compararTam(a.tamanho, b.tamanho)).map(p => <li key={p.id}>{linha(p, p.tamanho || 'Único')}</li>)}</ul>
          </details></li> })}</ul>}
    {form && <PecaForm key={(form.id?.id || '') + (form.base?.id || '')} peca={form.id} base={form.base} fechar={() => setForm(null)} abrir={p => setForm(p)} />}
    {entrada && <MovimentoForm tipo="entrada" peca={entrada.id} fechar={() => setEntrada(null)} />}
  </>
}

function PecaForm({ peca, base, fechar, abrir }: { peca?: Produto; base?: Produto; fechar: () => void; abrir: (f: Abrir) => void }) {
  const { produtos, grades, recarregar, avisar } = useApp()
  const o = peca || base
  const [inicio] = useState(() => ({
    nome: o?.nome || '', marca: o?.marca || '', categoria: o?.categoria || '', colecao: o?.colecao || '', local: o?.local || '', fornecedor: o?.fornecedor || '',
    minimo: String(o?.minimo ?? 2), custo: paraCampo(o?.custo), preco: paraCampo(o?.preco),
    cor: peca?.cor || '', tamanho: peca?.tamanho || '', sku: peca?.sku || '',
  }))
  const [f, setF] = useState(inicio)
  const [tams, setTams] = useState<string[]>([])
  // Começa na última grade usada: quem cadastra calçados costuma cadastrar vários seguidos.
  // '' = ainda não escolheu, UNICO = peça sem tamanho.
  const [gradeId, setGradeId] = useState(() => { const g = localStorage.getItem('grade'); return g === UNICO || grades.some(x => x.id === g) ? g! : '' })
  const grade = grades.find(g => g.id === gradeId)
  function escolherGrade(id: string) { setGradeId(id); setTams([]); localStorage.setItem('grade', id) }
  /** Com um tamanho marcado, tocar em outro marca a faixa entre os dois. Depois, cada toque marca ou tira um. */
  function tocar(t: string) {
    if (!grade) return
    if (tams.includes(t)) return setTams(tams.filter(x => x !== t))
    if (tams.length !== 1) return setTams([...tams, t])
    const [a, b] = [grade.tamanhos.indexOf(tams[0]), grade.tamanhos.indexOf(t)].sort((x, y) => x - y)
    setTams(grade.tamanhos.slice(a, b + 1))
  }
  // Cada bloco é uma cor com a quantidade de cada tamanho. Cor em branco vale como "sem cor".
  const [blocos, setBlocos] = useState<Bloco[]>(() => [novoBloco('')])
  const [todas, setTodas] = useState('')
  const ordenados = grade ? grade.tamanhos.filter(t => tams.includes(t)) : []
  const colunas = gradeId === UNICO ? [''] : ordenados
  const mudarBloco = (k: string, m: Partial<Bloco>) => setBlocos(bs => bs.map(b => b.chave === k ? { ...b, ...m } : b))
  const variacoes = blocos.flatMap(b => colunas.filter(t => !b.fora.includes(t)).map(t => ({ cor: b.cor.trim(), tamanho: t, qtd: b.qtds[t] || '' })))
  const pecas = variacoes.reduce((a, v) => a + (inteiro(v.qtd || '0') || 0), 0)
  const [foto, setFoto] = useState<string | null>(o?.foto || null)
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [naCor, setNaCor] = useState(true)
  const [naVitrine, setNaVitrine] = useState(o?.na_vitrine ?? false)
  const [excluir, setExcluir] = useState(false)
  const campo = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) })
  // Os tamanhos desta mesma cor, para trocar sem fechar a janela.
  const irmas = peca ? produtos.filter(p => p.nome === peca.nome && p.marca === peca.marca && p.cor === peca.cor).sort((a, b) => compararTam(a.tamanho, b.tamanho)) : []
  const mudou = arquivo !== null || naVitrine !== (o?.na_vitrine ?? false) || foto !== (o?.foto || null) || (Object.keys(inicio) as (keyof typeof f)[]).some(k => f[k] !== inicio[k])
  function trocarTam(id: string) {
    const p = irmas.find(x => x.id === id)
    if (!p || p.id === peca?.id) return
    if (mudou && !confirm('As mudanças desta peça ainda não foram salvas. Trocar de tamanho e descartar as mudanças?')) return
    abrir({ id: p })
  }
  const [novoTam, setNovoTam] = useState(false)
  function abrirNovoTam() {
    // Salvar o tamanho novo fecha as duas janelas: o que não foi salvo aqui se perde.
    if (mudou && !confirm('As mudanças desta peça ainda não foram salvas. Adicionar um tamanho e descartar as mudanças?')) return
    setNovoTam(true)
  }
  const n = variacoes.length
  const lucro = valor(f.preco) - valor(f.custo)

  async function salvar() {
    if (!f.nome.trim()) parar('Informe o nome do modelo.')
    const minimo = inteiro(f.minimo), custo = valor(f.custo), preco = valor(f.preco)
    if (Number.isNaN(minimo)) parar('O estoque mínimo precisa ser um número inteiro.')
    if ([custo, preco].some(Number.isNaN)) parar('Confira o custo e o preço. Exemplo: 89,90')
    if (peca && !f.sku.trim()) parar('Informe o SKU.')
    if (!peca && !gradeId) parar('Escolha a grade de tamanho. Para peça de tamanho único, escolha "Sem tamanho".')
    if (!peca && grade && !tams.length) parar('Marque ao menos um tamanho da grade.')
    if (!peca) {
      const nomes = blocos.map(b => b.cor.trim().toLowerCase())
      if (nomes.some((c, i) => nomes.indexOf(c) !== i)) parar('Há duas cores com o mesmo nome. Junte as quantidades num bloco só.')
      if (!n) parar('Deixe ao menos um tamanho em alguma cor.')
      if (variacoes.some(v => Number.isNaN(inteiro(v.qtd || '0')))) parar('As quantidades precisam ser números inteiros.')
    }
    const nova = arquivo ? await enviarFoto(arquivo) : foto
    const dados = { ...f, minimo, custo, preco, foto: nova || '', na_vitrine: naVitrine }
    try {
      if (peca) await rpc('editar_produto', { p_id: peca.id, p_dados: dados, p_foto_na_cor: naCor && (nova || '') !== (peca.foto || '') })
      else {
        const usados = new Set(produtos.map(p => p.sku))
        const vs = variacoes.map(v => ({ ...v, qtd: inteiro(v.qtd || '0'), sku: gerarSku(f.nome, v.cor, v.tamanho, usados) }))
        await rpc('cadastrar_produtos', { p_dados: dados, p_variacoes: vs })
      }
    } catch (e) { if (arquivo && nova) sb.storage.from('fotos').remove([nova]); throw e }
    avisar(peca ? 'Peça salva' : n > 1 ? `${n} variações cadastradas` : 'Peça cadastrada')
    fechar(); recarregar()
  }
  if (excluir && peca) return <Janela key="x" titulo="Excluir peça" botao="Excluir peça" perigo fechar={() => setExcluir(false)} salvar={async () => { await rpc('excluir_produto', { p_id: peca.id }); avisar('Peça excluída'); fechar(); recarregar() }}>
    <p>{rotulo(peca)} sai do estoque{peca.qtd > 0 && <> com <strong>{peca.qtd}</strong> unidades</>}. O histórico continua guardado.</p></Janela>
  if (novoTam && peca) return <NovoTamanho key="t" peca={peca} existentes={irmas.map(p => p.tamanho)} voltar={() => setNovoTam(false)} fechar={fechar} />
  return <Janela titulo={peca ? 'Editar peça' : base ? `Nova variação de ${base.nome}` : 'Cadastrar peça'} fechar={fechar} salvar={salvar} botao={peca ? 'Salvar peça' : 'Cadastrar peça'}
    extra={peca && <><button type="button" className="leve perigo-t" onClick={() => setExcluir(true)}>Excluir</button><button type="button" className="leve" onClick={abrirNovoTam}>Novo tamanho</button><button type="button" className="leve" onClick={() => abrir({ base: peca })}>Nova variação</button></>}>
    {irmas.length > 1 && <Campo label="Tamanho em edição"><select value={peca!.id} onChange={e => trocarTam(e.target.value)}>
      {irmas.map(p => <option key={p.id} value={p.id}>{p.tamanho || 'Sem tamanho'}{p.sku && ` (${p.sku})`}</option>)}</select></Campo>}
    <div className="campos">
      <Campo label="Modelo"><input {...campo('nome')} maxLength={120} placeholder="Legging cós alto" /></Campo>
      <Campo label="Marca"><input {...campo('marca')} maxLength={60} list="marcas" /></Campo>
      <Campo label="Categoria"><input {...campo('categoria')} maxLength={60} list="cats" /></Campo>
      <Campo label="Coleção"><input {...campo('colecao')} maxLength={60} /></Campo>
      <datalist id="marcas">{unicos(produtos.map(p => p.marca)).map(m => <option key={m} value={m} />)}</datalist>
      <datalist id="cats">{unicos(produtos.map(p => p.categoria)).map(m => <option key={m} value={m} />)}</datalist>
      {peca ? <>
        <Campo label="Cor"><input {...campo('cor')} maxLength={40} /></Campo>
        <Campo label="Tamanho"><EscolheTamanho valor={f.tamanho} mudar={t => setF({ ...f, tamanho: t })} /></Campo>
        <Campo label="SKU"><input {...campo('sku')} maxLength={60} /></Campo>
      </> : <>
        <Campo label="Grade de tamanho" largo><select value={gradeId} onChange={e => escolherGrade(e.target.value)}>{!gradeId && <option value="">Escolha a grade</option>}{grades.map(g => <option key={g.id} value={g.id}>{g.nome}</option>)}<option value={UNICO}>Sem tamanho (peça de tamanho único)</option></select></Campo>
        {grade && <fieldset className="largo"><legend>Tamanhos</legend><div className="chips">{grade.tamanhos.map(t => <label key={t}><input type="checkbox" checked={tams.includes(t)} onChange={() => tocar(t)} /><span>{t}</span></label>)}</div>
          <p className="dica">Toque no primeiro e no último para marcar a faixa. Toque de novo para tirar um tamanho.</p></fieldset>}
        <fieldset className="largo"><legend>Cores e quantidades</legend>
          <datalist id="cores">{unicos(produtos.map(p => p.cor)).map(c => <option key={c} value={c} />)}</datalist>
          <div className="blocos">{blocos.map((b, i) => <div className="bloco" key={b.chave}>
            <div className="linha"><Campo label={`Cor ${i + 1}`}><input value={b.cor} maxLength={40} list="cores" placeholder={i ? 'Penélope' : 'Branco (ou em branco: sem cor)'} onChange={e => mudarBloco(b.chave, { cor: e.target.value })} /></Campo>
              {blocos.length > 1 && <button type="button" className="leve perigo-t" onClick={() => setBlocos(blocos.filter(x => x.chave !== b.chave))}>Remover cor</button>}</div>
            {!colunas.length ? <p className="dica">{gradeId ? 'Marque os tamanhos acima para informar a quantidade de cada um.' : 'Escolha a grade de tamanho acima para informar a quantidade de cada tamanho.'}</p>
            : <div className="qtds">{colunas.map(t => b.fora.includes(t)
              ? <button key={t} type="button" className="leve volta" aria-label={`Voltar o tamanho ${t} em ${b.cor || 'sem cor'}`} onClick={() => mudarBloco(b.chave, { fora: b.fora.filter(x => x !== t) })}>+ {t}</button>
              : <div key={t} className="cel"><label><span>{t || 'Quantidade'}</span><input inputMode="numeric" value={b.qtds[t] || ''} placeholder="0" onChange={e => mudarBloco(b.chave, { qtds: { ...b.qtds, [t]: e.target.value } })} /></label>
                {t && <button type="button" className="leve" aria-label={`Sem o tamanho ${t} em ${b.cor || 'sem cor'}`} onClick={() => mudarBloco(b.chave, { fora: [...b.fora, t] })}>sem</button>}</div>)}</div>}
          </div>)}</div>
          <div className="linha"><button type="button" onClick={() => setBlocos([...blocos, novoBloco('')])}>+ Adicionar cor</button>
            <span className="vao" /><input className="curto" aria-label="Quantidade para todas" inputMode="numeric" placeholder="Qtd." value={todas} onChange={e => setTodas(e.target.value)} />
            <button type="button" disabled={!todas.trim()} onClick={() => { setBlocos(blocos.map(b => ({ ...b, qtds: Object.fromEntries(colunas.map(t => [t, todas.trim()])) }))); setTodas('') }}>Preencher todas</button></div>
        </fieldset>
      </>}
      <Campo label="Estoque mínimo (0 não repõe)"><input {...campo('minimo')} inputMode="numeric" /></Campo>
      <Campo label="Custo (R$)"><input {...campo('custo')} inputMode="decimal" /></Campo>
      <Campo label="Preço de venda (R$)"><input {...campo('preco')} inputMode="decimal" /></Campo>
      <Campo label="Lugar na loja"><input {...campo('local')} maxLength={60} placeholder="Arara 3" /></Campo>
      <Campo label="Fornecedor"><input {...campo('fornecedor')} maxLength={80} /></Campo>
      <Campo label="Foto" largo><input type="file" accept="image/*" onChange={e => setArquivo(e.target.files?.[0] || null)} /></Campo>
      {foto && !arquivo && <div className="largo linha"><Foto foto={foto} p /><button type="button" onClick={() => setFoto(null)}>Remover foto</button></div>}
      <label className="largo check"><input type="checkbox" checked={naVitrine} onChange={e => setNaVitrine(e.target.checked)} /> Mostrar na vitrine pública{peca && ' (vale para todos os tamanhos desta cor)'}. Só aparece com foto.</label>
      {peca && <label className="largo check"><input type="checkbox" checked={naCor} onChange={e => setNaCor(e.target.checked)} /> Usar a mudança de foto em todos os tamanhos desta cor</label>}
    </div>
    <p className="dica">{!peca && `Serão criadas ${n} ${n === 1 ? 'variação' : 'variações'}, ${pecas} ${pecas === 1 ? 'peça' : 'peças'}. `}{!Number.isNaN(lucro) && `Lucro por peça: ${brl(lucro)}`}</p>
  </Janela>
}

/** Mais um tamanho de uma peça que já existe: herda os dados salvos dela e ganha SKU próprio. */
function NovoTamanho({ peca, existentes, voltar, fechar }: { peca: Produto; existentes: string[]; voltar: () => void; fechar: () => void }) {
  const { produtos, recarregar, avisar } = useApp()
  const [tam, setTam] = useState(''), [qtd, setQtd] = useState('')
  async function salvar() {
    if (!tam) parar('Escolha o tamanho.')
    if (!(inteiro(qtd) > 0)) parar('Informe a quantidade: um número inteiro maior que zero.')
    const { nome, marca, categoria, colecao, cor, minimo, preco, custo, fornecedor, local, foto, na_vitrine } = peca
    const sku = gerarSku(nome, cor, tam, new Set(produtos.map(p => p.sku)))
    // Tamanho repetido é recusado pelo índice único do banco.
    await rpc('cadastrar_produtos', { p_dados: { nome, marca, categoria, colecao, minimo, preco, custo, fornecedor, local, foto: foto || '', na_vitrine },
      p_variacoes: [{ cor, tamanho: tam, sku, qtd: inteiro(qtd) }] })
    avisar('Tamanho adicionado'); fechar(); recarregar()
  }
  return <Janela titulo="Novo tamanho" botao="Adicionar tamanho" fechar={voltar} salvar={salvar}>
    <p>{[peca.nome, peca.marca, peca.cor].filter(Boolean).join(', ')}. Já cadastrados: {existentes.map(t => t || 'Sem tamanho').join(', ')}.</p>
    <div className="campos">
      <Campo label="Tamanho"><EscolheTamanho valor={tam} mudar={setTam} /></Campo>
      <Campo label="Quantidade"><input value={qtd} onChange={e => setQtd(e.target.value)} inputMode="numeric" /></Campo>
    </div>
  </Janela>
}
