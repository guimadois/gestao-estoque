// Testa as regras do banco em um Supabase temporário. Nunca usa o banco da loja.
import assert from 'node:assert/strict'
import { randomUUID as uuid } from 'node:crypto'
import { after, before, test } from 'node:test'
import pg from 'pg'

const url = process.env.DB_TESTE || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Os testes só rodam em banco local.')

const pool = new pg.Pool({ connectionString: url, max: 25 })
const U = { dono: uuid(), vendedor: uuid(), leitor: uuid(), pendente: uuid(), mantenedor: uuid(), cliente: uuid(), cliente2: uuid() }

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
const CAD = 'select cadastrar_produtos($1,$2)'
const HOJE = 'current_date - 2, current_date + 2'

async function pecas(s, n = 2, qtd = 10) {
  const marca = uuid()
  const vs = Array.from({ length: n }, (_, i) => ({ cor: 'Cor' + i, tamanho: 'M', sku: uuid(), qtd }))
  await s.como('dono', CAD, [{ nome: 'Peça', marca, custo: 40, preco: 100, minimo: 2 }, JSON.stringify(vs)])
  return (await s.como('admin', 'select id from produtos where marca=$1 order by cor', [marca])).map(r => r.id)
}
const saldo = async (s, id) => (await s.como('admin', 'select qtd from produtos where id=$1', [id]))[0].qtd
const custo = async (s, id) => Number((await s.como('admin', 'select custo from produto_custos where produto_id=$1', [id]))[0].custo)
const rel = async (s, quem = 'dono') => (await s.como(quem, `select relatorio(${HOJE}) r`))[0].r

before(async () => {
  for (const [nome, id] of Object.entries(U)) {
    // Conta de cliente da vitrine: o navegador marca no cadastro e o banco não cria perfil.
    const meta = nome.startsWith('cliente') ? { conta: 'cliente' } : {}
    await pool.query(`insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data) values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, $3)`, [id, `${nome}-${id}@example.test`, meta])
    if (nome !== 'pendente' && !nome.startsWith('cliente')) await pool.query('update perfis set papel=$2, ativo=true, trocar_senha=false where id=$1', [id, nome === 'mantenedor' ? 'admin' : nome])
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
  for (const t of ['produtos', 'produto_custos', 'vendas', 'encomendas', 'movimentos', 'movimento_custos', 'perfis', 'clientes', 'recebimentos']) await s.nega('anonimo', '42501', `select * from ${t}`)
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
  await s.nega('vendedor', '42501', 'select salvar_loja($1,$2,$3,$4)', ['X', '#000000', '', ''])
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
  await s.como('mantenedor', CAD, [{ nome: 'Peça admin', marca: uuid(), custo: 1, preco: 2, minimo: 0 }, JSON.stringify([{ cor: '', tamanho: '', sku: uuid(), qtd: 1 }])])
  await s.como('mantenedor', 'select salvar_loja($1,$2,$3,$4)', ['Loja', '#000000', '', ''])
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
  const cad = (marca, cor, sku) => [{ nome: p.nome.toUpperCase(), marca }, JSON.stringify([{ cor, tamanho: 'M', sku, qtd: 0 }])]
  await s.nega('dono', '23505', CAD, cad(p.marca, p.cor.toUpperCase(), uuid()))
  await s.nega('dono', '23505', CAD, cad('outra', 'outra', p.sku.toLowerCase()))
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
  for (const t of ['movimento_custos', 'movimentos', 'encomendas', 'recebimentos', 'vendas', 'bolsa_itens', 'bolsas', 'clientes', 'produto_custos', 'produtos']) await s.como('admin', `delete from ${t}`)
  await s.nega('dono', /backup válido/, 'select restaurar_backup($1)', [{ app: 'outro' }])
  await s.como('dono', 'select restaurar_backup($1)', [bruto])
  assert.deepEqual(await ler(), antes)
  await s.como('dono', MOV, mov(a, 'entrada', 1, 40)) // a numeração continua certa
}))

test('cadastro: cada cor e tamanho com a sua quantidade', () => sessao(async s => {
  const marca = uuid(), v = (cor, tamanho, qtd) => ({ cor, tamanho, sku: uuid(), qtd })
  await s.como('dono', CAD, [{ nome: 'Top Clean Workout', marca, custo: 30, preco: 99 },
    JSON.stringify([v('Branco', 'P', 3), v('Branco', 'M', 4), v('Branco', 'G', 1), v('Penélope', 'P', 2), v('Penélope', 'M', 0)])])
  const ps = await s.como('admin', 'select id, cor, tamanho, qtd from produtos where marca=$1', [marca])
  const grade = Object.fromEntries(ps.map(p => [p.cor + ' ' + p.tamanho, p.qtd]))
  assert.deepEqual(grade, { 'Branco P': 3, 'Branco M': 4, 'Branco G': 1, 'Penélope P': 2, 'Penélope M': 0 })
  const ents = await s.como('admin', `select p.tamanho, p.cor, m.delta, m.motivo, c.custo from movimentos m join produtos p on p.id=m.produto_id
    join movimento_custos c on c.movimento_id=m.id where p.marca=$1 order by p.cor, m.delta`, [marca])
  assert.deepEqual(ents.map(e => [e.cor, e.tamanho, e.delta, e.motivo, Number(e.custo)]),
    [['Branco', 'G', 1, 'Estoque inicial', 30], ['Branco', 'P', 3, 'Estoque inicial', 30], ['Branco', 'M', 4, 'Estoque inicial', 30], ['Penélope', 'P', 2, 'Estoque inicial', 30]])
}))

test('cadastro com quantidade errada ou cor repetida não grava nada', () => sessao(async s => {
  const marca = uuid(), v = (cor, tamanho, qtd) => ({ cor, tamanho, sku: uuid(), qtd })
  const cad = vs => [{ nome: 'Peça', marca }, JSON.stringify(vs)]
  await s.nega('dono', /números inteiros/, CAD, cad([v('Preto', 'P', 2), v('Preto', 'M', -1)]))
  await s.nega('dono', /números inteiros/, CAD, cad([v('Preto', 'P', 1.5)]))
  await s.nega('dono', /cor repetida/, CAD, cad([v('Preto', 'P', 1), v(' preto ', 'P', 1)]))
  await s.nega('dono', /de 1 a 80/, CAD, cad([]))
  await s.nega('vendedor', '42501', CAD, cad([v('Preto', 'P', 1)]))
  assert.equal((await s.como('admin', 'select id from produtos where marca=$1', [marca])).length, 0)
}))

// ---------- Bolsa de condicional ----------
const ABRE = `select abrir_bolsa($1,$2,$3,$4,$5,$6)`
const abre = (itens, { id = uuid(), cliente = 'Cliente fictícia', fone = '11 90000-0000', saida = null, prazo = '2999-01-01' } = {}) =>
  [id, JSON.stringify(itens.map(([produto_id, qtd]) => ({ produto_id, qtd }))), cliente, fone, saida, prazo]
const FECHA = 'select fechar_bolsa($1,$2,$3,$4,$5)'
const fecha = (bolsa, itens, { id = uuid(), desconto = 0, pag = 'pix' } = {}) =>
  [id, bolsa, JSON.stringify(itens.map(([produto_id, devolvida, vendida, preco = 100]) => ({ produto_id, devolvida, vendida, preco }))), pag, desconto]
const fora = async (s, id) => (await s.como('admin', 'select em_condicional n from produtos where id=$1', [id]))[0].n
const aberta = async (s, id) => !(await s.como('admin', 'select fechada_em f from bolsas where id=$1', [id]))[0].f
const hist = async (s, id) => (await s.como('admin', `select tipo, delta, saldo, usuario_id from movimentos where produto_id=$1 and tipo <> 'entrada' order by id`, [id])).map(m => ({ ...m }))

test('bolsa: 3 peças, 2 devolvidas e 1 vendida', () => sessao(async s => {
  const [a, b, c] = await pecas(s, 3), id = uuid(), v = uuid(), antes = await rel(s)
  const mudou = async () => { const r = await rel(s); return ['vendidas', 'devolvidas', 'faturamento', 'lucro'].map(k => Math.round((r[k] - antes[k]) * 100) / 100) }
  await s.como('vendedor', ABRE, abre([[a, 1], [b, 1], [c, 1]], { id }))
  for (const p of [a, b, c]) { assert.equal(await saldo(s, p), 9); assert.equal(await fora(s, p), 1) }
  assert.deepEqual(await mudou(), [0, 0, 0, 0])
  await s.como('dono', FECHA, fecha(id, [[a, 1, 0], [b, 1, 0], [c, 0, 1]], { id: v, desconto: 10 }))
  assert.deepEqual([await saldo(s, a), await saldo(s, b), await saldo(s, c)], [10, 10, 9])
  for (const p of [a, b, c]) assert.equal(await fora(s, p), 0)
  const [x] = await s.como('admin', 'select cliente, total::float, desconto::float, bolsa_id, usuario_id from vendas where id=$1', [v])
  assert.deepEqual(x, { cliente: 'Cliente fictícia', total: 90, desconto: 10, bolsa_id: id, usuario_id: U.dono })
  assert.deepEqual(await mudou(), [1, 0, 90, 50])
  assert.deepEqual(await hist(s, c), [
    { tipo: 'condicional', delta: -1, saldo: 9, usuario_id: U.vendedor }, { tipo: 'retorno', delta: 1, saldo: 10, usuario_id: U.dono }, { tipo: 'saida', delta: -1, saldo: 9, usuario_id: U.dono }])
  const [f] = await s.como('admin', 'select aberta_por_id, fechada_por_id, fechada_em from bolsas where id=$1', [id])
  assert.equal(f.aberta_por_id, U.vendedor); assert.equal(f.fechada_por_id, U.dono); assert.ok(f.fechada_em)
  for (const m of await s.como('admin', 'select motivo from movimentos where bolsa_id=$1', [id])) assert.ok(!/fictícia|90000/.test(m.motivo))
}))

