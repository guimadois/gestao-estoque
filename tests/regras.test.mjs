// Testa as regras do banco em um Supabase temporário. Nunca usa o banco da loja.
import assert from 'node:assert/strict'
import { randomUUID as uuid } from 'node:crypto'
import { after, before, test } from 'node:test'
import pg from 'pg'

const url = process.env.DB_TESTE || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Os testes só rodam em banco local.')

const pool = new pg.Pool({ connectionString: url, max: 25 })
const U = { dono: uuid(), vendedor: uuid(), leitor: uuid(), pendente: uuid(), mantenedor: uuid() }

async function entrar(c, quem) {
  await c.query('reset role')
  if (quem === 'admin') return
  const role = quem === 'anonimo' ? 'anon' : 'authenticated'
  await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(quem === 'anonimo' ? { role } : { sub: U[quem], role })])
  await c.query(`set local role ${role}`)
}
/** Abre uma transação com acesso por papel. Só grava se `gravar` for verdadeiro. */
async function sessao(fn, gravar = false) {
  const c = await pool.connect()
  try {
    await c.query('begin')
    const s = {
      como: async (quem, sql, args = []) => { await entrar(c, quem); return (await c.query(sql, args)).rows },
      nega: async (quem, erro, sql, args = []) => {
        await c.query('savepoint s'); await entrar(c, quem)
        await assert.rejects(c.query(sql, args), e => {
          assert.ok(erro instanceof RegExp ? erro.test(e.message) : e.code === erro, `erro inesperado: ${e.code} ${e.message}`)
          return true
        })
        await c.query('rollback to savepoint s')
      },
    }
    const r = await fn(s)
    await c.query(gravar ? 'commit' : 'rollback')
    return r
  } catch (e) { await c.query('rollback').catch(() => {}); throw e } finally { c.release() }
}
const VENDA = 'select registrar_venda($1,$2,$3,$4,$5,$6,null)'
const venda = (itens, { id = uuid(), desconto = 0 } = {}) => [id, JSON.stringify(itens.map(([produto_id, qtd, preco = 100]) => ({ produto_id, qtd, preco }))), 'pix', desconto, '', '']
const MOV = 'select registrar_movimento($1,$2,$3,$4,$5,$6,null)'
const mov = (p, tipo, qtd, v = 0, chave = uuid()) => [chave, p, tipo, qtd, v, '']
const ENC = 'select salvar_encomenda($1,$2)'
const HOJE = 'current_date - 2, current_date + 2'

async function pecas(s, n = 2, qtd = 10) {
  const marca = uuid()
  const vs = Array.from({ length: n }, (_, i) => ({ cor: 'Cor' + i, tamanho: 'M', sku: uuid() }))
  await s.como('dono', 'select cadastrar_produtos($1,$2,$3)', [{ nome: 'Peça', marca, custo: 40, preco: 100, minimo: 2 }, JSON.stringify(vs), qtd])
  return (await s.como('admin', 'select id from produtos where marca=$1 order by cor', [marca])).map(r => r.id)
}
const saldo = async (s, id) => (await s.como('admin', 'select qtd from produtos where id=$1', [id]))[0].qtd
const custo = async (s, id) => Number((await s.como('admin', 'select custo from produto_custos where produto_id=$1', [id]))[0].custo)
const rel = async (s, quem = 'dono') => (await s.como(quem, `select relatorio(${HOJE}) r`))[0].r

before(async () => {
  for (const [nome, id] of Object.entries(U)) {
    await pool.query(`insert into auth.users (id, instance_id, aud, role, email) values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2)`, [id, `${nome}-${id}@example.test`])
    if (nome !== 'pendente') await pool.query('update perfis set papel=$2, ativo=true, trocar_senha=false where id=$1', [id, nome === 'mantenedor' ? 'admin' : nome])
  }
})
after(() => pool.end())

test('conta nova entra bloqueada e sem ver nada', () => sessao(async s => {
  await pecas(s)
  assert.deepEqual(await s.como('admin', 'select papel, ativo from perfis where id=$1', [U.pendente]), [{ papel: 'leitor', ativo: false }])
  assert.equal((await s.como('pendente', 'select * from produtos')).length, 0)
  await s.nega('pendente', '42501', 'select baixar_backup()')
  await s.nega('pendente', '42501', `select relatorio(${HOJE})`)
}))

