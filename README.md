# Gestão de estoque

React + Vite, com Supabase (banco, login e fotos) e Vercel (site).

- Rodar: copie `.env.example` para `.env`, preencha, e use `npm install` e `npm run dev`.
- Banco: `supabase/migrations/`.
- O app da equipe não tem cadastro: contas da equipe só são criadas no painel do Supabase. Já "Minha conta" da
  vitrine cria a conta da cliente por código no e-mail, então em Authentication > Sign In / Providers deixe
  "Allow new users to sign up" ligado. É seguro: conta de cliente não tem perfil em `perfis`, não lê nada do
  app e é bloqueada se alguém tentar entrar no sistema com ela. Quem se cadastra sozinho sem a marca de
  cliente fica como "leitor" desativado, sem acesso.
- Minha conta (vitrine): em Authentication > Emails, os modelos "Confirm sign up" e "Magic link" precisam
  mostrar o código com `{{ .Token }}` (6 dígitos), por exemplo: `Seu código para entrar na loja: {{ .Token }}`.
  Ajuste também o nome do remetente (SMTP próprio, como no "Esqueci a senha"). Faça isso nos projetos de
  teste e da loja.
- Primeira pessoa dona: crie a conta em Authentication > Users, com Auto Confirm User, e rode no editor SQL
  do Supabase:
  `select privado.tornar_dono('email@exemplo.com');`
- Conta para a equipe: crie em Authentication > Users com senha provisória e Auto Confirm User. No primeiro
  acesso, o app obriga a trocar a senha. Depois, libere a pessoa em Ajustes > Equipe.
- Quem mantém o sistema pode ser admin: acesso total, escondido da equipe. Rode no editor SQL:
  `select privado.tornar_admin('email@exemplo.com');`
- Em Authentication > URL Configuration, coloque o endereço do site em Site URL e Redirect URLs.
- O e-mail padrão do Supabase só envia para membros da organização. Para o link de "Esqueci a senha"
  chegar à equipe, configure um SMTP próprio.

- Testes das regras: rodam no GitHub a cada envio (`tests/`), em um banco temporário.

## Como uma mudança chega à loja

1. Cada issue vira uma branch a partir de `develop`, e o PR é aberto para `develop`.
2. Se o PR traz migration, aplique-a no banco de teste antes de testar (`npm run teste:migrar`).
3. Com o PR em `develop`, o preview da Vercel (banco de teste) é onde a equipe da loja testa.
4. Depois que a equipe aprova, abre-se um PR de `develop` para `main`. O merge em `main` publica o site
   da loja.
5. Antes desse merge, baixe um backup em Ajustes > Backup e aplique no banco da loja as migrations novas.
   O merge vem logo depois, porque o site novo e o banco novo dependem um do outro.

Nada vai para `main` sem ter passado por `develop` e pelo ambiente de testes.

## Ambiente de testes local

Precisa do Docker. Os dados são fictícios e o banco da loja não é usado.

1. `npm run local:ligar` liga o banco (a primeira vez baixa alguns GB).
2. `npm run local:dados` apaga o banco local e recria com dados e contas de teste.
3. `npm run local` abre o app em http://localhost:5200. O `.env` não muda.
4. `npm run local:desligar` desliga o banco e guarda os dados.

As contas são `dono@teste.local`, `vendedor@teste.local`, `leitor@teste.local` e `pendente@teste.local`.
A senha está em `scripts/local.mjs`. `npm test` deixa contas e peças de teste no banco local; para limpar, rode `npm run local:dados`.

## Ambiente de testes na nuvem

Os previews da Vercel (um por PR) usam um projeto Supabase separado, cujo nome termina em `-teste`. As
variáveis `VITE_SUPABASE_URL` e `VITE_SUPABASE_KEY` do ambiente Preview da Vercel apontam para ele. Os
dados são fictícios e o banco da loja não é usado.

Precisa do Node 22 ou mais novo, do login na CLI (`npx supabase login`) e de duas variáveis:
`TESTE_REF` (o ref do projeto de teste) e `TESTE_SENHA` (a senha das contas de teste, com ao menos 12
caracteres; guarde num gerenciador de senhas, não no repositório).

- `npm run teste:migrar` aplica no banco de teste as migrations que faltam. Rode antes de testar um PR
  que traz migration nova. Os previews de PRs mais antigos podem deixar de funcionar.
- `npm run teste:dados` aplica as migrations, **apaga** peças, clientes, vendas, encomendas, bolsas, fotos e contas
  do banco de teste e recria as mesmas contas e dados fictícios do ambiente local. As grades de tamanho
  ficam como estão.

O script se recusa a rodar se o nome do projeto não terminar em `-teste`. No plano grátis, o Supabase
pausa o projeto depois de 7 dias sem uso: reative no painel antes de testar.