test('bolsa fecha em partes e só termina na última peça', () => sessao(async s => {
  const [a, b] = await pecas(s), id = uuid()
  await s.como('vendedor', ABRE, abre([[a, 3], [b, 1]], { id }))
  await s.como('vendedor', FECHA, fecha(id, [[a, 1, 1]]))
  assert.equal(await saldo(s, a), 8); assert.equal(await fora(s, a), 1); assert.equal(await aberta(s, id), true)
  await s.nega('vendedor', /passa do que ainda/, FECHA, fecha(id, [[a, 1, 1]]))
  await s.como('vendedor', FECHA, fecha(id, [[a, 0, 1], [b, 0, 0]]))
  assert.equal(await aberta(s, id), true)
  await s.como('vendedor', FECHA, fecha(id, [[b, 1, 0]], { pag: null }))
  assert.equal(await aberta(s, id), false)
  assert.equal(await saldo(s, a), 8); assert.equal(await saldo(s, b), 10)
  assert.equal((await s.como('admin', 'select * from vendas where bolsa_id=$1', [id])).length, 2)
  await s.nega('vendedor', /já foi fechada/, FECHA, fecha(id, [[b, 1, 0]]))
}))

test('abrir bolsa com problema não grava nada', () => sessao(async s => {
  const [a, b] = await pecas(s), id = uuid()
  const ruim = (erro, itens, o) => s.nega('vendedor', erro, ABRE, abre(itens, { id, ...o }))
  await ruim(/Só há 10/, [[a, 1], [b, 11]])
  await ruim(/ao menos uma/, [])
  for (const q of [0, -1, null]) await ruim(/quantidades/, [[a, q]])
  await ruim('22P02', [[a, 1.5]])
  await ruim(/mais de uma vez/, [[a, 1], [a, 1]])
  await ruim(/nome da cliente/, [[a, 1]], { cliente: '  ' })
  await ruim(/telefone/, [[a, 1]], { fone: '' })
  await ruim(/Informe o prazo/, [[a, 1]], { prazo: null })
  await ruim(/antes da saída/, [[a, 1]], { prazo: '2000-01-01' })
  await ruim(/futuro/, [[a, 1]], { saida: '2998-01-01T12:00:00-03:00' })
  for (const p of [a, b]) { assert.equal(await saldo(s, p), 10); assert.equal(await fora(s, p), 0) }
  assert.equal((await s.como('admin', 'select * from bolsas where id=$1', [id])).length, 0)
  await s.como('vendedor', ABRE, abre([[a, 1]], { id, saida: '2020-01-01T12:00:00-03:00', prazo: '2020-01-01' }))
}))

test('fechar bolsa com problema não grava nada', () => sessao(async s => {
  const [a, b] = await pecas(s), id = uuid()
  await s.como('vendedor', ABRE, abre([[a, 2]], { id }))
  const ruim = (erro, itens, o) => s.nega('vendedor', erro, FECHA, fecha(id, itens, o))
  await ruim(/passa do que ainda/, [[a, 2, 1]])
  await ruim(/devolvido ou vendido/, [])
  await ruim(/devolvido ou vendido/, [[a, 0, 0]])
  await ruim(/quantidades/, [[a, -1, 1]])
  await ruim(/quantidades/, [[a, 1, -1]])
  await ruim(/mais de uma vez/, [[a, 1, 0], [a, 1, 0]])
  await ruim(/não está na bolsa/, [[b, 1, 0]])
  await ruim(/desconto/, [[a, 1, 1]], { desconto: 101 })
  await ruim(/preços/, [[a, 1, 1, -1]])
  await ruim(/pagamento/, [[a, 1, 1]], { pag: null })
  await ruim('23514', [[a, 1, 1]], { pag: 'fiado' })
  await s.nega('vendedor', /não encontrada/, FECHA, fecha(uuid(), [[a, 1, 0]]))
  assert.equal(await saldo(s, a), 8); assert.equal(await fora(s, a), 2)
  assert.equal((await s.como('admin', 'select devolvida d from bolsa_itens where bolsa_id=$1', [id]))[0].d, 0)
}))

test('reenviar a bolsa não repete', () => sessao(async s => {
  const [a] = await pecas(s), id = uuid(), f = uuid(), outra = uuid(), v = uuid()
  for (let i = 0; i < 2; i++) await s.como('vendedor', ABRE, abre([[a, 2]], { id }))
  assert.equal(await saldo(s, a), 8)
  for (let i = 0; i < 2; i++) await s.como('vendedor', FECHA, fecha(id, [[a, 0, 1]], { id: f }))
  assert.equal(await saldo(s, a), 8); assert.equal(await fora(s, a), 1)
  await s.como('vendedor', ABRE, abre([[a, 1]], { id: outra }))
  await s.nega('vendedor', /já foi usado/, FECHA, fecha(outra, [[a, 1, 0]], { id: f }))
  await s.como('vendedor', VENDA, venda([[a, 1]], { id: v }))
  await s.nega('vendedor', /já foi usado/, FECHA, fecha(id, [[a, 0, 1]], { id: v }))
}))

test('quem pode abrir, fechar e ver bolsas', () => sessao(async s => {
  const [a] = await pecas(s), id = uuid()
  await s.como('vendedor', ABRE, abre([[a, 2]], { id }))
  for (const quem of ['leitor', 'pendente', 'anonimo']) {
    await s.nega(quem, '42501', ABRE, abre([[a, 1]]))
    await s.nega(quem, '42501', FECHA, fecha(id, [[a, 1, 0]]))
  }
  for (const t of ['bolsas', 'bolsa_itens']) {
    for (const quem of ['dono', 'vendedor', 'mantenedor']) assert.ok((await s.como(quem, `select * from ${t}`)).length > 0)
    for (const quem of ['leitor', 'pendente']) assert.equal((await s.como(quem, `select * from ${t}`)).length, 0)
    await s.nega('anonimo', '42501', `select * from ${t}`)
    for (const quem of ['dono', 'vendedor']) await s.nega(quem, '42501', `delete from ${t}`)
  }
  assert.equal((await s.como('leitor', 'select em_condicional n from produtos where id=$1', [a]))[0].n, 2)
  await s.como('mantenedor', FECHA, fecha(id, [[a, 1, 0]]))
  await s.como('dono', FECHA, fecha(id, [[a, 1, 0]]))
}))

test('bolsa: estorno só da venda', () => sessao(async s => {
  const [a] = await pecas(s), id = uuid(), v = uuid()
  await s.como('vendedor', ABRE, abre([[a, 1]], { id }))
  await s.como('vendedor', FECHA, fecha(id, [[a, 0, 1]], { id: v }))
  for (const m of await s.como('admin', 'select id from movimentos where bolsa_id=$1', [id])) await s.nega('dono', /pertence a uma bolsa/, 'select estornar($1,$2)', [m.id, ''])
  const [m] = await s.como('admin', 'select id from movimentos where venda_id=$1', [v])
  await s.como('dono', 'select estornar($1,$2)', [m.id, ''])
  assert.equal(await saldo(s, a), 10); assert.equal(await fora(s, a), 0); assert.equal(await aberta(s, id), false)
}))

test('peça em bolsa não é excluída e entra no custo médio', () => sessao(async s => {
  const [a, b] = await pecas(s), id = uuid(), enc = uuid()
  await s.como('vendedor', ABRE, abre([[a, 2], [b, 2]], { id }))
  await s.nega('dono', /em uma bolsa/, 'select excluir_produto($1)', [a])
  await s.como('dono', MOV, mov(a, 'entrada', 10, 60))
  assert.equal(await custo(s, a), 50)
  await s.como('vendedor', ENC, [enc, { produto_id: b, qtd: 10, status: 'pedido' }])
  await s.como('dono', 'select receber_encomenda($1, 60)', [enc])
  assert.equal(await custo(s, b), 50)
  await s.como('dono', MOV, mov(a, 'ajuste', 5)) // a contagem não mexe na bolsa
  assert.equal(await fora(s, a), 2)
  await s.como('vendedor', FECHA, fecha(id, [[a, 2, 0], [b, 2, 0]]))
  await s.como('dono', 'select excluir_produto($1)', [a])
}))

test('backup guarda a bolsa aberta e o antigo ainda restaura', () => sessao(async s => {
  const [a] = await pecas(s), id = uuid()
  await s.como('vendedor', ABRE, abre([[a, 3]], { id }))
  await s.como('vendedor', FECHA, fecha(id, [[a, 1, 1]]))
  const bruto = async () => (await s.como('dono', 'select baixar_backup() b'))[0].b
  const ler = b => { const { gerado, ...x } = b; return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, Array.isArray(v) ? v.map(l => JSON.stringify(l)).sort() : v])) }
  const b = await bruto()
  assert.equal(b.versao, 5); assert.ok(b.bolsas.length && b.bolsa_itens.length && b.grades.length)
  const limpar = async () => { for (const t of ['movimento_custos', 'movimentos', 'encomendas', 'recebimentos', 'vendas', 'bolsa_itens', 'bolsas', 'clientes', 'produto_custos', 'produtos']) await s.como('admin', `delete from ${t}`) }
  await limpar()
  await s.como('dono', 'select restaurar_backup($1)', [b])
  assert.deepEqual(ler(await bruto()), ler(b))
  await s.como('vendedor', FECHA, fecha(id, [[a, 1, 0]]))
  await limpar()
  const { bolsas, bolsa_itens, grades, clientes, recebimentos, ...v1 } = { ...b, versao: 1 }
  v1.produtos = v1.produtos.map(({ em_condicional, ...p }) => p)
  v1.vendas = v1.vendas.map(({ bolsa_id, cliente_id, ...x }) => x)
  v1.encomendas = v1.encomendas.map(({ cliente_id, ...x }) => x)
  v1.movimentos = v1.movimentos.filter(m => !m.bolsa_id).map(({ bolsa_id, ...x }) => x)
  v1.movimento_custos = v1.movimento_custos.filter(c => v1.movimentos.some(m => m.id === c.movimento_id))
  await s.como('dono', 'select restaurar_backup($1)', [v1])
  assert.equal(await fora(s, a), 0)
}))