test('sem login não lê tabelas nem chama funções', () => sessao(async s => {
  for (const t of ['produtos', 'produto_custos', 'vendas', 'encomendas', 'movimentos', 'movimento_custos', 'perfis']) await s.nega('anonimo', '42501', `select * from ${t}`)
  await s.nega('anonimo', '42501', 'select baixar_backup()')
  await s.nega('anonimo', '42501', VENDA, venda([[uuid(), 1]]))
}))

test('ninguém grava direto nas tabelas nem vira dono sozinho', () => sessao(async s => {
  await pecas(s)
  for (const quem of ['dono', 'vendedor', 'leitor']) {
    await s.nega(quem, '42501', 'update produtos set qtd = 999')
    await s.nega(quem, '42501', `update perfis set papel = 'dono'`)
    await s.nega(quem, '42501', 'delete from movimentos')
    await s.nega(quem, '42501', `select privado.tornar_dono('a@example.test')`)
    await s.nega(quem, '42501', `select privado.mover($1,$2,'entrada',1,0,0,0,'',now())`, [uuid(), uuid()])
  }
}))

test('vendedor vende, mas não faz tarefas do dono nem vê custos', () => sessao(async s => {
  const [a] = await pecas(s)
  await s.como('vendedor', VENDA, venda([[a, 1]]))
  await s.como('vendedor', MOV, mov(a, 'devolucao', 1, 100))
  await s.nega('vendedor', '42501', MOV, mov(a, 'entrada', 1))
  await s.nega('vendedor', '42501', MOV, mov(a, 'ajuste', 1))
  await s.nega('vendedor', '42501', 'select estornar(1, $1)', [''])
  await s.nega('vendedor', '42501', 'select excluir_produto($1)', [a])
  await s.nega('vendedor', '42501', 'select receber_encomenda($1, 1)', [uuid()])
  await s.nega('vendedor', '42501', 'select salvar_perfil($1,$2,$3,true)', [U.vendedor, 'X', 'dono'])
  await s.nega('vendedor', '42501', 'select salvar_loja($1,$2,$3)', ['X', '#000000', ''])
  await s.nega('vendedor', '42501', 'select baixar_backup()')
  assert.equal((await s.como('vendedor', 'select * from produto_custos')).length, 0)
  assert.equal((await s.como('vendedor', 'select * from movimento_custos')).length, 0)
  const r = await rel(s, 'vendedor')
  assert.equal(r.lucro, null); assert.equal(r.custo, null)
  for (const l of [...r.modelos, ...r.marcas]) assert.equal(l.lucro, null)
}))

test('leitor só consulta e não vê clientes', () => sessao(async s => {
  const [a] = await pecas(s)
  await s.como('vendedor', VENDA, venda([[a, 1]]))
  assert.ok((await s.como('leitor', 'select * from produtos')).length >= 2)
  assert.equal((await s.como('leitor', 'select * from vendas')).length, 0)
  assert.equal((await s.como('leitor', 'select * from encomendas')).length, 0)
  await s.nega('leitor', '42501', VENDA, venda([[a, 1]]))
  await s.nega('leitor', '42501', MOV, mov(a, 'devolucao', 1))
  await s.nega('leitor', '42501', ENC, [uuid(), { produto_id: a, qtd: 1 }])
}))

test('a loja nunca fica sem dono', () => sessao(async s => {
  await s.nega('dono', /ao menos uma pessoa dona/, 'select salvar_perfil($1,$2,$3,true)', [U.dono, 'D', 'leitor'])
  await s.nega('dono', /ao menos uma pessoa dona/, 'select salvar_perfil($1,$2,$3,false)', [U.dono, 'D', 'dono'])
}))

