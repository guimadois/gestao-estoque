// Regras do banco para a vitrine pública (issue #55), em um Supabase temporário. Nunca usa o banco da loja.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import pg from 'pg'

const url = process.env.DB_TESTE || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Os testes só rodam em banco local.')
const pool = new pg.Pool({ connectionString: url, max: 3 })
after(() => pool.end())

/** Transação que sempre desfaz. */
async function sessao(fn) {
  const c = await pool.connect()
  try {
    await c.query('begin')
    return await fn({
      admin: async (sql, args = []) => { await c.query('reset role'); return (await c.query(sql, args)).rows },
      anonimo: async (sql, args = []) => { await c.query('reset role'); await c.query(`set local role anon`); return (await c.query(sql, args)).rows },
    })
  } finally { await c.query('rollback').catch(() => {}); c.release() }
}
const PECA = `insert into produtos (nome, marca, cor, tamanho, sku, qtd, minimo, preco, local, foto, na_vitrine, categoria)
  values ($1, 'Marca', $2, $3, $4, $5, 2, 99.9, 'Arara 3', $6, $7, 'Vestidos')`

test('vitrine mostra só peças marcadas e com foto, um item por cor, sem dados internos', () => sessao(async s => {
  await s.admin(PECA, ['Vestido Zeta', 'Azul', 'P', 'ZZ-AZ-P', 5, 'a.jpg', true])
  await s.admin(PECA, ['Vestido Zeta', 'Azul', 'M', 'ZZ-AZ-M', 2, null, true])
  await s.admin(PECA, ['Vestido Zeta', 'Azul', 'G', 'ZZ-AZ-G', 0, null, true])
  await s.admin(PECA, ['Vestido Zeta', 'Rosa', 'P', 'ZZ-RO-P', 5, 'b.jpg', false])
  await s.admin(PECA, ['Vestido Zeta', 'Verde', 'P', 'ZZ-VE-P', 5, null, true])
  const [{ vitrine }] = await s.anonimo('select public.vitrine() as vitrine')
  const minhas = vitrine.pecas.filter(p => p.nome === 'Vestido Zeta')
  assert.equal(minhas.length, 1, 'só a cor azul: rosa não está marcada e verde não tem foto')
  const [p] = minhas
  assert.equal(p.cor, 'Azul')
  assert.equal(p.foto, 'a.jpg')
  assert.deepEqual(p.tamanhos.map(t => [t.tamanho, t.situacao]).sort(), [['G', 'esgotado'], ['M', 'ultimas'], ['P', 'disponivel']])
  assert.deepEqual(Object.keys(p).sort(), ['categoria', 'colecao', 'cor', 'foto', 'marca', 'nome', 'tamanhos'])
  assert.deepEqual(Object.keys(p.tamanhos[0]).sort(), ['preco', 'situacao', 'tamanho'])
  assert.deepEqual(Object.keys(vitrine.loja).sort(), ['cor', 'logo', 'nome', 'whatsapp'])
}))

test('anônimo não lê a tabela de peças, mas chama a vitrine', () => sessao(async s => {
  await assert.rejects(s.anonimo('select * from produtos'), e => e.code === '42501')
  await s.anonimo('select public.vitrine()')
}))

test('peça arquivada sai da vitrine', () => sessao(async s => {
  await s.admin(PECA, ['Vestido Arq', 'Azul', 'P', 'ZZ-ARQ-P', 5, 'a.jpg', true])
  await s.admin(`update produtos set arquivado = true where sku = 'ZZ-ARQ-P'`)
  const [{ vitrine }] = await s.anonimo('select public.vitrine() as vitrine')
  assert.equal(vitrine.pecas.filter(p => p.nome === 'Vestido Arq').length, 0)
}))

test('WhatsApp só aceita número válido', () => sessao(async s => {
  await assert.rejects(s.admin(`update loja set whatsapp = 'abc' where id = 1`), e => e.code === '23514')
  await s.admin(`update loja set whatsapp = '5511912345678' where id = 1`)
}))