// ---------- Histórico: entradas, saídas e planilha ----------
const FILTRO = `${HOJE}, $1::text, $2::text[], $3::text, $4::boolean`
/** Uma peça com todos os tipos de movimento: entrada, venda estornada, devolução, ajuste e bolsa. */
async function historicoCompleto(s) {
  const [a] = await pecas(s, 1), venda1 = uuid(), bolsa = uuid()
  const [{ sku }] = await s.como('admin', 'select sku from produtos where id=$1', [a])
  await s.como('vendedor', VENDA, venda([[a, 2]], { id: venda1, desconto: 10 }))
  await s.como('vendedor', MOV, mov(a, 'devolucao', 1, 90))
  await s.como('dono', MOV, mov(a, 'ajuste', 5))
  await s.como('vendedor', ABRE, abre([[a, 1]], { id: bolsa }))
  await s.como('vendedor', FECHA, fecha(bolsa, [[a, 1, 0]]))
  const [m] = await s.como('admin', 'select id from movimentos where venda_id=$1', [venda1])
  await s.como('dono', 'select estornar($1,$2)', [m.id, ''])
  return sku
}
const tipos = rs => rs.map(r => r.tipo).sort()
const num = v => (v === null ? null : Number(v))

test('histórico: entradas e saídas pelo sinal, com resumo e filtros', () => sessao(async s => {
  const sku = await historicoCompleto(s)
  const lista = (quem, sentido, ts = null, sem = false) => s.como(quem, `select * from historico(${FILTRO})`, [sentido, ts, sku, sem])
  assert.deepEqual(tipos(await lista('leitor', 'entrada')), ['devolucao', 'entrada', 'estorno', 'retorno'])
  assert.deepEqual(tipos(await lista('leitor', 'saida')), ['ajuste', 'condicional', 'saida'])
  assert.equal((await lista('leitor', null)).length, 7)
  assert.deepEqual(tipos(await lista('leitor', null, ['ajuste', 'retorno'])), ['ajuste', 'retorno'])
  assert.deepEqual(tipos(await lista('leitor', null, null, true)), ['ajuste', 'condicional', 'devolucao', 'entrada', 'retorno'])
  assert.equal((await lista('pendente', null)).length, 0)
  await s.nega('anonimo', '42501', `select * from historico(${FILTRO})`, [null, null, sku, false])
  // Fora do período não aparece.
  assert.equal((await s.como('dono', `select * from historico(current_date + 1, current_date + 2, null, null, $1, false)`, [sku])).length, 0)
  const resumo = async (sentido, sem = false) => (await s.como('leitor', `select resumo_historico(${FILTRO}) r`, [sentido, null, sku, sem]))[0].r
  assert.deepEqual(await resumo(null), { entraram: 14, sairam: 7, linhas: 7 })
  assert.deepEqual(await resumo('entrada'), { entraram: 14, sairam: 0, linhas: 4 })
  assert.deepEqual(await resumo(null, true), { entraram: 12, sairam: 5, linhas: 5 })
}))

test('planilha do histórico: custo só para o dono, leitor não exporta', () => sessao(async s => {
  const sku = await historicoCompleto(s)
  const exportar = async quem => Object.fromEntries((await s.como(quem, `select * from exportar_historico(${FILTRO})`, [null, null, sku, false]))
    .map(r => [r.tipo, { delta: r.delta, valor: num(r.valor), custo: num(r.custo), total: num(r.custo_total), cliente: r.cliente, pagamento: r.pagamento, estornado: r.estornado }]))
  const d = await exportar('dono')
  assert.deepEqual(d.saida, { delta: -2, valor: 190, custo: 40, total: -80, cliente: '', pagamento: 'pix', estornado: true })
  assert.deepEqual(d.estorno, { delta: 2, valor: -190, custo: 40, total: 80, cliente: '', pagamento: 'pix', estornado: false })
  assert.deepEqual(d.devolucao, { delta: 1, valor: -90, custo: 40, total: 40, cliente: '', pagamento: '', estornado: false })
  assert.deepEqual(d.entrada, { delta: 10, valor: null, custo: 40, total: 400, cliente: '', pagamento: '', estornado: false })
  // Condicional, retorno e ajuste só movem peças.
  for (const t of ['condicional', 'retorno', 'ajuste']) { assert.equal(d[t].valor, null); assert.equal(d[t].custo, null); assert.equal(d[t].total, null) }
  assert.equal(d.condicional.cliente, 'Cliente fictícia')
  assert.deepEqual(await exportar('mantenedor'), d)
  const v = await exportar('vendedor')
  assert.equal(Object.keys(v).length, 7)
  for (const r of Object.values(v)) { assert.equal(r.custo, null); assert.equal(r.total, null) }
  assert.equal(v.saida.valor, 190); assert.equal(v.condicional.cliente, 'Cliente fictícia')
  for (const quem of ['leitor', 'pendente', 'anonimo']) await s.nega(quem, '42501', `select * from exportar_historico(${FILTRO})`, [null, null, sku, false])
  // Páginas pelo último id recebido.
  const ids = (await s.como('dono', `select id from exportar_historico(${FILTRO})`, [null, null, sku, false])).map(r => Number(r.id))
  const resto = await s.como('dono', `select id from exportar_historico(${FILTRO}, $5)`, [null, null, sku, false, ids[2]])
  assert.deepEqual(resto.map(r => Number(r.id)), ids.slice(3))
}))

// ---------- Grades de tamanho ----------
const GRADE = 'select salvar_grade($1,$2,$3)'
const tamanhosDe = async (s, id) => (await s.como('admin', 'select tamanhos from grades where id=$1', [id]))[0]?.tamanhos

test('grades: só dono mexe, todos leem', () => sessao(async s => {
  const id = uuid()
  await s.como('dono', GRADE, [id, 'Calçados ' + id.slice(0, 8), ['32', '33', '34']])
  for (const quem of ['vendedor', 'leitor']) {
    await s.nega(quem, '42501', GRADE, [uuid(), 'Outra', ['P']])
    await s.nega(quem, '42501', GRADE, [id, 'Calçados', ['P']])
    await s.nega(quem, '42501', 'select excluir_grade($1)', [id])
    await s.nega(quem, '42501', `update grades set tamanhos = '{X}'`)
    assert.ok((await s.como(quem, 'select id from grades where id=$1', [id])).length)
  }
  await s.nega('pendente', '42501', GRADE, [uuid(), 'Outra', ['P']])
  assert.equal((await s.como('pendente', 'select * from grades')).length, 0)
  await s.nega('anonimo', '42501', 'select * from grades')
  await s.como('mantenedor', GRADE, [id, 'Calçados ' + id.slice(0, 8), ['32', '33', '34', '35']])
  assert.deepEqual(await tamanhosDe(s, id), ['32', '33', '34', '35'])
}))

test('grade recusa tamanho repetido, meio número e nome repetido', () => sessao(async s => {
  const id = uuid(), nome = 'Roupas ' + id.slice(0, 8)
  await s.como('dono', GRADE, [id, nome, [' PP ', 'P', 'GG2']])
  assert.deepEqual(await tamanhosDe(s, id), ['PP', 'P', 'GG2'])
  await s.nega('dono', /repetido/, GRADE, [uuid(), 'Outra', ['P', 'M', 'p']])
  await s.nega('dono', /Meio número/, GRADE, [uuid(), 'Outra', ['34', '34,5']])
  await s.nega('dono', /Meio número/, GRADE, [uuid(), 'Outra', ['34.5']])
  await s.nega('dono', /em branco/, GRADE, [uuid(), 'Outra', ['P', ' ']])
  await s.nega('dono', /de 1 a 60/, GRADE, [uuid(), 'Outra', []])
  await s.nega('dono', /Já existe uma grade/, GRADE, [uuid(), nome.toUpperCase(), ['P']])
  await s.como('dono', GRADE, [id, nome, ['P']]) // a própria grade pode manter o nome
  assert.deepEqual(await tamanhosDe(s, id), ['P'])
}))