test('senha provisória: sem acesso até a pessoa trocar', () => sessao(async s => {
  const nova = async meta => {
    const id = uuid()
    await s.como('admin', `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_user_meta_data) values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, 'a', $3)`, [id, `${id}@example.test`, meta])
    return (await s.como('admin', `update perfis set papel='dono', ativo=true where id=$1 returning id, trocar_senha`, [id]))[0]
  }
  assert.equal((await nova({ nome: 'Pelo app' })).trocar_senha, false)
  for (const meta of [null, {}, { nome: ' ' }]) assert.equal((await nova(meta)).trocar_senha, true)
  await pecas(s)
  U.provisoria = (await nova({})).id
  try {
    await s.nega('provisoria', '42501', 'select baixar_backup()')
    assert.equal((await s.como('provisoria', 'select * from produtos')).length, 0)
    assert.deepEqual(await s.como('provisoria', 'select id from perfis'), [{ id: U.provisoria }])
    await s.nega('provisoria', '42501', 'update perfis set trocar_senha=false where id=$1', [U.provisoria])
    // Entrar no app muda a conta, mas não a senha: continua sem acesso.
    await s.como('admin', 'update auth.users set last_sign_in_at=now(), encrypted_password=encrypted_password where id=$1', [U.provisoria])
    await s.nega('provisoria', '42501', 'select baixar_backup()')
    await s.como('admin', `update auth.users set encrypted_password='b' where id=$1`, [U.provisoria])
    await s.como('provisoria', 'select baixar_backup()')
    assert.ok((await s.como('provisoria', 'select * from produtos')).length > 0)
  } finally { delete U.provisoria }
}))

// Aqui 'admin' é a conexão do banco; a pessoa com papel admin é 'mantenedor'.
test('papel admin faz tudo o que o dono faz', () => sessao(async s => {
  const [a] = await pecas(s), id = uuid()
  await s.como('vendedor', VENDA, venda([[a, 1]], { id }))
  await s.como('mantenedor', MOV, mov(a, 'entrada', 1, 40))
  assert.equal(await saldo(s, a), 10)
  assert.notEqual((await rel(s, 'mantenedor')).lucro, null)
  assert.ok((await s.como('mantenedor', 'select * from produto_custos')).length > 0)
  assert.ok((await s.como('mantenedor', 'select * from vendas where id=$1', [id])).length === 1)
  await s.como('mantenedor', 'select cadastrar_produtos($1,$2,$3)', [{ nome: 'Peça admin', marca: uuid(), custo: 1, preco: 2, minimo: 0 }, JSON.stringify([{ cor: '', tamanho: '', sku: uuid() }]), 1])
  await s.como('mantenedor', 'select salvar_loja($1,$2,$3)', ['Loja', '#000000', ''])
  await s.como('mantenedor', 'select baixar_backup()')
  await s.como('mantenedor', "insert into storage.objects (bucket_id, name) values ('fotos', $1)", [uuid() + '.jpg'])
  await s.como('mantenedor', 'select salvar_perfil($1,$2,$3,true)', [U.pendente, 'P', 'vendedor'])
  const [m] = await s.como('admin', 'select id from movimentos where venda_id=$1', [id])
  await s.como('mantenedor', 'select estornar($1,$2)', [m.id, ''])
}))

test('ninguém vê, muda nem cria admin pelo app', () => sessao(async s => {
  assert.equal((await s.como('mantenedor', 'select papel from perfis where id=$1', [U.mantenedor]))[0].papel, 'admin')
  for (const quem of ['dono', 'vendedor', 'leitor', 'pendente']) assert.equal((await s.como(quem, `select * from perfis where papel='admin'`)).length, 0)
  for (const papel of ['leitor', 'dono']) for (const ativo of [true, false]) await s.nega('dono', /Pessoa não encontrada/, 'select salvar_perfil($1,$2,$3,$4)', [U.mantenedor, 'X', papel, ativo])
  await s.nega('mantenedor', /Pessoa não encontrada/, 'select salvar_perfil($1,$2,$3,false)', [U.mantenedor, 'X', 'leitor'])
  for (const quem of ['dono', 'mantenedor']) await s.nega(quem, /não pode ser dado/, 'select salvar_perfil($1,$2,$3,true)', [U.vendedor, 'X', 'admin'])
  for (const quem of ['vendedor', 'leitor']) await s.nega(quem, '42501', 'select salvar_perfil($1,$2,$3,true)', [U.mantenedor, 'X', 'leitor'])
  for (const quem of ['dono', 'mantenedor']) await s.nega(quem, '42501', `select privado.tornar_admin('a@example.test')`)
  await s.nega('admin', '23514', 'update perfis set ativo=false where id=$1', [U.mantenedor])
}))

