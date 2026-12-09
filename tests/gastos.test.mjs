// Regras do banco para Gastos (issue #36), em um Supabase temporário. Nunca usa o banco da loja.
import assert from 'node:assert/strict'
import { randomUUID as uuid } from 'node:crypto'
import { after, before, test } from 'node:test'
import pg from 'pg'

const url = process.env.DB_TESTE || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Os testes só rodam em banco local.')

const pool = new pg.Pool({ connectionString: url, max: 5 })
const U = { dono: uuid(), vendedor: uuid(), leitor: uuid(), mantenedor: uuid() }

/** Transação que sempre desfaz. `quem` é um papel de U, 'anonimo' ou 'admin' (dono do banco, sem RLS). */
async function sessao(fn) {
  const c = await pool.connect()
  const entrar = async quem => {
    await c.query('reset role')
    if (quem === 'admin') return
    const claims = quem === 'anonimo' ? { role: 'anon' } : { sub: U[quem], role: 'authenticated' }
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
    await c.query(`set local role ${quem === 'anonimo' ? 'anon' : 'authenticated'}`)
  }
  try {
    await c.query('begin')
    // As contas existem só dentro da transação: não sobra dono no banco para os outros arquivos de teste.
    for (const [nome, id] of Object.entries(U)) {
      await c.query(`insert into auth.users (id, instance_id, aud, role, email) values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2)`, [id, `${nome}-${id}@example.test`])
      await c.query('update perfis set papel=$2, ativo=true, trocar_senha=false where id=$1', [id, nome === 'mantenedor' ? 'admin' : nome])
    }
    const s = {
      como: async (quem, sql, args = []) => { await entrar(quem); return (await c.query(sql, args)).rows },
      nega: async (quem, erro, sql, args = []) => {
        await c.query('savepoint s'); await entrar(quem)
        await assert.rejects(c.query(sql, args), e => { assert.equal(e.code, erro, `erro inesperado: ${e.code} ${e.message}`); return true })
        await c.query('rollback to savepoint s')
      },
    }
    return await fn(s)
  } finally { await c.query('rollback').catch(() => {}); c.release() }
}

after(() => pool.end())

const CATEGORIA = `(select id from categorias_gasto where nome = 'Outros')`
const GASTO = `insert into gastos (descricao, valor, data, categoria_id, comprador_id, comprador_nome) values ($1, $2, '2026-12-05', ${CATEGORIA}, $3, $4) returning id`
const gasto = (valor = 10, id = U.dono, nome = null) => ['gelo 10kg', valor, id, nome]
const EVENTO = `insert into eventos (nome, data, box) values ('Open', '2026-12-05', 'Box Norte') returning id`

test('categorias iniciais existem', () => sessao(async s => {
  const r = await s.como('dono', 'select nome from categorias_gasto order by nome')
  assert.deepEqual(r.map(x => x.nome), ['Equipamento', 'Insumo de evento', 'Material da loja', 'Outros'])
}))

test('dono e admin leem e gravam gastos, eventos e categorias', () => sessao(async s => {
  for (const quem of ['dono', 'mantenedor']) {
    const [ev] = await s.como(quem, EVENTO)
    const [g] = await s.como(quem, `insert into gastos (descricao, valor, data, categoria_id, evento_id, comprador_nome) values ('leite', 12.5, '2026-12-05', ${CATEGORIA}, $1, 'Ana') returning id, criado_por`, [ev.id])
    assert.equal(g.criado_por, U[quem])
    assert.equal((await s.como(quem, 'select * from gastos where id=$1', [g.id])).length, 1)
    assert.equal((await s.como(quem, 'update gastos set valor = 20 where id=$1 returning 1', [g.id])).length, 1)
    assert.equal((await s.como(quem, 'delete from gastos where id=$1 returning 1', [g.id])).length, 1)
    assert.equal((await s.como(quem, 'delete from eventos where id=$1 returning 1', [ev.id])).length, 1)
  }
  await s.como('dono', `insert into categorias_gasto (nome) values ('Brinde')`)
  assert.equal((await s.como('dono', `update categorias_gasto set ativa = false where nome = 'Brinde' returning 1`)).length, 1)
}))