test('excluir grade não muda as peças', () => sessao(async s => {
  const id = uuid(), marca = uuid()
  await s.como('dono', GRADE, [id, 'Calçados ' + id.slice(0, 8), ['35', '36']])
  await s.como('dono', CAD, [{ nome: 'Tênis', marca, preco: 100 }, JSON.stringify([{ cor: 'Preto', tamanho: '35', sku: uuid(), qtd: 2 }])])
  await s.como('dono', 'select excluir_grade($1)', [id])
  assert.equal(await tamanhosDe(s, id), undefined)
  assert.deepEqual(await s.como('admin', 'select tamanho, qtd from produtos where marca=$1', [marca]), [{ tamanho: '35', qtd: 2 }])
  await s.nega('dono', /não encontrada/, 'select excluir_grade($1)', [id])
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

test('bolsa e venda disputam a última peça: só uma passa', async () => {
  const [a] = await sessao(s => pecas(s, 1, 1), true)
  const r = await todas(Array.from({ length: 10 }, (_, i) => s => i % 2 ? s.como('vendedor', ABRE, abre([[a, 1]])) : s.como('vendedor', VENDA, venda([[a, 1]]))))
  assert.equal(r.filter(x => x === 'ok').length, 1, r.join(' | '))
  await confere([a])
})

test('a mesma peça fechada ao mesmo tempo conta uma vez', async () => {
  const [a, b] = await sessao(s => pecas(s, 2, 5), true), id = uuid()
  await sessao(s => s.como('vendedor', ABRE, abre([[a, 1], [b, 1]], { id })), true)
  const r = await todas(Array.from({ length: 10 }, (_, i) => s => s.como('vendedor', FECHA, fecha(id, i % 2 ? [[a, 1, 0]] : [[a, 0, 1]]))))
  assert.equal(r.filter(x => x === 'ok').length, 1, r.join(' | '))
  assert.equal((await pool.query('select em_condicional n from produtos where id=$1', [a])).rows[0].n, 0)
  await confere([a, b])
})

test('bolsas com as mesmas peças em ordem trocada não travam', async () => {
  const [a, b] = await sessao(s => pecas(s, 2, 50), true)
  const r = await todas(Array.from({ length: 20 }, (_, i) => async s => {
    const id = uuid(), it = i % 2 ? [[a, 1], [b, 1]] : [[b, 1], [a, 1]]
    await s.como('vendedor', ABRE, abre(it, { id }))
    await s.como('vendedor', FECHA, fecha(id, it.map(([p]) => [p, 0, 1])))
  }))
  assert.ok(r.every(x => x === 'ok'), r.join(' | '))
  await confere([a, b])
})

// ---------- Clientes ----------
const CLI = 'select salvar_cliente($1,$2)'
const fone = () => '11 9' + String(Math.random()).slice(2, 10)
/** CPF com dígito verificador certo. */
function cpf() {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10))
  for (const n of [9, 10]) d.push(d.reduce((a, x, i) => a + x * (n + 1 - i), 0) * 10 % 11 % 10)
  return d.join('')
}
const novoCliente = async (s, dados, quem = 'vendedor', id = uuid()) => { await s.como(quem, CLI, [id, dados]); return id }
const cli = async (s, id) => (await s.como('admin', 'select nome, telefone, cpf, email, excluido from clientes where id=$1', [id]))[0]

test('clientes: dono e vendedor cadastram, só dono exclui, leitor não vê', () => sessao(async s => {
  const a = await novoCliente(s, { nome: 'Pelo vendedor' })
  const b = await novoCliente(s, { nome: 'Pelo dono' }, 'dono')
  await novoCliente(s, { nome: 'Pelo admin' }, 'mantenedor')
  await s.como('vendedor', CLI, [b, { nome: 'Editado pelo vendedor' }])
  assert.equal((await cli(s, b)).nome, 'Editado pelo vendedor')
  for (const quem of ['dono', 'vendedor', 'mantenedor']) assert.ok((await s.como(quem, 'select id from clientes where id=$1', [a])).length)
  for (const quem of ['leitor', 'pendente']) {
    assert.equal((await s.como(quem, 'select * from clientes')).length, 0)
    await s.nega(quem, '42501', CLI, [uuid(), { nome: 'X' }])
    await s.nega(quem, '42501', 'select excluir_cliente($1)', [a])
  }
  await s.nega('anonimo', '42501', 'select * from clientes')
  await s.nega('anonimo', '42501', CLI, [uuid(), { nome: 'X' }])
  await s.nega('vendedor', '42501', 'select excluir_cliente($1)', [a])
  for (const quem of ['dono', 'vendedor']) {
    await s.nega(quem, '42501', `update clientes set nome = 'X'`)
    await s.nega(quem, '42501', 'delete from clientes')
    await s.nega(quem, '42501', `insert into clientes (id, nome) values ($1, 'X')`, [uuid()])
  }
  await s.como('dono', 'select excluir_cliente($1)', [a])
  await s.como('mantenedor', 'select excluir_cliente($1)', [b])
}))

test('cliente: só o nome é obrigatório, com telefone, CPF e e-mail conferidos', () => sessao(async s => {
  const so = await novoCliente(s, { nome: '  Só   o nome  ' })
  assert.deepEqual(await cli(s, so), { nome: 'Só o nome', telefone: null, cpf: null, email: null, excluido: false })
  const c = cpf(), t = fone(), id = uuid()
  await novoCliente(s, { nome: 'Completo', telefone: t, cpf: `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`, email: 'a@b.com' }, 'vendedor', id)
  assert.deepEqual(await cli(s, id), { nome: 'Completo', telefone: t, cpf: c, email: 'a@b.com', excluido: false })
  const ruim = (erro, dados) => s.nega('vendedor', erro, CLI, [uuid(), dados])
  await ruim(/nome do cliente/, { nome: '   ' })
  await ruim(/até 80/, { nome: 'x'.repeat(81) })
  await ruim(/até 30/, { nome: 'X', telefone: '1'.repeat(31) })
  await ruim(/esse telefone/, { nome: 'Outro', telefone: t })
  await ruim(/esse telefone/, { nome: 'Outro', telefone: `(${t.slice(0, 2)})${t.slice(3)}` })
  await ruim(/esse CPF/, { nome: 'Outro', cpf: c })
  for (const x of [c.slice(0, 10) + ((Number(c[10]) + 1) % 10), '11111111111', '123', 'abc.def.ghi-jk', c + '0'])
    await ruim(/CPF inválido/, { nome: 'Outro', cpf: x })
  for (const x of ['a@b', 'sem arroba.com', 'a b@c.com']) await ruim(/E-mail inválido/, { nome: 'Outro', email: x })
  // Editar o próprio cadastro não conta como repetido.
  await s.como('vendedor', CLI, [id, { nome: 'Completo editado', telefone: t, cpf: c }])
  // Dois clientes podem ter o mesmo nome.
  await novoCliente(s, { nome: 'Completo editado' })
  assert.equal((await s.como('admin', `select count(*)::int n from clientes where nome = 'Completo editado'`))[0].n, 2)
}))

test('excluir cliente marca excluido, mantém a linha e libera telefone e CPF', () => sessao(async s => {
  const [a] = await pecas(s), c = cpf(), t = fone(), v = uuid()
  const id = await novoCliente(s, { nome: 'Vai sair', telefone: t, cpf: c })
  await s.como('vendedor', 'select registrar_venda($1,$2,$3,$4,$5,$6,null,$7)', [...venda([[a, 1]], { id: v }).slice(0, 6), id])
  await s.como('dono', 'select excluir_cliente($1)', [id])
  assert.deepEqual(await cli(s, id), { nome: 'Vai sair', telefone: t, cpf: c, email: null, excluido: true })
  await s.nega('dono', /não encontrado/, 'select excluir_cliente($1)', [id])
  await s.nega('vendedor', /não encontrado/, CLI, [id, { nome: 'Voltou' }])
  await s.nega('vendedor', /Cliente não encontrado/, 'select registrar_venda($1,$2,$3,$4,$5,$6,null,$7)', [...venda([[a, 1]]).slice(0, 6), id])
  await novoCliente(s, { nome: 'Novo dono do número', telefone: t, cpf: c })
  // A venda continua ligada ao cliente excluído e mostrando o nome.
  const [x] = await s.como('vendedor', 'select v.cliente, c.nome, c.excluido from vendas v join clientes c on c.id = v.cliente_id where v.id=$1', [v])
  assert.deepEqual(x, { cliente: 'Vai sair', nome: 'Vai sair', excluido: true })
}))

test('venda, encomenda e bolsa guardam o cliente e o nome do momento', () => sessao(async s => {
  const [a, b] = await pecas(s), v = uuid(), enc = uuid(), bolsa = uuid(), fv = uuid(), t = fone()
  const id = await novoCliente(s, { nome: 'Ana Ligada' })
  await s.como('vendedor', 'select registrar_venda($1,$2,$3,$4,$5,$6,null,$7)', [...venda([[a, 1]], { id: v }).slice(0, 4), 'texto ignorado', '', id])
  await s.como('vendedor', ENC, [enc, { produto_id: b, qtd: 1, cliente_id: id }])
  // Cliente sem telefone: a bolsa pede e grava no cadastro.
  await s.nega('vendedor', /telefone/, 'select abrir_bolsa($1,$2,$3,$4,$5,$6,$7)', [...abre([[a, 1]], { id: bolsa, fone: '' }), id])
  await s.como('vendedor', 'select abrir_bolsa($1,$2,$3,$4,$5,$6,$7)', [...abre([[a, 1]], { id: bolsa, cliente: 'ignorado', fone: t }), id])
  assert.equal((await cli(s, id)).telefone, t)
  // Com telefone no cadastro, vale o do cadastro.
  const outra = uuid()
  await s.como('vendedor', 'select abrir_bolsa($1,$2,$3,$4,$5,$6,$7)', [...abre([[b, 1]], { id: outra, fone: '99 0000-0000' }), id])
  assert.deepEqual(await s.como('admin', 'select cliente, telefone, cliente_id from bolsas where id = any($1) order by id', [[bolsa, outra]]),
    [bolsa, outra].sort().map(() => ({ cliente: 'Ana Ligada', telefone: t, cliente_id: id })))
  // O telefone de outro cliente não passa para este.
  const semFone = await novoCliente(s, { nome: 'Sem fone' })
  await s.nega('vendedor', /esse telefone/, 'select abrir_bolsa($1,$2,$3,$4,$5,$6,$7)', [...abre([[a, 1]], { fone: t }), semFone])
  await s.como('vendedor', CLI, [id, { nome: 'Ana Renomeada', telefone: t }])
  await s.como('vendedor', FECHA, fecha(bolsa, [[a, 0, 1]], { id: fv }))
  const vendas = await s.como('admin', 'select id, cliente, cliente_id from vendas where id = any($1)', [[v, fv]])
  assert.deepEqual(vendas.find(x => x.id === v), { id: v, cliente: 'Ana Ligada', cliente_id: id })
  assert.deepEqual(vendas.find(x => x.id === fv), { id: fv, cliente: 'Ana Ligada', cliente_id: id })
  // Editar a encomenda sem trocar o cliente mantém o nome gravado, mesmo com o cliente excluído.
  await s.como('dono', 'select excluir_cliente($1)', [id])
  await s.como('vendedor', ENC, [enc, { produto_id: b, qtd: 2, cliente_id: id, cliente: 'ignorado' }])
  assert.deepEqual((await s.como('admin', 'select cliente, cliente_id, qtd from encomendas where id=$1', [enc]))[0], { cliente: 'Ana Ligada', cliente_id: id, qtd: 2 })
  await s.nega('vendedor', /Cliente não encontrado/, ENC, [uuid(), { produto_id: b, qtd: 1, cliente_id: id }])
  await s.nega('vendedor', /Cliente não encontrado/, 'select abrir_bolsa($1,$2,$3,$4,$5,$6,$7)', [...abre([[a, 1]]), id])
  // A bolsa aberta do cliente excluído ainda fecha, e a venda continua ligada a ele.
  const fv2 = uuid()
  await s.como('vendedor', FECHA, fecha(outra, [[b, 0, 1]], { id: fv2 }))
  assert.deepEqual((await s.como('admin', 'select cliente, cliente_id from vendas where id=$1', [fv2]))[0], { cliente: 'Ana Ligada', cliente_id: id })
  // Sem cadastro, como no app antigo, o texto continua valendo.
  const e2 = uuid()
  await s.como('vendedor', ENC, [e2, { produto_id: b, qtd: 1, cliente: 'Só texto' }])
  assert.deepEqual((await s.como('admin', 'select cliente, cliente_id from encomendas where id=$1', [e2]))[0], { cliente: 'Só texto', cliente_id: null })
}))

test('migração: nomes antigos viram clientes', () => sessao(async s => {
  const k = uuid().slice(0, 8), t1 = fone(), t2 = fone()
  const venda0 = async (cliente, id = uuid()) => { await s.como('admin', `insert into vendas (id, cliente, pagamento, subtotal, data, usuario_nome) values ($1, $2, 'pix', 10, now(), 'x')`, [id, cliente]); return id }
  const bolsa0 = async (cliente, telefone, id = uuid()) => { await s.como('admin', `insert into bolsas (id, cliente, telefone, saida, prazo, aberta_por_nome) values ($1, $2, $3, now(), current_date, 'x')`, [id, cliente, telefone]); return id }
  const enc0 = async (cliente, id = uuid()) => { await s.como('admin', `insert into encomendas (id, nome, qtd, cliente) values ($1, 'x', 1, $2)`, [id, cliente]); return id }
  const ana = [await venda0(`Ana Paula ${k}`), await venda0(` ana  paula ${k} `), await venda0(`Âna Paula ${k}`)]
  const encAna = await enc0(`ANA PAULA ${k}`)
  const [b1, b2, b3] = [await bolsa0(`Bia ${k}`, t1), await bolsa0(`bia ${k}`, `(${t1.slice(0, 2)}) ${t1.slice(3)}`), await bolsa0(`Bia ${k}`, t2)]
  const vBia = await venda0(`Bia ${k}`), eBia = await enc0(`bia ${k}`)
  await s.como('admin', 'select privado.criar_clientes()')
  const ligado = async (tabela, id) => (await s.como('admin', `select cliente_id from ${tabela} where id=$1`, [id]))[0].cliente_id
  const anaIds = await Promise.all([...ana.map(id => ligado('vendas', id)), ligado('encomendas', encAna)])
  assert.equal(new Set(anaIds).size, 1); assert.ok(anaIds[0])
  assert.deepEqual(await cli(s, anaIds[0]), { nome: `Ana Paula ${k}`, telefone: null, cpf: null, email: null, excluido: false })
  const [c1, c2, c3] = [await ligado('bolsas', b1), await ligado('bolsas', b2), await ligado('bolsas', b3)]
  assert.equal(c1, c2); assert.notEqual(c1, c3)
  assert.equal((await cli(s, c3)).telefone, t2)
  // "Bia" bate com dois clientes: venda e encomenda ficam só com o nome.
  assert.equal(await ligado('vendas', vBia), null); assert.equal(await ligado('encomendas', eBia), null)
  assert.equal((await s.como('admin', 'select cliente from vendas where id=$1', [ana[1]]))[0].cliente, ` ana  paula ${k} `)
  assert.equal((await s.como('admin', `select count(*)::int n from clientes where privado.chave_nome(nome) like '%' || $1`, [k]))[0].n, 3)
}))

test('backup traz os clientes e o antigo cria clientes a partir dos nomes', () => sessao(async s => {
  const [a] = await pecas(s), id = await novoCliente(s, { nome: 'No backup', telefone: fone(), cpf: cpf(), email: 'x@y.com' }), v = uuid()
  await s.como('vendedor', 'select registrar_venda($1,$2,$3,$4,$5,$6,null,$7)', [...venda([[a, 1]], { id: v }).slice(0, 6), id])
  const excl = await novoCliente(s, { nome: 'Excluído no backup' })
  await s.como('dono', 'select excluir_cliente($1)', [excl])
  const b = (await s.como('dono', 'select baixar_backup() b'))[0].b
  assert.equal(b.versao, 5); assert.ok(b.clientes.some(c => c.id === id) && b.clientes.some(c => c.id === excl && c.excluido))
  const limpar = async () => { for (const t of ['movimento_custos', 'movimentos', 'encomendas', 'recebimentos', 'vendas', 'bolsa_itens', 'bolsas', 'clientes', 'produto_custos', 'produtos']) await s.como('admin', `delete from ${t}`) }
  await limpar()
  await s.como('dono', 'select restaurar_backup($1)', [b])
  assert.deepEqual(await cli(s, excl), { nome: 'Excluído no backup', telefone: null, cpf: null, email: null, excluido: true })
  assert.equal((await s.como('admin', 'select cliente_id from vendas where id=$1', [v]))[0].cliente_id, id)
  await s.nega('dono', /estoque vazio/, 'select restaurar_backup($1)', [b])
  await limpar()
  const { clientes, recebimentos, ...v3 } = { ...b, versao: 3 }
  v3.vendas = v3.vendas.map(({ cliente_id, ...x }) => x)
  await s.como('dono', 'select restaurar_backup($1)', [v3])
  const [x] = await s.como('admin', 'select v.cliente, c.nome from vendas v join clientes c on c.id = v.cliente_id where v.id=$1', [v])
  assert.deepEqual(x, { cliente: 'No backup', nome: 'No backup' })
}))

// ---------- Pagamento da venda ----------
const VENDA_PAG = 'select registrar_venda($1,$2,$3,0,\'\',\'\',null,null,$4)'
/** Venda de uma peça a R$ 200. recebido: null paga tudo, 0 fica a receber. */
async function vender200(s, produto, recebido = 0, forma = recebido === 0 ? null : 'pix') {
  const id = uuid()
  await s.como('vendedor', VENDA_PAG, [id, JSON.stringify([{ produto_id: produto, qtd: 1, preco: 200 }]), forma, recebido])
  return id
}
const RECEBE = 'select receber_venda($1,$2,$3,$4,null)'
const situacao = async (s, id, quem = 'vendedor') => (await s.como(quem, 'select situacao, recebido::float, falta::float from situacao_vendas($1)', [[id]]))[0]
const recebimentos = (s, id) => s.como('admin', 'select id, valor::float, forma, desfeito from recebimentos where venda_id=$1 order by criado_em, valor', [id])
const aReceber = async (s, sku) => (await s.como('vendedor', `select venda_id from historico(null, null, null, null, $1, false, true)`, [sku])).map(r => r.venda_id)
const skuDe = async (s, id) => (await s.como('admin', 'select sku from produtos where id=$1', [id]))[0].sku

test('pagamento: pendente, parcial e pago, com duas formas', () => sessao(async s => {
  const [a] = await pecas(s), sku = await skuDe(s, a)
  const paga = await vender200(s, a, null), v = await vender200(s, a)
  assert.deepEqual(await situacao(s, paga), { situacao: 'pago', recebido: 200, falta: 0 })
  assert.deepEqual(await situacao(s, v), { situacao: 'pendente', recebido: 0, falta: 200 })
  assert.equal((await s.como('admin', 'select pagamento from vendas where id=$1', [v]))[0].pagamento, null)
  assert.deepEqual(await aReceber(s, sku), [v])
  await s.como('vendedor', RECEBE, [uuid(), v, 50, 'pix'])
  assert.deepEqual(await situacao(s, v), { situacao: 'parcial', recebido: 50, falta: 150 })
  assert.deepEqual(await aReceber(s, sku), [v])
  await s.como('dono', RECEBE, [uuid(), v, 150, 'dinheiro'])
  assert.deepEqual(await situacao(s, v), { situacao: 'pago', recebido: 200, falta: 0 })
  assert.deepEqual((await recebimentos(s, v)).map(r => [r.valor, r.forma]), [[50, 'pix'], [150, 'dinheiro']])
  assert.deepEqual(await aReceber(s, sku), [])
  const parte = await vender200(s, a, 80)
  assert.deepEqual(await situacao(s, parte), { situacao: 'parcial', recebido: 80, falta: 120 })
}))

test('pagamento: valor errado ou acima do que falta não grava', () => sessao(async s => {
  const [a] = await pecas(s), v = await vender200(s, a, 50)
  await s.nega('vendedor', /passa do que falta/, RECEBE, [uuid(), v, 150.01, 'pix'])
  for (const x of [0, -1, 0.001, null]) await s.nega('vendedor', /maior que zero/, RECEBE, [uuid(), v, x, 'pix'])
  await s.nega('vendedor', /Escolha o pagamento/, RECEBE, [uuid(), v, 1, null])
  await s.nega('vendedor', '23514', RECEBE, [uuid(), v, 1, 'fiado'])
  await s.nega('vendedor', /não encontrada/, RECEBE, [uuid(), uuid(), 1, 'pix'])
  await s.nega('vendedor', /futuro/, `select receber_venda($1,$2,1,'pix',now() + interval '2 days')`, [uuid(), v])
  const venda200 = (forma, recebido) => [uuid(), JSON.stringify([{ produto_id: a, qtd: 1, preco: 200 }]), forma, recebido]
  for (const x of [200.01, -1]) await s.nega('vendedor', /valor recebido/, VENDA_PAG, venda200('pix', x))
  for (const x of [null, 10]) await s.nega('vendedor', /Escolha o pagamento/, VENDA_PAG, venda200(null, x))
  assert.equal(await saldo(s, a), 9)
  assert.deepEqual(await situacao(s, v), { situacao: 'parcial', recebido: 50, falta: 150 })
}))

test('pagamento: reenviar não recebe de novo', () => sessao(async s => {
  const [a] = await pecas(s), v = await vender200(s, a), outra = await vender200(s, a), r = uuid()
  for (let i = 0; i < 2; i++) await s.como('vendedor', RECEBE, [r, v, 200, 'pix'])
  assert.equal((await recebimentos(s, v)).length, 1)
  await s.nega('vendedor', /já foi usado/, RECEBE, [r, outra, 10, 'pix'])
}))

test('pagamento: venda cancelada devolve as peças e não aceita recebimento', () => sessao(async s => {
  const [a] = await pecas(s), sku = await skuDe(s, a), v = await vender200(s, a), antes = await rel(s)
  const [m] = await s.como('admin', 'select id from movimentos where venda_id=$1', [v])
  await s.nega('vendedor', '42501', 'select estornar($1,$2)', [m.id, ''])
  await s.como('dono', 'select estornar($1,$2)', [m.id, ''])
  assert.equal(await saldo(s, a), 10)
  assert.deepEqual(await situacao(s, v), { situacao: 'cancelada', recebido: 0, falta: 0 })
  await s.nega('dono', /cancelada não aceita/, RECEBE, [uuid(), v, 10, 'pix'])
  assert.deepEqual(await aReceber(s, sku), [])
  assert.equal(Math.round((await rel(s)).a_receber - antes.a_receber), -200)
}))

test('pagamento: só dono e admin desfazem, e o registro continua', () => sessao(async s => {
  const [a] = await pecas(s), v = await vender200(s, a, 200)
  const [r] = await recebimentos(s, v)
  for (const quem of ['vendedor', 'leitor', 'pendente', 'anonimo']) await s.nega(quem, '42501', 'select desfazer_recebimento($1)', [r.id])
  await s.como('dono', 'select desfazer_recebimento($1)', [r.id])
  assert.deepEqual(await situacao(s, v), { situacao: 'pendente', recebido: 0, falta: 200 })
  assert.deepEqual(await recebimentos(s, v), [{ ...r, desfeito: true }])
  await s.nega('dono', /já foi desfeito/, 'select desfazer_recebimento($1)', [r.id])
  await s.nega('dono', /não encontrado/, 'select desfazer_recebimento($1)', [uuid()])
  const novo = uuid()
  await s.como('vendedor', RECEBE, [novo, v, 200, 'credito'])
  await s.como('mantenedor', 'select desfazer_recebimento($1)', [novo])
  assert.equal((await situacao(s, v)).situacao, 'pendente')
}))

test('pagamento: leitor não vê recebimentos nem situação, e ninguém grava direto', () => sessao(async s => {
  const [a] = await pecas(s), sku = await skuDe(s, a), v = await vender200(s, a, 50)
  for (const quem of ['dono', 'vendedor', 'mantenedor']) {
    assert.ok((await s.como(quem, 'select id from recebimentos where venda_id=$1', [v])).length)
    assert.equal((await situacao(s, v, quem)).situacao, 'parcial')
  }
  for (const quem of ['leitor', 'pendente']) {
    assert.equal((await s.como(quem, 'select * from recebimentos')).length, 0)
    assert.equal(await situacao(s, v, quem), undefined)
    assert.equal((await s.como(quem, 'select * from historico(null, null, null, null, $1, false, true)', [sku])).length, 0)
    await s.nega(quem, '42501', RECEBE, [uuid(), v, 1, 'pix'])
  }
  const r = await rel(s, 'leitor')
  assert.equal(r.a_receber, null); assert.deepEqual(r.pagamentos, [])
  await s.nega('anonimo', '42501', 'select * from recebimentos')
  await s.nega('anonimo', '42501', 'select * from situacao_vendas($1)', [[v]])
  await s.nega('anonimo', '42501', RECEBE, [uuid(), v, 1, 'pix'])
  for (const quem of ['dono', 'vendedor']) {
    await s.nega(quem, '42501', 'update recebimentos set valor = 1')
    await s.nega(quem, '42501', 'delete from recebimentos')
    await s.nega(quem, '42501', `insert into recebimentos (id, venda_id, valor, forma, data, usuario_nome) values ($1,$2,1,'pix',now(),'x')`, [uuid(), v])
    await s.nega(quem, '42501', 'select privado.quitar_vendas()')
  }
}))

test('pagamento: fechar a bolsa a receber, em parte ou pago', () => sessao(async s => {
  const [a] = await pecas(s), bolsa = uuid(), depois = uuid(), parte = uuid(), pago = uuid()
  await s.como('vendedor', ABRE, abre([[a, 3]], { id: bolsa }))
  const FECHA_PAG = 'select fechar_bolsa($1,$2,$3,$4,$5,$6)'
  const um = [[a, 0, 1]]
  await s.nega('vendedor', /valor recebido/, FECHA_PAG, [...fecha(bolsa, um), 101])
  await s.como('vendedor', FECHA_PAG, [...fecha(bolsa, um, { id: depois, pag: null }), 0])
  await s.como('vendedor', FECHA_PAG, [...fecha(bolsa, um, { id: parte }), 30])
  await s.como('vendedor', FECHA, fecha(bolsa, um, { id: pago }))
  assert.deepEqual(await situacao(s, depois), { situacao: 'pendente', recebido: 0, falta: 100 })
  assert.deepEqual(await situacao(s, parte), { situacao: 'parcial', recebido: 30, falta: 70 })
  assert.deepEqual(await situacao(s, pago), { situacao: 'pago', recebido: 100, falta: 0 })
}))

test('pagamento: relatório mantém o total vendido e separa o que falta', () => sessao(async s => {
  const [a] = await pecas(s), marca = (await s.como('admin', 'select marca from produtos where id=$1', [a]))[0].marca
  const daMarca = async () => (await s.como('dono', `select relatorio(${HOJE}, $1) r`, [marca]))[0].r
  await vender200(s, a, null); await vender200(s, a, 50); await vender200(s, a)
  const r = await daMarca()
  assert.equal(r.faturamento, 600); assert.equal(r.a_receber, 350)
  assert.deepEqual(r.pagamentos, [{ nome: 'areceber', valor: 350 }, { nome: 'pix', valor: 250 }])
}))

test('pagamento: planilha traz situação e falta sem repetir o valor', () => sessao(async s => {
  const [a, b] = await pecas(s), v = uuid(), marca = (await s.como('admin', 'select marca from produtos where id=$1', [a]))[0].marca
  await s.como('vendedor', VENDA_PAG, [v, JSON.stringify([{ produto_id: a, qtd: 1, preco: 100 }, { produto_id: b, qtd: 2, preco: 100 }]), 'pix', 200])
  const linhas = await s.como('vendedor', `select x.situacao, x.falta::float, x.pagamento from exportar_historico(${HOJE}, 'saida') x where x.marca=$1`, [marca])
  assert.deepEqual(linhas.map(l => [l.situacao, l.pagamento]), [['parcial', 'pix'], ['parcial', 'pix']])
  assert.equal(Math.round(linhas.reduce((t, l) => t + l.falta, 0) * 100), 10000)
  // Movimento sem venda fica sem situação e sem valor a receber.
  const entradas = await s.como('vendedor', `select x.situacao, x.falta from exportar_historico(${HOJE}, 'entrada') x where x.marca=$1`, [marca])
  assert.deepEqual(entradas, [{ situacao: '', falta: null }, { situacao: '', falta: null }])
}))

test('pagamento: vendas antigas viram pagas e o backup guarda os recebimentos', () => sessao(async s => {
  const [a] = await pecas(s), v = await vender200(s, a, 50), [r] = await recebimentos(s, v)
  await s.como('dono', 'select desfazer_recebimento($1)', [r.id])
  await s.como('vendedor', RECEBE, [uuid(), v, 20, 'debito'])
  const b = (await s.como('dono', 'select baixar_backup() b'))[0].b
  assert.equal(b.recebimentos.filter(x => x.venda_id === v).length, 2)
  const limpar = async () => { for (const t of ['movimento_custos', 'movimentos', 'encomendas', 'recebimentos', 'vendas', 'bolsa_itens', 'bolsas', 'clientes', 'produto_custos', 'produtos']) await s.como('admin', `delete from ${t}`) }
  await limpar()
  await s.como('dono', 'select restaurar_backup($1)', [b])
  assert.deepEqual(await situacao(s, v), { situacao: 'parcial', recebido: 20, falta: 180 })
  await limpar()
  const { recebimentos: _, ...v4 } = { ...b, versao: 4 }
  await s.como('dono', 'select restaurar_backup($1)', [v4])
  assert.deepEqual(await situacao(s, v), { situacao: 'pago', recebido: 200, falta: 0 })
  assert.deepEqual((await recebimentos(s, v)).map(x => [x.valor, x.forma]), [[200, 'pix']])
}))

test('dois recebimentos do total ao mesmo tempo: só um passa', async () => {
  const [a] = await sessao(s => pecas(s, 1, 5), true)
  const v = await sessao(s => vender200(s, a), true)
  const r = await todas(Array.from({ length: 8 }, () => s => s.como('vendedor', RECEBE, [uuid(), v, 200, 'pix'])))
  assert.equal(r.filter(x => x === 'ok').length, 1, r.join(' | '))
  assert.equal((await pool.query('select sum(valor)::float t from recebimentos where venda_id=$1', [v])).rows[0].t, 200)
})

// ---------- Banners da vitrine ----------
const BANNER = 'select salvar_banner($1,$2)'
const dadosBanner = o => JSON.stringify({ foto: 'b.jpg', titulo: 'Verão', subtitulo: 'Peças leves', botao: 'Ver vestidos', destino_tipo: 'categoria', destino_valor: 'Vestidos', ...o })

test('banners: só dono mexe; anônimo vê só os ativos, em ordem e sem a tabela', () => sessao(async s => {
  const [a, b, c] = [uuid(), uuid(), uuid()]
  await s.como('dono', BANNER, [a, dadosBanner({ titulo: 'Primeiro' })])
  await s.como('dono', BANNER, [b, dadosBanner({ titulo: 'Segundo', ativo: false })])
  await s.como('dono', BANNER, [c, dadosBanner({ titulo: 'Terceiro', destino_tipo: 'todas', destino_valor: '' })])
  for (const quem of ['vendedor', 'leitor', 'pendente', 'anonimo']) {
    await s.nega(quem, '42501', BANNER, [uuid(), dadosBanner()])
    await s.nega(quem, '42501', 'select ordenar_banners($1)', [[a, b, c]])
    await s.nega(quem, '42501', 'select excluir_banner($1)', [a])
    assert.equal((quem === 'anonimo' ? 0 : (await s.como(quem, 'select * from banners')).length), 0)
  }
  await s.nega('anonimo', '42501', 'select * from banners')
  assert.equal((await s.como('dono', 'select * from banners')).length >= 3, true)
  const ver = async () => (await s.como('anonimo', 'select vitrine() as v'))[0].v.banners.map(x => x.titulo)
  assert.deepEqual(await ver(), ['Primeiro', 'Terceiro'])
  assert.deepEqual(Object.keys((await s.como('anonimo', 'select vitrine() as v'))[0].v.banners[0]).sort(),
    ['botao', 'destino_tipo', 'destino_valor', 'foto', 'id', 'subtitulo', 'titulo'])
  // Reordenar: a ordem da lista vale; ativar o segundo e passar ao topo.
  const todos = (await s.como('admin', 'select id from banners order by ordem, id')).map(r => r.id).filter(i => ![a, b, c].includes(i))
  await s.como('dono', BANNER, [b, dadosBanner({ titulo: 'Segundo', ativo: true })])
  await s.como('dono', 'select ordenar_banners($1)', [[c, b, a, ...todos]])
  assert.deepEqual((await ver()).slice(0, 3), ['Terceiro', 'Segundo', 'Primeiro'])
  await s.como('dono', 'select excluir_banner($1)', [b])
  assert.equal((await ver()).includes('Segundo'), false)
}))

test('banner recusa dado inválido e lista de ordem incompleta', () => sessao(async s => {
  await s.nega('dono', /título/, BANNER, [uuid(), dadosBanner({ titulo: ' ' })])
  await s.nega('dono', /foto/, BANNER, [uuid(), dadosBanner({ foto: '' })])
  await s.nega('dono', /Destino/, BANNER, [uuid(), dadosBanner({ destino_tipo: 'site' })])
  await s.nega('dono', /categoria ou a coleção/, BANNER, [uuid(), dadosBanner({ destino_valor: '' })])
  await s.nega('dono', /mudou/, 'select ordenar_banners($1)', [[uuid()]])
}))

// Avise-me (#57): a lista tem nome e telefone da cliente.
test('lista de avise-me: só dono e vendedor leem, marcam e excluem', () => sessao(async s => {
  await s.como('admin', `insert into produtos (nome, marca, cor, tamanho, sku, qtd, minimo, preco, local, foto, na_vitrine) values ('Avise', 'M', 'Azul', 'G', $1, 0, 1, 10, '', 'a.jpg', true)`, [uuid()])
  await s.como('anonimo', 'select pedir_aviso($1,$2,$3,$4,$5,$6,true)', ['Avise', 'M', 'Azul', 'G', 'Ana', '11912345678'])
  for (const quem of ['dono', 'vendedor', 'mantenedor']) assert.equal((await s.como(quem, 'select * from avisos')).length, 1)
  for (const quem of ['leitor', 'pendente']) assert.equal((await s.como(quem, 'select * from avisos')).length, 0)
  await s.nega('anonimo', '42501', 'select * from avisos')
  const [{ id }] = await s.como('admin', 'select id from avisos')
  await s.nega('leitor', /permissão/, 'select marcar_aviso($1, true)', [id])
  await s.nega('leitor', /permissão/, 'select excluir_aviso($1)', [id])
  await s.como('vendedor', 'select marcar_aviso($1, true)', [id])
  assert.ok((await s.como('dono', 'select avisado_em from avisos'))[0].avisado_em)
  await s.como('vendedor', 'select excluir_aviso($1)', [id])
  assert.equal((await s.como('dono', 'select * from avisos')).length, 0)
}))

// ---------- Minha conta da vitrine (#58) ----------
const CONTA = 'select criar_minha_conta($1,$2,$3)'
const MINHA = 'select minha_conta() c'
const SALVAR = 'select salvar_minha_conta($1,$2,$3)'
const minha = async (s, quem = 'cliente') => (await s.como(quem, MINHA))[0].c
const contas = (s, quem = 'admin') => s.como(quem, 'select id, cliente_id from contas_cliente order by criada_em')

test('conta de cliente não tem perfil nem papel e não lê nada do app', () => sessao(async s => {
  await pecas(s)
  assert.equal((await s.como('admin', 'select * from perfis where id = any($1)', [[U.cliente, U.cliente2]])).length, 0)
  assert.equal((await s.como('cliente', 'select privado.papel() p'))[0].p, null)
  // Toda tabela do app tem RLS ligado; o cliente lê zero linhas ou leva 42501.
  assert.deepEqual(await s.como('admin', `select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`), [])
  const tabelas = (await s.como('admin', `select tablename t from pg_tables where schemaname = 'public'`)).map(r => r.t)
  // `loja` é pública de propósito (nome e cor da vitrine).
  for (const t of tabelas.filter(t => t !== 'loja')) {
    await s.como('admin', 'savepoint x')
    await s.como('cliente', `select count(*)::int n from ${t}`).then(r => assert.equal(r[0].n, 0, `${t} mostra linhas a uma cliente`), e => assert.equal(e.code, '42501'))
    await s.como('admin', 'rollback to savepoint x')
  }
  // Funções que a cliente pode chamar: ou são da vitrine, ou conferem o papel por dentro.
  // As que rodam com a permissão de quem chama já passam pelo RLS acima.
  const livres = ['vitrine', 'pedir_aviso', 'minha_conta', 'criar_minha_conta', 'salvar_minha_conta']
  const fs = await s.como('admin', `select p.proname n, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute')`)
  assert.ok(fs.length > 20)
  for (const f of fs.filter(f => !livres.includes(f.n))) assert.match(f.d, /privado\.(exigir|papel)\(/, `${f.n} não confere o papel`)
  await s.nega('cliente', '42501', 'select baixar_backup()')
  await s.nega('cliente', /permissão/, 'select vincular_conta($1,$2)', [U.cliente, uuid()])
}))

test('minha conta: sem login não entra, equipe não usa, cliente sem cadastro recebe null', () => sessao(async s => {
  await s.nega('anonimo', '42501', MINHA)
  await s.nega('anonimo', '42501', CONTA, ['Ana', '11 91234-5678', null])
  for (const quem of ['dono', 'vendedor', 'leitor']) await s.nega(quem, /conta é da equipe/, MINHA)
  assert.equal(await minha(s), null)
  await s.nega('cliente', /Termine seu cadastro/, SALVAR, ['Ana', '11 91234-5678', null])
}))

test('primeiro acesso: telefone e CPF novos criam o cliente e ligam a conta', () => sessao(async s => {
  const f = fone(), c = cpf()
  await s.como('cliente', CONTA, ['  Ana   Souza ', f, c])
  const [conta] = await contas(s)
  assert.ok(conta.cliente_id)
  const cadastro = await cli(s, conta.cliente_id)
  assert.equal(cadastro.nome, 'Ana Souza'); assert.equal(cadastro.cpf, c); assert.match(cadastro.email, /^cliente-.*@example\.test$/)
  assert.equal(cadastro.telefone.replace(/\D/g, ''), f.replace(/\D/g, ''))
  const m = await minha(s)
  assert.equal(m.pendente, false); assert.equal(m.nome, 'Ana Souza'); assert.deepEqual([m.compras, m.encomendas, m.bolsas], [[], [], []])
  // Repetir o envio não duplica.
  await s.como('cliente', CONTA, ['Outra', fone(), null])
  assert.equal((await contas(s)).length, 1)
  // A equipe vê o cliente novo; a cliente não tem acesso a clientes.
  assert.equal((await s.como('vendedor', 'select id from clientes where id=$1', [conta.cliente_id])).length, 1)
  assert.equal((await s.como('cliente', 'select 1 from contas_cliente').catch(() => [])).length, 0)
}))

test('primeiro acesso: CPF opcional e dados inválidos recusados', () => sessao(async s => {
  await s.nega('cliente', /seu nome/, CONTA, ['  ', fone(), null])
  await s.nega('cliente', /telefone válido/, CONTA, ['Ana', '123', null])
  await s.nega('cliente', /CPF inválido/, CONTA, ['Ana', fone(), '11111111111'])
  await s.como('cliente', CONTA, ['Ana', '+55 (11) 91234-5678', ''])
  assert.equal((await minha(s)).telefone, '(11) 91234-5678')
  assert.equal((await minha(s)).cpf, null)
}))

test('telefone ou CPF já cadastrados deixam a conta pendente, vendo só os próprios dados', () => sessao(async s => {
  const f = fone(), c = cpf()
  const existente = await novoCliente(s, { nome: 'Cliente da loja', telefone: f, cpf: c })
  const antes = (await s.como('admin', 'select count(*)::int n from clientes'))[0].n
  await s.como('cliente', CONTA, ['Ana Nova', f.replace(/\D/g, ''), null])
  await s.como('cliente2', CONTA, ['Bia Nova', fone(), c])
  assert.equal((await s.como('admin', 'select count(*)::int n from clientes'))[0].n, antes, 'nenhum cliente foi criado')
  for (const [quem, nome] of [['cliente', 'Ana Nova'], ['cliente2', 'Bia Nova']]) {
    const m = await minha(s, quem)
    assert.deepEqual([m.pendente, m.nome, m.compras, m.encomendas, m.bolsas], [true, nome, [], [], []])
    assert.notEqual(m.nome, 'Cliente da loja')
  }
  assert.equal((await contas(s)).filter(x => !x.cliente_id).length, 2)
  // A equipe liga a conta ao cliente certo.
  await s.nega('leitor', /permissão/, 'select vincular_conta($1,$2)', [U.cliente, existente])
  await s.nega('vendedor', /Cliente não encontrado/, 'select vincular_conta($1,$2)', [U.cliente, uuid()])
  await s.como('vendedor', 'select vincular_conta($1,$2)', [U.cliente, existente])
  const m = await minha(s)
  assert.deepEqual([m.pendente, m.nome, m.cpf], [false, 'Cliente da loja', c])
  assert.match((await cli(s, existente)).email, /^cliente-/)
  await s.nega('vendedor', /já está ligada/, 'select vincular_conta($1,$2)', [U.cliente, existente])
}))

test('conta pendente vira cliente novo pela equipe, e o cliente excluído a deixa pendente', () => sessao(async s => {
  const f = fone()
  await novoCliente(s, { nome: 'Dona do telefone', telefone: f })
  await s.como('cliente', CONTA, ['Outra pessoa', f, null])
  await s.nega('vendedor', /esse telefone/, 'select criar_cliente_da_conta($1,$2)', [U.cliente, { nome: 'Outra pessoa', telefone: f }])
  const novo = (await s.como('vendedor', 'select criar_cliente_da_conta($1,$2) id', [U.cliente, { nome: 'Outra pessoa', telefone: fone() }]))[0].id
  assert.equal((await minha(s)).pendente, false)
  await s.nega('leitor', /permissão/, 'select criar_cliente_da_conta($1,$2)', [U.cliente, { nome: 'x' }])
  await s.nega('vendedor', '42501', 'select excluir_cliente($1)', [novo])
  await s.como('dono', 'select excluir_cliente($1)', [novo])
  assert.equal((await minha(s)).pendente, true)
  assert.deepEqual((await contas(s)).map(x => x.cliente_id), [null])
}))

test('editar os dados vale para o cadastro, com telefone e CPF únicos e sem revelar de quem são', () => sessao(async s => {
  const outro = await novoCliente(s, { nome: 'Outra cliente', telefone: '11 98888-7777', cpf: cpf() })
  const { cpf: cpfOutro } = await cli(s, outro)
  await s.como('cliente', CONTA, ['Ana', fone(), null])
  const novoCpf = cpf(), novoFone = fone()
  await s.como('cliente', SALVAR, ['Ana Maria', novoFone, novoCpf])
  const [{ cliente_id }] = await contas(s)
  const c = await cli(s, cliente_id)
  assert.deepEqual([c.nome, c.cpf, c.telefone.replace(/\D/g, '')], ['Ana Maria', novoCpf, novoFone.replace(/\D/g, '')])
  await s.nega('cliente', /Não foi possível usar esse telefone ou CPF/, SALVAR, ['Ana', '(11) 98888-7777', null])
  await s.nega('cliente', /Não foi possível usar esse telefone ou CPF/, SALVAR, ['Ana', fone(), cpfOutro])
  await s.nega('cliente', /CPF inválido/, SALVAR, ['Ana', fone(), '123'])
  // Pode manter os próprios dados.
  await s.como('cliente', SALVAR, ['Ana Maria', novoFone, novoCpf])
  // Uma cliente não mexe no cadastro de outra: cada função só olha a conta de quem chama.
  await s.como('cliente2', CONTA, ['Bia', fone(), null])
  await s.como('cliente2', SALVAR, ['Bia Souza', fone(), null])
  assert.equal((await cli(s, cliente_id)).nome, 'Ana Maria')
}))

test('conta pendente que edita para telefone livre é ligada sozinha', () => sessao(async s => {
  const f = fone()
  await novoCliente(s, { nome: 'Dona', telefone: f })
  await s.como('cliente', CONTA, ['Ana', f, null])
  assert.equal((await minha(s)).pendente, true)
  await s.nega('cliente', /Não foi possível usar/, SALVAR, ['Ana', f, null])
  await s.como('cliente', SALVAR, ['Ana', fone(), null])
  const m = await minha(s)
  assert.deepEqual([m.pendente, m.nome], [false, 'Ana'])
}))

test('histórico: só compras não estornadas, encomendas e bolsas em aberto da própria cliente, sem dados internos', () => sessao(async s => {
  const [a, b] = await pecas(s, 2, 20)
  await s.como('cliente', CONTA, ['Ana', fone(), null])
  await s.como('cliente2', CONTA, ['Bia', fone(), null])
  const [{ cliente_id: ana }, { cliente_id: bia }] = await contas(s)
  const v1 = uuid(), v2 = uuid(), v3 = uuid()
  const vender = (id, itens, cliente_id) => s.como('vendedor', 'select registrar_venda($1,$2,$3,$4,$5,$6,null,$7)', [id, JSON.stringify(itens.map(([produto_id, qtd, preco = 100]) => ({ produto_id, qtd, preco }))), 'pix', 10, '', '', cliente_id])
  await vender(v1, [[a, 2, 100], [b, 1, 50]], ana)
  await vender(v2, [[a, 1]], ana)
  await vender(v3, [[a, 3]], bia)
  await s.como('dono', 'select estornar((select id from movimentos where venda_id=$1 limit 1), $2)', [v2, 'teste'])
  const enc = { ana: uuid(), recebida: uuid(), bia: uuid() }
  await s.como('vendedor', ENC, [enc.ana, { produto_id: a, qtd: 2, status: 'pedido', cliente_id: ana, obs: 'segredo interno' }])
  await s.como('vendedor', ENC, [enc.recebida, { produto_id: a, qtd: 1, status: 'pedido', cliente_id: ana }])
  await s.como('dono', 'select receber_encomenda($1, 40)', [enc.recebida])
  await s.como('vendedor', ENC, [enc.bia, { produto_id: a, qtd: 1, status: 'apedir', cliente_id: bia }])
  const aberta = uuid(), fechada = uuid()
  await s.como('vendedor', 'select abrir_bolsa($1,$2,$3,$4,$5,$6,$7)', [...abre([[a, 2], [b, 1]], { id: aberta }), ana])
  await s.como('vendedor', 'select abrir_bolsa($1,$2,$3,$4,$5,$6,$7)', [...abre([[b, 1]], { id: fechada, fone: '11 97777-6666' }), ana])
  await s.como('vendedor', 'select fechar_bolsa($1,$2,$3,null,null)', [uuid(), fechada, JSON.stringify([{ produto_id: b, devolvida: 1, vendida: 0 }])])
  await s.como('vendedor', 'select fechar_bolsa($1,$2,$3,null,null)', [uuid(), aberta, JSON.stringify([{ produto_id: a, devolvida: 1, vendida: 0 }])])
  await s.como('vendedor', 'select abrir_bolsa($1,$2,$3,$4,$5,$6,$7)', [...abre([[b, 1]], { id: uuid(), fone: '11 96666-5555' }), bia])

  const m = await minha(s)
  assert.equal(m.compras.length, 1, 'a venda estornada e a venda de outra cliente não aparecem')
  assert.equal(m.compras[0].valor, 240)
  assert.deepEqual(m.compras[0].pecas.map(p => p.qtd).sort(), [1, 2])
  assert.deepEqual(m.encomendas.map(e => [e.qtd, e.status]), [[2, 'pedido']])
  assert.equal(m.bolsas.length, 1)
  assert.deepEqual(m.bolsas[0].pecas.map(p => p.qtd).sort(), [1, 1], 'só o que ainda está com ela')
  // Nada interno vaza: só estes campos.
  assert.deepEqual(Object.keys(m).sort(), ['bolsas', 'compras', 'cpf', 'email', 'encomendas', 'nome', 'pendente', 'telefone'])
  assert.deepEqual(Object.keys(m.compras[0]).sort(), ['data', 'pecas', 'valor'])
  assert.deepEqual(Object.keys(m.compras[0].pecas[0]).sort(), ['nome', 'qtd'])
  assert.deepEqual(Object.keys(m.encomendas[0]).sort(), ['data', 'nome', 'qtd', 'status'])
  assert.deepEqual(Object.keys(m.bolsas[0]).sort(), ['pecas', 'prazo', 'saida'])
  assert.deepEqual(Object.keys(m.bolsas[0].pecas[0]).sort(), ['nome', 'qtd'])
  const texto = JSON.stringify(m)
  assert.ok(!/segredo interno|sku|custo/i.test(texto))
  // A outra cliente vê só o que é dela.
  const n = await minha(s, 'cliente2')
  assert.deepEqual([n.compras.length, n.compras[0].valor, n.encomendas.length, n.bolsas.length], [1, 290, 1, 1])
}))

test('avise-me pedido com a cliente logada fica ligado à conta e ao cadastro', () => sessao(async s => {
  await s.como('admin', `insert into produtos (nome, marca, cor, tamanho, sku, qtd, minimo, preco, local, foto, na_vitrine) values ('Avise C', 'M', 'Azul', 'G', $1, 0, 1, 10, '', 'a.jpg', true)`, [uuid()])
  const PEDIR = 'select pedir_aviso($1,$2,$3,$4,$5,$6,true)'
  await s.como('anonimo', PEDIR, ['Avise C', 'M', 'Azul', 'G', 'Visitante', '11911110000'])
  await s.como('cliente', CONTA, ['Ana', fone(), null])
  await s.como('cliente', PEDIR, ['Avise C', 'M', 'Azul', 'G', 'Ana', '11922220000'])
  const [{ cliente_id }] = await contas(s)
  const lista = await s.como('admin', 'select cliente_nome, conta_id, cliente_id from avisos order by criado_em')
  assert.deepEqual(lista.map(a => [a.cliente_nome, a.conta_id, a.cliente_id]), [['Visitante', null, null], ['Ana', U.cliente, cliente_id]])
}))
