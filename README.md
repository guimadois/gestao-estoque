# Gestão de estoque

React + Vite, com Supabase (banco, login e fotos) e Vercel (site).

- Rodar: copie `.env.example` para `.env`, preencha, e use `npm install` e `npm run dev`.
- Banco: `supabase/migrations/`.
- Primeira pessoa dona: crie a conta no app, confirme o e-mail e rode no editor SQL do Supabase:
  `select privado.tornar_dono('email@exemplo.com');`
- Em Authentication > URL Configuration, coloque o endereço do site em Site URL e Redirect URLs.
- O e-mail padrão do Supabase só envia para membros da organização. Para a equipe, configure um SMTP
  próprio ou crie as contas em Authentication > Users.

- Testes das regras: rodam no GitHub a cada envio (`tests/`), em um banco temporário.