test('vendedor e leitor não leem nem gravam nada', () => sessao(async s => {
  const [ev] = await s.como('dono', EVENTO)
  const [g] = await s.como('dono', GASTO, gasto())
  for (const quem of ['vendedor', 'leitor']) {
    for (const t of ['gastos', 'eventos', 'categorias_gasto']) assert.equal((await s.como(quem, `select * from ${t}`)).length, 0, `${quem} leu ${t}`)
    await s.nega(quem, '42501', GASTO, gasto())
    await s.nega(quem, '42501', `insert into eventos (nome, data, box) values ('X', '2026-12-05', 'Box')`)
    await s.nega(quem, '42501', `insert into categorias_gasto (nome) values ('Nova')`)
    // A política esconde as linhas: o comando roda, mas não alcança nenhuma.
    for (const sql of [`update gastos set valor = 99`, `update eventos set nome = 'Y'`, `update categorias_gasto set nome = 'Z'`,
      'delete from gastos', 'delete from eventos']) {
      assert.equal((await s.como(quem, sql + ' returning 1')).length, 0, `${quem}: ${sql}`)
    }
  }
  assert.equal(Number((await s.como('admin', 'select valor from gastos where id=$1', [g.id]))[0].valor), 10)
  assert.equal((await s.como('admin', 'select nome from eventos where id=$1', [ev.id]))[0].nome, 'Open')
}))

test('sem login não lê nem grava', () => sessao(async s => {
  for (const t of ['gastos', 'eventos', 'categorias_gasto']) await s.nega('anonimo', '42501', `select * from ${t}`)
  await s.nega('anonimo', '42501', GASTO, gasto())
}))

test('criado_por não pode ser escolhido pelo app', () => sessao(async s => {
  await s.nega('dono', '42501', `insert into gastos (descricao, valor, data, categoria_id, comprador_nome, criado_por) values ('x', 1, '2026-12-05', ${CATEGORIA}, 'Ana', $1)`, [U.vendedor])
  const [g] = await s.como('dono', GASTO, gasto())
  await s.nega('dono', '42501', `update gastos set criado_por = $2 where id = $1`, [g.id, U.vendedor])
}))

test('comprador: uma pessoa ou um nome, nunca os dois nem nenhum', () => sessao(async s => {
  await s.como('dono', GASTO, gasto(10, U.dono, null))
  await s.como('dono', GASTO, gasto(10, null, 'Ana'))
  await s.nega('dono', '23514', GASTO, gasto(10, null, null))
  await s.nega('dono', '23514', GASTO, gasto(10, U.dono, 'Ana'))
  await s.nega('dono', '23514', GASTO, gasto(10, null, '   '))
  const [g] = await s.como('dono', GASTO, gasto(10, null, 'Ana'))
  await s.nega('dono', '23514', 'update gastos set comprador_id = $2 where id = $1', [g.id, U.dono])
}))

test('valor maior que zero, com centavos', () => sessao(async s => {
  await s.nega('dono', '23514', GASTO, gasto(0))
  await s.nega('dono', '23514', GASTO, gasto(-5))
  const [g] = await s.como('dono', GASTO, gasto(19.9))
  await s.nega('dono', '23514', 'update gastos set valor = 0 where id = $1', [g.id])
  assert.equal((await s.como('dono', 'select valor from gastos where id=$1', [g.id]))[0].valor, '19.90')
}))

test('nome de categoria é único sem diferenciar maiúsculas', () => sessao(async s => {
  await s.nega('dono', '23505', `insert into categorias_gasto (nome) values ('outros')`)
  await s.nega('dono', '23505', `insert into categorias_gasto (nome) values ('EQUIPAMENTO')`)
  await s.como('dono', `insert into categorias_gasto (nome) values ('Brinde')`)
  await s.nega('dono', '23505', `update categorias_gasto set nome = 'material da loja' where nome = 'Brinde'`)
  // Desativada continua ocupando o nome.
  await s.como('dono', `update categorias_gasto set ativa = false where nome = 'Brinde'`)
  await s.nega('dono', '23505', `insert into categorias_gasto (nome) values ('BRINDE')`)
  // Renomear para o mesmo nome, só trocando as letras, é permitido.
  assert.equal((await s.como('dono', `update categorias_gasto set nome = 'brinde' where nome = 'Brinde' returning 1`)).length, 1)
}))

