# Regras do projeto

- Uma sessão por issue: cada issue nova é trabalhada numa sessão própria do Claude Code, com worktree e
  branch próprias a partir de `develop`. Não implementar uma issue na sessão em que ela foi pedida.
- Fluxo de branches: toda issue sai de `develop`, e o PR é aberto para `develop`, nunca para `main`.
- Toda mudança passa pelo ambiente de testes (preview da Vercel + projeto Supabase `gestao-estoque-teste`)
  antes de ir para produção. PR com migration: aplicar no banco de teste (`npm run teste:migrar`).
- O PR de `develop` para `main` só é aberto quando a pessoa responsável pede, depois que a equipe da loja
  aprova os testes.
- Merge em `main` publica o site da loja. Antes dele: backup baixado e migrations novas aplicadas no banco
  da loja (`dkrvqfqjforlwhehhtjh`), com confirmação explícita.
- Nunca rodar scripts que apagam dados (`teste:dados`) contra projeto cujo nome não termine em `-teste`.
