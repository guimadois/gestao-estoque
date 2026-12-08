# Gestão de estoque

React + Vite, com Supabase (banco, login e fotos) e Vercel (site).

- Rodar: copie `.env.example` para `.env`, preencha, e use `npm install` e `npm run dev`.
- Banco: `supabase/migrations/`.
- Primeira pessoa dona: crie a conta no app, confirme o e-mail e rode no editor SQL do Supabase:
  `select privado.tornar_dono('email@exemplo.com');`
- Conta para a equipe: crie em Authentication > Users com senha provisória e Auto Confirm User. No primeiro
  acesso, o app obriga a trocar a senha. Depois, libere a pessoa em Ajustes > Equipe.
- Quem mantém o sistema pode ser admin: acesso total, escondido da equipe. Rode no editor SQL:
  `select privado.tornar_admin('email@exemplo.com');`
- Em Authentication > URL Configuration, coloque o endereço do site em Site URL e Redirect URLs.
- O e-mail padrão do Supabase só envia para membros da organização. Para a equipe, configure um SMTP
  próprio ou crie as contas em Authentication > Users.

- Testes das regras: rodam no GitHub a cada envio (`tests/`), em um banco temporário.

## Como uma mudança chega à loja

1. Cada issue vira uma branch a partir de `develop`, e o PR é aberto para `develop`.
2. Se o PR traz migration, aplique-a no banco de teste antes de testar.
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
