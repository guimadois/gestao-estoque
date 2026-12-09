-- Gastos da loja e dos eventos (issue #36). Só dono e admin leem e gravam: no banco o admin vale como dono
-- (privado.papel() = 'dono'). Comprovantes ficam para a issue #41.
-- Datas são `date`, sem hora: o filtro por mês não erra por causa do fuso.

-- ---------- Tabelas ----------
create table public.categorias_gasto (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (length(nome) between 1 and 40 and nome = trim(nome)),
  ativa boolean not null default true,
  criado_em timestamptz not null default now()
);
-- O nome é único sem diferenciar maiúsculas de minúsculas, mesmo entre categorias desativadas.
create unique index categorias_gasto_nome on public.categorias_gasto (lower(nome));

create table public.eventos (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (length(nome) between 1 and 80 and nome = trim(nome)),
  data date not null,
  box text not null check (length(box) between 1 and 80 and box = trim(box)),
  criado_em timestamptz not null default now()
);

create table public.gastos (
  id uuid primary key default gen_random_uuid(),
  descricao text not null check (length(descricao) between 1 and 120 and descricao = trim(descricao)),
  valor numeric(12,2) not null check (valor > 0),
  data date not null,
  -- restrict: evento ou categoria com gastos ligados não podem ser apagados.
  categoria_id uuid not null references public.categorias_gasto on delete restrict,
  evento_id uuid references public.eventos on delete restrict,
  -- Quem comprou: uma pessoa da equipe ou um nome livre, nunca os dois e nunca nenhum.
  comprador_id uuid references public.perfis on delete restrict,
  comprador_nome text check (length(comprador_nome) between 1 and 80 and comprador_nome = trim(comprador_nome)),
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now(),
  constraint gastos_comprador check ((comprador_id is null) <> (comprador_nome is null))
);
create index gastos_data on public.gastos (data);
create index gastos_evento on public.gastos (evento_id);
create index gastos_categoria on public.gastos (categoria_id);

-- ---------- Acesso ----------
-- Vendedor e leitor não leem nem gravam. criado_por não é gravável pelo app: vem de auth.uid().
alter table public.categorias_gasto enable row level security;
alter table public.eventos enable row level security;
alter table public.gastos enable row level security;
revoke all on public.categorias_gasto, public.eventos, public.gastos from anon, authenticated;
grant select on public.categorias_gasto, public.eventos, public.gastos to authenticated;
-- Categoria nunca é apagada, só desativada.
grant delete on public.eventos, public.gastos to authenticated;
grant insert (nome, ativa) on public.categorias_gasto to authenticated;
grant update (nome, ativa) on public.categorias_gasto to authenticated;
grant insert (nome, data, box) on public.eventos to authenticated;
grant update (nome, data, box) on public.eventos to authenticated;
grant insert (descricao, valor, data, categoria_id, evento_id, comprador_id, comprador_nome) on public.gastos to authenticated;
grant update (descricao, valor, data, categoria_id, evento_id, comprador_id, comprador_nome) on public.gastos to authenticated;

do $$ declare t text; begin
  foreach t in array array['categorias_gasto','eventos','gastos'] loop
    execute format('create policy ler on public.%I for select to authenticated using ((select privado.papel()) = ''dono'')', t);
    execute format('create policy criar on public.%I for insert to authenticated with check ((select privado.papel()) = ''dono'')', t);
    execute format('create policy mudar on public.%I for update to authenticated using ((select privado.papel()) = ''dono'') with check ((select privado.papel()) = ''dono'')', t);
  end loop;
  foreach t in array array['eventos','gastos'] loop
    execute format('create policy apagar on public.%I for delete to authenticated using ((select privado.papel()) = ''dono'')', t);
  end loop;
end $$;

-- ---------- Categorias iniciais ----------
insert into public.categorias_gasto (nome) values ('Insumo de evento'), ('Material da loja'), ('Equipamento'), ('Outros');

alter publication supabase_realtime add table public.categorias_gasto, public.eventos, public.gastos;