test('admin gerencia a equipe mesmo sem dono na loja', () => sessao(async s => {
  await s.como('admin', `update perfis set papel='leitor' where papel='dono'`)
  await s.como('mantenedor', 'select salvar_perfil($1,$2,$3,true)', [U.vendedor, 'V', 'leitor'])
  await s.como('mantenedor', 'select salvar_perfil($1,$2,$3,true)', [U.dono, 'D', 'dono'])
  assert.equal((await s.como('admin', 'select papel from perfis where id=$1', [U.dono]))[0].papel, 'dono')
}))

test('venda: baixa o estoque, divide o desconto e não repete no reenvio', () => sessao(async s => {
  const [a, b] = await pecas(s), id = uuid()
  for (let i = 0; i < 2; i++) await s.como('vendedor', VENDA, venda([[a, 3], [b, 1]], { id, desconto: 10.01 }))
  assert.equal(await saldo(s, a), 7); assert.equal(await saldo(s, b), 9)
  const [v] = await s.como('admin', 'select total::float, usuario_id from vendas where id=$1', [id])
  assert.deepEqual(v, { total: 389.99, usuario_id: U.vendedor })
  assert.equal((await s.como('admin', 'select sum(desconto)::float d from movimentos where venda_id=$1', [id]))[0].d, 10.01)
}))

test('venda com problema não grava nada', () => sessao(async s => {
  const [a, b] = await pecas(s), ver = VENDA
  await s.nega('vendedor', /Só há 10/, ver, venda([[a, 1], [b, 99]]))
  await s.nega('vendedor', /Só há/, ver, venda([[a, 6], [a, 6]]))
  for (const q of [0, -1]) await s.nega('vendedor', /quantidades/, ver, venda([[a, q]]))
  await s.nega('vendedor', /quantidades/, ver, venda([[a, 1, -5]]))
  await s.nega('vendedor', '22P02', ver, venda([[a, 1.5]]))
  await s.nega('vendedor', /desconto/, ver, venda([[a, 1]], { desconto: 100.01 }))
  await s.nega('vendedor', /desconto/, ver, venda([[a, 1]], { desconto: -1 }))
  await s.nega('vendedor', /ao menos uma peça/, ver, venda([]))
  await s.nega('vendedor', /futuro/, `select registrar_venda($1,$2,$3,$4,$5,$6,now() + interval '2 days')`, venda([[a, 1]]))
  assert.equal(await saldo(s, a), 10); assert.equal(await saldo(s, b), 10)
  assert.equal((await s.como('admin', 'select * from movimentos where produto_id = any($1)', [[a, b]])).length, 2)
}))

test('entrada calcula custo médio; devolução e reenvio', () => sessao(async s => {
  const [a] = await pecas(s), chave = uuid()
  for (let i = 0; i < 2; i++) await s.como('dono', MOV, mov(a, 'entrada', 10, 60, chave))
  assert.equal(await saldo(s, a), 20); assert.equal(await custo(s, a), 50)
  await s.como('vendedor', VENDA, venda([[a, 2]]))
  await s.como('vendedor', MOV, mov(a, 'devolucao', 1, 100))
  assert.equal(await saldo(s, a), 19)
  const r = await rel(s)
  assert.equal(r.faturamento, 100); assert.equal(r.lucro, 50); assert.equal(r.pecas, 1); assert.equal(r.vendidas, 2); assert.equal(r.devolvidas, 1)
}))

test('ajuste corrige para a quantidade contada', () => sessao(async s => {
  const [a] = await pecas(s)
  await s.como('dono', MOV, mov(a, 'ajuste', 4))
  assert.equal(await saldo(s, a), 4)
  await s.nega('dono', /igual ao saldo/, MOV, mov(a, 'ajuste', 4))
  await s.como('dono', MOV, mov(a, 'ajuste', 0))
  assert.equal(await saldo(s, a), 0)
  await s.nega('dono', /maior que zero/, MOV, mov(a, 'entrada', 0))
  await s.nega('dono', /inválido/, MOV, mov(a, 'saida', 1))
}))

test('estorno desfaz a venda inteira, uma vez só', () => sessao(async s => {
  const [a, b] = await pecas(s), id = uuid()
  await s.como('vendedor', VENDA, venda([[a, 2], [b, 3]], { id, desconto: 7 }))
  const [m, m2] = await s.como('admin', 'select id from movimentos where venda_id=$1 order by id', [id])
  await s.como('dono', 'select estornar($1,$2)', [m.id, ''])
  assert.equal(await saldo(s, a), 10); assert.equal(await saldo(s, b), 10)
  for (const x of [m, m2]) await s.nega('dono', /já foi estornada/, 'select estornar($1,$2)', [x.id, ''])
  const r = await rel(s)
  assert.equal(r.faturamento, 0); assert.equal(r.lucro, 0); assert.equal(r.descontos, 0)
}))

