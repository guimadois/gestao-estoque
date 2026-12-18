// Dados fictícios usados no banco local (scripts/local.mjs) e no banco de teste (scripts/teste.mjs).
import { randomUUID as uuid } from 'node:crypto'

export const CONTAS = [['dono', 'Ana Dono'], ['vendedor', 'Bia Vendedora'], ['leitor', 'Caio Leitura'], ['pendente', 'Duda Pendente']]
export const email = papel => `${papel}@teste.local`

// As contas já precisam existir, com os papéis definidos. sb é um cliente com a chave pública.
export async function carregarDados(sb, senha) {
  const ok = ({ data, error }) => { if (error) throw error; return data }
  const rpc = async (nome, args) => ok(await sb.rpc(nome, args))
  const entrar = async papel => ok(await sb.auth.signInWithPassword({ email: email(papel), password: senha }))
  const dia = n => new Date(Date.now() - n * 864e5).toISOString()

  await entrar('dono')
  await rpc('salvar_loja', { p_nome: 'Loja de Teste', p_cor: '#2346c7', p_logo: '', p_whatsapp: '' })
  const MODELOS = [['Legging cós alto', 'Vida Fit', 'Fitness', 49, 119.9], ['Top nadador', 'Vida Fit', 'Fitness', 28, 69.9], ['Vestido midi canelado', 'Aurora', 'Vestidos', 72, 189.9], ['Camiseta básica algodão', 'Aurora', 'Camisetas', 22, 59.9]]
  let n = 0
  for (const [nome, marca, categoria, custo, preco] of MODELOS) {
    const vs = ['Preto', 'Rosa'].flatMap(cor => ['P', 'M', 'G', 'GG'].map(tamanho => ({ cor, tamanho, sku: `TESTE-${++n}`, qtd: 8 })))
    await rpc('cadastrar_produtos', { p_dados: { nome, marca, categoria, custo, preco, minimo: 2, local: 'Arara 1', fornecedor: 'Fornecedor fictício' }, p_variacoes: vs })
  }
  const ps = ok(await sb.from('produtos').select('id,sku,preco').order('sku')).sort((a, b) => a.sku.split('-')[1] - b.sku.split('-')[1])
  const mover = (p, tipo, qtd, valor, motivo) => rpc('registrar_movimento', { p_chave: uuid(), p_produto: p.id, p_tipo: tipo, p_qtd: qtd, p_valor: valor, p_motivo: motivo, p_data: null })
  for (const [i, qtd] of [[2, 1], [5, 0], [12, 2], [19, 0], [26, 1]]) await mover(ps[i], 'ajuste', qtd, 0, 'Contagem fictícia')
  await mover(ps[0], 'entrada', 5, 49, 'NF 0001')
  // Clientes fictícios: um sem telefone, que ganha o número ao abrir a bolsa.
  const CLIENTES = [['Maria Fictícia', '(11) 90000-0001', 'maria@exemplo.com'], ['Joana Fictícia', '(11) 90000-0002', ''], ['Paula Fictícia', '', '']]
  const cl = []
  for (const [nome, telefone, email] of CLIENTES) cl.push(await rpc('salvar_cliente', { p_id: uuid(), p_dados: { nome, telefone, email } }))
  const encomendar = (i, status, cliente_id) => rpc('salvar_encomenda', { p_id: uuid(), p_dados: { produto_id: ps[i].id, qtd: 4, cliente_id, obs: '', status } })
  await encomendar(2, 'apedir', cl[0])
  await encomendar(19, 'pedido', null)

  await entrar('vendedor')
  const PAG = ['pix', 'credito', 'dinheiro', 'debito']
  for (let i = 0; i < 12; i++) {
    const p = ps[[0, 1, 3, 8, 9, 10, 16, 17, 24, 25, 27, 4][i]]
    await rpc('registrar_venda', { p_id: uuid(), p_itens: [{ produto_id: p.id, qtd: 1 + i % 2, preco: p.preco }], p_pagamento: PAG[i % 4], p_desconto: i % 3 ? 0 : 5, p_cliente: '', p_cliente_id: i % 2 ? cl[i % 3] : null, p_motivo: '', p_data: i ? dia(i * 2) : null,
      // Uma venda a receber e uma paga em parte, para testar o recebimento.
      p_recebido: i === 1 ? 0 : i === 3 ? 50 : null })
  }
  await mover(ps[0], 'devolucao', 1, ps[0].preco, 'Troca fictícia')
  const emprestar = (i, cliente, saida, prazo) => rpc('abrir_bolsa', { p_id: uuid(), p_itens: [{ produto_id: ps[i].id, qtd: 1 }, { produto_id: ps[i + 1].id, qtd: 2 }], p_cliente: '', p_telefone: '(11) 90000-0003', p_cliente_id: cliente, p_saida: dia(saida), p_prazo: dia(prazo).slice(0, 10) })
  await emprestar(8, cl[1], 1, -2)
  await emprestar(16, cl[2], 7, 4)
  await sb.auth.signOut()
}
