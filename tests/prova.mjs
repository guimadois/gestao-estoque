// Estraga uma regra por vez no banco temporário. Se os testes não falharem, a prova falha.
import { spawnSync } from 'node:child_process'
import pg from 'pg'

const url = process.env.DB_TESTE || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('A prova só roda em banco local.')

const ESTRAGOS = [
  ['vendas simultâneas sem fila', 'privado.mover', ' for update', '', /not ok .*20 vendas simultâneas/],
  ['reenvio vende de novo', 'public.registrar_venda', 'if exists (select 1 from public.vendas where id = p_id) then return p_id; end if;', '', /not ok .*não repete no reenvio/],
  ['vendedor vê o lucro', 'public.relatorio', `v_dono := privado.papel() = 'dono'`, 'v_dono := true', /not ok .*nem vê custos/],
  ['vendedor dá entrada', 'public.registrar_movimento', `perform privado.exigir('dono');`, 'null;', /not ok .*não faz tarefas do dono/],
  ['senha provisória dá acesso', 'privado.papel', ' and not trocar_senha', '', /not ok .*senha provisória/],
  ['dono mexe no admin', 'public.salvar_perfil', ` and papel <> 'admin'`, '', /not ok .*ninguém vê, muda nem cria admin/],
  ['reenvio fecha a bolsa de novo', 'public.fechar_bolsa', 'if found and v_bolsa = p_bolsa then return; end if;', '', /not ok .*reenviar a bolsa/],
  ['peça na bolsa some da conta', 'privado.mover', "in ('condicional','retorno') then p_delta", "in ('condicional','retorno') then 0", /not ok .*3 peças, 2 devolvidas/],
  ['vendedor mexe nas grades', 'public.salvar_grade', `perform privado.exigir('dono');`, 'null;', /not ok .*só dono mexe/],
  ['grade aceita meio número', 'public.salvar_grade', "t ~ '[.,]'", 'false', /not ok .*meio número/],
  ['grade aceita tamanho repetido', 'public.salvar_grade', 'count(distinct lower(t))', 'count(t)', /not ok .*recusa tamanho repetido/],
  ['cadastro usa a mesma quantidade em tudo', 'public.cadastrar_produtos', 'r.qtd::int', '1', /not ok .*cada cor e tamanho com a sua quantidade/],
  ['cadastro aceita cor repetida', 'public.cadastrar_produtos', 'having count(*) > 1', 'having false', /not ok .*cor repetida não grava/],
  ['estorno tira de novo', 'privado.estornar_um', '-m.delta', 'm.delta', /not ok .*estorno desfaz/],
  ['vendedor exclui cliente', 'public.excluir_cliente', `perform privado.exigir('dono');`, 'null;', /not ok .*só dono exclui/],
  ['exclusão apaga o cliente', 'public.excluir_cliente', 'update public.clientes set excluido = true where', 'delete from public.clientes where', /not ok .*mantém a linha/],
  ['CPF sem conferir o dígito', 'privado.cpf_valido', 'return (s * 10) % 11 % 10 = d[11];', 'return true;', /not ok .*CPF e e-mail conferidos/],
  ['telefone repetido passa', 'privado.conferir_contato', 'privado.chave_fone(telefone) = privado.chave_fone(p_fone)', 'false', /not ok .*CPF e e-mail conferidos/],
  ['editar encomenda troca o nome gravado', 'public.salvar_encomenda', 'when v_antes.cliente_id = v_cli_id then v_antes.cliente', 'when false then null', /not ok .*nome do momento/],
  ['migração junta telefones diferentes', 'privado.criar_clientes', "privado.chave_fone(telefone),\n", "'x',\n", /not ok .*nomes antigos viram clientes/],
  ['recebe acima do que falta', 'public.receber_venda', 'if v_valor > v_falta then', 'if false then', /not ok .*acima do que falta/],
  ['venda cancelada recebe', 'public.receber_venda', 'if v.estornada_em is not null then', 'if false then', /not ok .*venda cancelada devolve/],
  ['vendedor desfaz recebimento', 'public.desfazer_recebimento', `perform privado.exigir('dono');`, 'null;', /not ok .*só dono e admin desfazem/],
  ['reenvio recebe de novo', 'public.receber_venda', 'if v_outra = p_venda then return p_id; end if;', '', /not ok .*reenviar não recebe/],
  ['cliente da vitrine ganha perfil', 'privado.novo_usuario', "if new.raw_user_meta_data->>'conta' = 'cliente' then return new; end if;", '', /not ok .*conta de cliente não tem perfil/],
  ['conta liga a cliente sem conferir telefone', 'privado.ligar_conta', 'privado.contato_em_uso(null, c.telefone, c.cpf)', 'false', /not ok .*telefone ou CPF já cadastrados/],
  ['leitor liga conta a cliente', 'public.vincular_conta', `perform privado.exigir('dono', 'vendedor');`, 'null;', /not ok .*telefone ou CPF já cadastrados/],
  ['cliente edita para telefone de outra', 'public.salvar_minha_conta', 'if privado.contato_em_uso(v_ativo, d.telefone, d.cpf) then', 'if false then', /not ok .*editar os dados/],
  ['histórico mostra venda estornada', 'public.minha_conta', 'where cliente_id = cl.id and estornada_em is null', 'where cliente_id = cl.id', /not ok .*histórico:/],
  ['histórico mostra encomenda recebida', 'public.minha_conta', "e.status <> 'recebido'", 'true', /not ok .*histórico:/],
]
const c = new pg.Client({ connectionString: url })
await c.connect()
let falhou = false
for (const [nome, funcao, de, para, esperado] of ESTRAGOS) {
  const { rows } = await c.query('select pg_get_functiondef($1::regproc) d', [funcao])
  const original = rows[0].d
  if (!original.includes(de)) throw new Error(`${nome}: trecho não encontrado em ${funcao}`)
  await c.query(original.replace(de, () => para))
  const r = spawnSync('node', ['--test', '--test-reporter=tap', 'tests/regras.test.mjs'], { encoding: 'utf8' })
  await c.query(original)
  const pegou = r.status !== 0 && esperado.test(r.stdout)
  console.log(`${pegou ? 'PEGOU' : 'NÃO PEGOU'}: ${nome}`)
  if (!pegou) { falhou = true; console.log(r.stdout.slice(-3000)) }
}
await c.end()
process.exit(falhou ? 1 : 0)