test('evento com gastos não pode ser apagado, sem gastos pode', () => sessao(async s => {
  const [ev] = await s.como('dono', EVENTO)
  const [g] = await s.como('dono', `insert into gastos (descricao, valor, data, categoria_id, evento_id, comprador_nome) values ('gelo', 10, '2026-12-05', ${CATEGORIA}, $1, 'Ana') returning id`, [ev.id])
  await s.nega('dono', '23503', 'delete from eventos where id = $1', [ev.id])
  await s.como('dono', 'delete from gastos where id = $1', [g.id])
  assert.equal((await s.como('dono', 'delete from eventos where id = $1 returning 1', [ev.id])).length, 1)
}))

test('categoria e pessoa com gastos não somem', () => sessao(async s => {
  await s.como('dono', GASTO, gasto(10, U.vendedor))
  await s.nega('dono', '42501', `delete from categorias_gasto where nome = 'Outros'`)
  await s.nega('admin', '23503', `delete from categorias_gasto where nome = 'Outros'`)
  await s.nega('admin', '23503', 'delete from perfis where id = $1', [U.vendedor])
}))

test('data é um dia, sem fuso: último dia do mês à noite fica no mês certo', () => sessao(async s => {
  const [g] = await s.como('dono', `insert into gastos (descricao, valor, data, categoria_id, comprador_nome) values ('tarde', 5, '2026-11-30', ${CATEGORIA}, 'Ana') returning data::text`)
  assert.equal(g.data, '2026-11-30')
  await s.como('admin', `set local timezone = 'Pacific/Kiritimati'`)
  assert.equal((await s.como('dono', `select count(*)::int n from gastos where data >= '2026-11-01' and data < '2026-12-01'`))[0].n, 1)
  assert.equal((await s.como('dono', `select count(*)::int n from gastos where data >= '2026-12-01'`))[0].n, 0)
}))

test('observação: grava, edita, aceita vazia e recusa mais de 400 caracteres (issue #44)', () => sessao(async s => {
  const INSERIR = `insert into gastos (descricao, valor, data, categoria_id, comprador_id, obs) values ('gelo', 10, '2026-12-05', ${CATEGORIA}, $1, $2) returning id, obs`
  // Sem observação, o gasto fica com texto vazio.
  const [sem] = await s.como('dono', GASTO, gasto())
  assert.equal((await s.como('dono', 'select obs from gastos where id=$1', [sem.id]))[0].obs, '')
  // Grava e edita, inclusive no limite de 400 caracteres.
  const [g] = await s.como('dono', INSERIR, [U.dono, 'nota fiscal 123'])
  assert.equal(g.obs, 'nota fiscal 123')
  assert.equal((await s.como('mantenedor', 'update gastos set obs=$2 where id=$1 returning obs', [g.id, 'x'.repeat(400)]))[0].obs.length, 400)
  assert.equal((await s.como('dono', `update gastos set obs='' where id=$1 returning obs`, [g.id]))[0].obs, '')
  // Mais de 400 e texto com espaço nas pontas são recusados (check 23514), no insert e no update.
  await s.nega('dono', '23514', INSERIR, [U.dono, 'x'.repeat(401)])
  await s.nega('dono', '23514', 'update gastos set obs=$2 where id=$1', [g.id, 'x'.repeat(401)])
  await s.nega('dono', '23514', INSERIR, [U.dono, ' com espaço '])
  // Quem não é dono nem admin não grava a observação.
  await s.nega('vendedor', '42501', INSERIR, [U.vendedor, 'oi'])
}))
