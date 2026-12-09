-- Observação livre no gasto (issue #44): nota fiscal, forma de pagamento, "dividido com fulano".
-- Gastos antigos ficam com a observação vazia. Os grants da tabela são por coluna, então `obs`
-- precisa entrar no insert e no update. A RLS não muda.
alter table public.gastos add column obs text not null default ''
  check (length(obs) <= 400 and obs = trim(obs));

grant insert (obs) on public.gastos to authenticated;
grant update (obs) on public.gastos to authenticated;