test('entrada já vendida não pode ser estornada', () => sessao(async s => {
  const [a] = await pecas(s)
  await s.como('vendedor', VENDA, venda([[a, 8]]))
  const [m] = await s.como('admin', `select id from movimentos where produto_id=$1 and tipo='entrada'`, [a])
  await s.nega('dono', /Só há 2/, 'select estornar($1,$2)', [m.id, ''])
}))

test('encomenda entra uma vez no estoque e volta com estorno', () => sessao(async s => {
  const [a] = await pecas(s), id = uuid()
  await s.como('vendedor', ENC, [id, { produto_id: a, qtd: 5, status: 'pedido' }])
  await s.nega('vendedor', /Receber/, ENC, [id, { produto_id: a, qtd: 5, status: 'recebido' }])
  for (let i = 0; i < 2; i++) await s.como('dono', 'select receber_encomenda($1, 40)', [id])
  assert.equal(await saldo(s, a), 15)
  await s.nega('vendedor', /não pode ser editada/, ENC, [id, { produto_id: a, qtd: 9, status: 'apedir' }])
  await s.nega('vendedor', /histórico/, 'select excluir_encomenda($1)', [id])
  const [m] = await s.como('admin', 'select id from movimentos where encomenda_id=$1', [id])
  await s.como('dono', 'select estornar($1,$2)', [m.id, ''])
  assert.equal(await saldo(s, a), 10)
  assert.equal((await s.como('admin', 'select status from encomendas where id=$1', [id]))[0].status, 'pedido')
  await s.como('dono', 'select receber_encomenda($1, 40)', [id])
  assert.equal(await saldo(s, a), 15)
  const solta = uuid()
  await s.como('vendedor', ENC, [solta, { nome: 'Peça nova', qtd: 1, status: 'pedido' }])
  await s.nega('dono', /Cadastre a peça/, 'select receber_encomenda($1, 1)', [solta])
}))

test('peça repetida é recusada e peça excluída não vende', () => sessao(async s => {
  const [a] = await pecas(s)
  const [p] = await s.como('admin', 'select nome, marca, cor, tamanho, sku from produtos where id=$1', [a])
  const cad = (marca, cor, sku) => [{ nome: p.nome.toUpperCase(), marca }, JSON.stringify([{ cor, tamanho: 'M', sku }]), 0]
  await s.nega('dono', '23505', 'select cadastrar_produtos($1,$2,$3)', cad(p.marca, p.cor.toUpperCase(), uuid()))
  await s.nega('dono', '23505', 'select cadastrar_produtos($1,$2,$3)', cad('outra', 'outra', p.sku.toLowerCase()))
  const enc = uuid()
  await s.como('vendedor', ENC, [enc, { produto_id: a, qtd: 1 }])
  await s.nega('dono', /encomenda em aberto/, 'select excluir_produto($1)', [a])
  await s.como('vendedor', 'select excluir_encomenda($1)', [enc])
  await s.como('dono', 'select excluir_produto($1)', [a])
  await s.nega('vendedor', /excluída/, VENDA, venda([[a, 1]]))
}))

test('backup restaura igual e só em estoque vazio', () => sessao(async s => {
  const [a, b] = await pecas(s), enc = uuid()
  await s.como('vendedor', VENDA, venda([[a, 1], [b, 1]], { desconto: 5 }))
  await s.como('vendedor', ENC, [enc, { produto_id: a, qtd: 2, status: 'pedido' }])
  await s.como('dono', 'select receber_encomenda($1, 40)', [enc])
  const ler = async () => { const { gerado, ...x } = (await s.como('dono', 'select baixar_backup() b'))[0].b; return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, Array.isArray(v) ? v.map(l => JSON.stringify(l)).sort() : v])) }
  const bruto = (await s.como('dono', 'select baixar_backup() b'))[0].b, antes = await ler()
  await s.nega('dono', /estoque vazio/, 'select restaurar_backup($1)', [bruto])
  for (const t of ['movimento_custos', 'movimentos', 'encomendas', 'vendas', 'produto_custos', 'produtos']) await s.como('admin', `delete from ${t}`)
  await s.nega('dono', /backup válido/, 'select restaurar_backup($1)', [{ app: 'outro' }])
  await s.como('dono', 'select restaurar_backup($1)', [bruto])
  assert.deepEqual(await ler(), antes)
  await s.como('dono', MOV, mov(a, 'entrada', 1, 40)) // a numeração continua certa
}))

