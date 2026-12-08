// Banco de teste na nuvem, usado pelos previews da Vercel. Nunca usa o banco da loja.
//   npm run teste:migrar  aplica as migrations que faltam
//   npm run teste:dados   aplica as migrations, apaga os dados e recria contas e dados fictícios
// Precisa de: Node 22+, login na CLI do Supabase (npx supabase login) e as variáveis
//   TESTE_REF    ref do projeto de teste (o nome do projeto precisa terminar em "-teste")
//   TESTE_SENHA  senha das contas de teste, com ao menos 12 caracteres
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { CONTAS, carregarDados, email } from './dados-ficticios.mjs'

const CLI = ['-y', 'supabase@2.122.1']
const REF = process.env.TESTE_REF ?? ''
const SENHA = process.env.TESTE_SENHA ?? ''

// A CLI grava qual projeto usou na pasta supabase/. Uma cópia temporária evita
// que o repositório fique apontando para o banco de teste.
const PASTA = mkdtempSync(join(tmpdir(), 'gestao-teste-'))
cpSync('supabase/migrations', join(PASTA, 'supabase/migrations'), { recursive: true })
cpSync('supabase/config.toml', join(PASTA, 'supabase/config.toml'))
process.on('exit', () => rmSync(PASTA, { recursive: true, force: true }))

function cli(args, { json = false } = {}) {
  const r = spawnSync('npx', [...CLI, ...args, '--workdir', PASTA], { encoding: 'utf8', stdio: json ? ['ignore', 'pipe', 'inherit'] : 'inherit' })
  if (r.error) throw r.error
  if (r.status) process.exit(r.status)
  return json ? JSON.parse(r.stdout.slice(r.stdout.search(/[[{]/))) : null
}
const sql = consulta => cli(['db', 'query', '--linked', '--project-ref', REF, '-o', 'json', consulta], { json: true })

function conferir() {
  if (!/^[a-z]{20}$/.test(REF)) { console.error('Defina TESTE_REF com o ref do projeto de teste.'); process.exit(1) }
  const p = cli(['projects', 'list', '-o', 'json'], { json: true }).find(x => x.ref === REF)
  if (!p) { console.error(`Projeto ${REF} não encontrado na sua conta do Supabase.`); process.exit(1) }
  // Trava contra apagar o banco da loja por engano.
  if (!p.name.endsWith('-teste')) { console.error(`O projeto "${p.name}" não termina em "-teste". Nada foi feito.`); process.exit(1) }
  console.log(`Projeto de teste: ${p.name} (${REF})`)
}

function migrar() {
  conferir()
  cli(['db', 'push', '--project-ref', REF, '--yes'])
}

async function dados() {
  if (SENHA.length < 12) { console.error('Defina TESTE_SENHA com ao menos 12 caracteres.'); process.exit(1) }
  migrar()
  const chaves = cli(['projects', 'api-keys', '--project-ref', REF, '-o', 'json'], { json: true })
  const chave = nome => chaves.find(k => k.name === nome).api_key
  const url = `https://${REF}.supabase.co`
  const adm = createClient(url, chave('service_role'), { auth: { persistSession: false } })
  const ok = ({ data, error }) => { if (error) throw error; return data }

  console.log('Apagando dados e contas…')
  // As grades de tamanho ficam: são configuração, não movimento.
  sql(`truncate public.movimento_custos, public.movimentos, public.bolsa_itens, public.recebimentos, public.vendas, public.bolsas,
    public.encomendas, public.clientes, public.produto_custos, public.produtos restart identity cascade;
    delete from auth.users;`)
  const fotos = ok(await adm.storage.from('fotos').list('', { limit: 1000 }))
  if (fotos.length) ok(await adm.storage.from('fotos').remove(fotos.map(f => f.name)))

  console.log('Criando contas…')
  for (const [papel, nome] of CONTAS)
    ok(await adm.auth.admin.createUser({ email: email(papel), password: SENHA, email_confirm: true, user_metadata: { nome } }))
  sql(`select privado.tornar_dono('${email('dono')}');
    update public.perfis set papel = 'vendedor', ativo = true where nome = 'Bia Vendedora';
    update public.perfis set papel = 'leitor', ativo = true where nome = 'Caio Leitura';`)

  console.log('Carregando dados fictícios…')
  await carregarDados(createClient(url, chave('anon'), { auth: { persistSession: false } }), SENHA)
  console.log(`\nPronto. Contas: ${CONTAS.map(([p]) => email(p)).join(', ')}. A senha é a de TESTE_SENHA.`)
}

const acao = { migrar, dados }[process.argv[2]]
if (!acao) { console.error('Use: migrar ou dados'); process.exit(1) }
await acao()
