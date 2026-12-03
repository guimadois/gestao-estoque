// Ambiente de testes só neste computador. Nunca usa o banco da loja.
//   npm run local:ligar     liga o banco
//   npm run local:dados     apaga o banco local e recria com dados fictícios
//   npm run local           abre o app ligado ao banco local
//   npm run local:desligar  desliga o banco e guarda os dados
import { spawnSync } from 'node:child_process'
import { randomUUID as uuid } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import pg from 'pg'

const REDE = 'gestao-estoque-local'
const CLI = ['-y', 'supabase@2.122.1', '--network-id', REDE]
const FORA = 'studio,imgproxy,edge-runtime,logflare,vector,mailpit,postgres-meta,supavisor'
const SENHA = 'teste-local-123' // só existe no banco local
const CONTAS = [['dono', 'Ana Dono'], ['vendedor', 'Bia Vendedora'], ['leitor', 'Caio Leitura'], ['pendente', 'Duda Pendente']]

function rodar(cmd, args, opcoes = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opcoes })
  if (r.error) throw r.error
  if (r.status) process.exit(r.status)
  return r
}
function endereco() {
  const r = spawnSync('npx', [...CLI, 'status', '-o', 'json'], { encoding: 'utf8' })
  if (r.status) { console.error('O banco local está desligado. Rode: npm run local:ligar'); process.exit(1) }
  const s = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')))
  for (const u of [s.API_URL, s.DB_URL]) if (!['127.0.0.1', 'localhost'].includes(new URL(u).hostname)) throw new Error('Só roda em banco local.')
  return s
}

function ligar() {
  // Sem esta rede, o Supabase local abriria as portas para outros aparelhos do Wi-Fi.
  if (spawnSync('docker', ['network', 'inspect', REDE]).status) rodar('docker', ['network', 'create', '-o', 'com.docker.network.bridge.host_binding_ipv4=127.0.0.1', REDE])
  rodar('npx', [...CLI, 'start', '-x', FORA], { stdio: ['inherit', 'ignore', 'inherit'] })
}

async function dados() {
  endereco()
  rodar('npx', [...CLI, 'db', 'reset', '--local'])
  const s = endereco()
  const sb = createClient(s.API_URL, s.ANON_KEY, { auth: { persistSession: false } })
  const ok = ({ data, error }) => { if (error) throw error; return data }
  const rpc = async (nome, args) => ok(await sb.rpc(nome, args))
  const banco = new pg.Client({ connectionString: s.DB_URL })
  await banco.connect()
  try {
    for (const [papel, nome] of CONTAS) {
      ok(await sb.auth.signUp({ email: `${papel}@teste.local`, password: SENHA, options: { data: { nome } } }))
      if (papel === 'dono') await banco.query('select privado.tornar_dono($1)', ['dono@teste.local'])
      else if (papel !== 'pendente') await banco.query('update public.perfis set papel = $1, ativo = true where nome = $2', [papel, nome])
    }
    const entrar = async papel => ok(await sb.auth.signInWithPassword({ email: `${papel}@teste.local`, password: SENHA }))
    const dia = n => new Date(Date.now() - n * 864e5).toISOString()

    await entrar('dono')
    await rpc('salvar_loja', { p_nome: 'Loja de Teste', p_cor: '#2346c7', p_logo: '' })
    const MODELOS = [['Legging cós alto', 'Vida Fit', 'Fitness', 49, 119.9], ['Top nadador', 'Vida Fit', 'Fitness', 28, 69.9], ['Vestido midi canelado', 'Aurora', 'Vestidos', 72, 189.9], ['Camiseta básica algodão', 'Aurora', 'Camisetas', 22, 59.9]]
    let n = 0
    for (const [nome, marca, categoria, custo, preco] of MODELOS) {
      const vs = ['Preto', 'Rosa'].flatMap(cor => ['P', 'M', 'G', 'GG'].map(tamanho => ({ cor, tamanho, sku: `TESTE-${++n}` })))
      await rpc('cadastrar_produtos', { p_dados: { nome, marca, categoria, custo, preco, minimo: 2, local: 'Arara 1', fornecedor: 'Fornecedor fictício' }, p_variacoes: vs, p_qtd: 8 })
    }
    const ps = ok(await sb.from('produtos').select('id,sku,preco').order('sku')).sort((a, b) => a.sku.split('-')[1] - b.sku.split('-')[1])
    const mover = (p, tipo, qtd, valor, motivo) => rpc('registrar_movimento', { p_chave: uuid(), p_produto: p.id, p_tipo: tipo, p_qtd: qtd, p_valor: valor, p_motivo: motivo, p_data: null })
    for (const [i, qtd] of [[2, 1], [5, 0], [12, 2], [19, 0], [26, 1]]) await mover(ps[i], 'ajuste', qtd, 0, 'Contagem fictícia')
    await mover(ps[0], 'entrada', 5, 49, 'NF 0001')
    const encomendar = (i, status, cliente) => rpc('salvar_encomenda', { p_id: uuid(), p_dados: { produto_id: ps[i].id, qtd: 4, cliente, obs: '', status } })
    await encomendar(2, 'apedir', 'Cliente fictício')
    await encomendar(19, 'pedido', '')

    await entrar('vendedor')
    const PAG = ['pix', 'credito', 'dinheiro', 'debito']
    for (let i = 0; i < 12; i++) {
      const p = ps[[0, 1, 3, 8, 9, 10, 16, 17, 24, 25, 27, 4][i]]
      await rpc('registrar_venda', { p_id: uuid(), p_itens: [{ produto_id: p.id, qtd: 1 + i % 2, preco: p.preco }], p_pagamento: PAG[i % 4], p_desconto: i % 3 ? 0 : 5, p_cliente: i % 2 ? 'Cliente fictício' : '', p_motivo: '', p_data: i ? dia(i * 2) : null })
    }
    await mover(ps[0], 'devolucao', 1, ps[0].preco, 'Troca fictícia')
    const emprestar = (i, cliente, saida, prazo) => rpc('abrir_bolsa', { p_id: uuid(), p_itens: [{ produto_id: ps[i].id, qtd: 1 }, { produto_id: ps[i + 1].id, qtd: 2 }], p_cliente: cliente, p_telefone: '(11) 90000-0000', p_saida: dia(saida), p_prazo: dia(prazo).slice(0, 10) })
    await emprestar(8, 'Cliente no prazo', 1, -2)
    await emprestar(16, 'Cliente atrasada', 7, 4)
  } finally { await banco.end() }
  console.log(`\nPronto. Contas: ${CONTAS.map(([p]) => p + '@teste.local').join(', ')}. A senha está em scripts/local.mjs.`)
}

function app() {
  const s = endereco()
  rodar('npx', ['vite', '--host', 'localhost', '--port', '5200', '--strictPort'], { env: { ...process.env, VITE_SUPABASE_URL: s.API_URL, VITE_SUPABASE_KEY: s.ANON_KEY } })
}

const acao = { ligar, dados, app, desligar: () => rodar('npx', [...CLI, 'stop']) }[process.argv[2]]
if (!acao) { console.error('Use: ligar, dados, app ou desligar'); process.exit(1) }
await acao()