// ---------- Ao mesmo tempo: cada pessoa em sua própria conexão ----------
const todas = async fns => (await Promise.allSettled(fns.map(f => sessao(f, true)))).map(r => r.status === 'fulfilled' ? 'ok' : r.reason.message)
/** O saldo precisa bater com o histórico, e cada linha com a anterior. */
async function confere(ids) {
  for (const id of ids) {
    const { rows } = await pool.query('select delta, saldo from movimentos where produto_id=$1 order by id', [id])
    let x = 0
    for (const m of rows) { x += m.delta; assert.equal(m.saldo, x, 'saldo do histórico fora de ordem') }
    assert.equal((await pool.query('select qtd from produtos where id=$1', [id])).rows[0].qtd, x)
  }
}

test('20 vendas simultâneas de 10 peças: só 10 passam', async () => {
  const [a] = await sessao(s => pecas(s, 1, 10), true)
  const r = await todas(Array.from({ length: 20 }, () => s => s.como('vendedor', VENDA, venda([[a, 1]]))))
  assert.equal(r.filter(x => x === 'ok').length, 10, r.join(' | '))
  assert.ok(r.every(x => x === 'ok' || /Só há 0/.test(x)), r.join(' | '))
  await confere([a])
})

test('a mesma venda enviada 10 vezes juntas desconta uma vez', async () => {
  const [a] = await sessao(s => pecas(s, 1, 10), true), id = uuid()
  const r = await todas(Array.from({ length: 10 }, () => s => s.como('vendedor', VENDA, venda([[a, 2]], { id }))))
  assert.ok(r.every(x => x === 'ok'), r.join(' | '))
  assert.equal((await pool.query('select qtd from produtos where id=$1', [a])).rows[0].qtd, 8)
})

test('vendas com as mesmas peças em ordem trocada não travam', async () => {
  const [a, b] = await sessao(s => pecas(s, 2, 50), true)
  const r = await todas(Array.from({ length: 20 }, (_, i) => s => s.como('vendedor', VENDA, venda(i % 2 ? [[a, 1], [b, 1]] : [[b, 1], [a, 1]]))))
  assert.ok(r.every(x => x === 'ok'), r.join(' | '))
  await confere([a, b])
})

test('encomenda recebida e venda estornada ao mesmo tempo contam uma vez', async () => {
  const [a] = await sessao(s => pecas(s, 1, 10), true), enc = uuid(), id = uuid()
  await sessao(async s => { await s.como('vendedor', ENC, [enc, { produto_id: a, qtd: 5, status: 'pedido' }]); await s.como('vendedor', VENDA, venda([[a, 4]], { id })) }, true)
  const m = (await pool.query('select id from movimentos where venda_id=$1', [id])).rows[0].id
  const r = await todas(Array.from({ length: 16 }, (_, i) => s => i % 2 ? s.como('dono', 'select receber_encomenda($1, 40)', [enc]) : s.como('dono', 'select estornar($1,$2)', [m, ''])))
  assert.equal(r.filter((x, i) => i % 2 === 0 && x === 'ok').length, 1, r.join(' | '))
  assert.equal((await pool.query('select qtd from produtos where id=$1', [a])).rows[0].qtd, 15)
  await confere([a])
})

test('entradas simultâneas mantêm o custo médio', async () => {
  const [a] = await sessao(s => pecas(s, 1, 10), true)
  const r = await todas(Array.from({ length: 10 }, () => s => s.como('dono', MOV, mov(a, 'entrada', 1, 60))))
  assert.ok(r.every(x => x === 'ok'), r.join(' | '))
  const c = Number((await pool.query('select custo from produto_custos where produto_id=$1', [a])).rows[0].custo)
  assert.ok(Math.abs(c - 50) < 0.06, `custo ${c}`)
  await confere([a])
})
