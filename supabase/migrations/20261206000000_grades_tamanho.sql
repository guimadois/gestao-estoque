-- Grades de tamanho: a loja define listas de tamanhos em ordem (letras, numeração,
-- calçados) e escolhe uma no cadastro. A peça continua guardando o tamanho como
-- texto, então mudar ou excluir uma grade não mexe em peça nenhuma.

-- ---------- Tabela ----------
create table public.grades (
  id uuid primary key,
  nome text not null check (length(trim(nome)) between 1 and 40),
  tamanhos text[] not null check (cardinality(tamanhos) between 1 and 60)
);
create unique index grades_nome on public.grades (lower(nome));

-- As grades iniciais repetem a lista que antes ficava fixa no app.
insert into public.grades (id, nome, tamanhos) values
  (gen_random_uuid(), 'Roupas – letras', array['PP','P','M','G','GG','XG','XXG','U']),
  (gen_random_uuid(), 'Roupas – numeração', array['34','36','38','40','42','44']);

-- ---------- Regras de leitura ----------
-- Todo papel ativo lê: a ordem dos tamanhos no estoque vem daqui.
alter table public.grades enable row level security;
revoke all on public.grades from anon, authenticated;
grant select on public.grades to authenticated;
create policy ler on public.grades for select to authenticated using ((select privado.papel()) is not null);

-- ---------- Gravar ----------
-- p_id vem do navegador: grade nova ou edição usam a mesma função.
create function public.salvar_grade(p_id uuid, p_nome text, p_tamanhos text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v text[];
begin
  perform privado.exigir('dono');
  if p_id is null then raise exception 'Grade inválida.'; end if;
  if length(trim(coalesce(p_nome,''))) not between 1 and 40 then raise exception 'Dê um nome de até 40 letras para a grade.'; end if;
  select array_agg(trim(t) order by n) into v from unnest(p_tamanhos) with ordinality as u(t, n);
  if coalesce(cardinality(v),0) not between 1 and 60 then raise exception 'A grade precisa ter de 1 a 60 tamanhos.'; end if;
  if exists (select 1 from unnest(v) t where t is null or t = '') then raise exception 'Há um tamanho em branco.'; end if;
  if exists (select 1 from unnest(v) t where length(t) > 10) then raise exception 'Cada tamanho pode ter até 10 letras.'; end if;
  if exists (select 1 from unnest(v) t where t ~ '[.,]') then
    raise exception 'Meio número não é aceito. Use números inteiros ou letras.';
  end if;
  if (select count(distinct lower(t)) from unnest(v) t) <> cardinality(v) then
    raise exception 'Há tamanho repetido nesta grade.';
  end if;
  if exists (select 1 from public.grades where lower(nome) = lower(trim(p_nome)) and id <> p_id) then
    raise exception 'Já existe uma grade com esse nome.';
  end if;
  insert into public.grades (id, nome, tamanhos) values (p_id, trim(p_nome), v)
  on conflict (id) do update set nome = excluded.nome, tamanhos = excluded.tamanhos;
end $$;

create function public.excluir_grade(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  delete from public.grades where id = p_id;
  if not found then raise exception 'Grade não encontrada.'; end if;
end $$;

revoke all on function public.salvar_grade(uuid,text,text[]) from public, anon;
revoke all on function public.excluir_grade(uuid) from public, anon;
grant execute on function public.salvar_grade(uuid,text,text[]) to authenticated;
grant execute on function public.excluir_grade(uuid) to authenticated;

-- ---------- Backup ----------
-- A versão 3 impede que o app antigo restaure sem as grades.
create or replace function public.baixar_backup() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  return jsonb_build_object('app','gestao-estoque','versao',3,'gerado',now(),
    'loja',(select to_jsonb(t) from public.loja t),
    'grades',(select coalesce(jsonb_agg(t),'[]') from public.grades t),
    'produtos',(select coalesce(jsonb_agg(t),'[]') from public.produtos t),
    'produto_custos',(select coalesce(jsonb_agg(t),'[]') from public.produto_custos t),
    'bolsas',(select coalesce(jsonb_agg(t),'[]') from public.bolsas t),
    'bolsa_itens',(select coalesce(jsonb_agg(t),'[]') from public.bolsa_itens t),
    'vendas',(select coalesce(jsonb_agg(t),'[]') from public.vendas t),
    'encomendas',(select coalesce(jsonb_agg(t),'[]') from public.encomendas t),
    'movimentos',(select coalesce(jsonb_agg(t order by t.id),'[]') from public.movimentos t),
    'movimento_custos',(select coalesce(jsonb_agg(t),'[]') from public.movimento_custos t));
end $$;

create or replace function public.restaurar_backup(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  lock table public.produtos, public.movimentos, public.encomendas, public.vendas,
    public.bolsas, public.bolsa_itens, public.grades in exclusive mode;
  if p->>'app' is distinct from 'gestao-estoque' or coalesce(p->>'versao','') not in ('1','2','3') then
    raise exception 'Este arquivo não é um backup válido.';
  end if;
  if exists (select 1 from public.produtos) or exists (select 1 from public.movimentos)
    or exists (select 1 from public.encomendas) or exists (select 1 from public.bolsas) then
    raise exception 'Só é possível restaurar em um estoque vazio.';
  end if;
  -- Backup antigo não tem grades: ficam as que já existem.
  if jsonb_typeof(p->'grades') = 'array' then
    delete from public.grades;
    insert into public.grades select * from jsonb_populate_recordset(null::public.grades, p->'grades');
  end if;
  insert into public.produtos select * from jsonb_populate_recordset(null::public.produtos,
    -- Backup antigo não tem esta coluna.
    (select jsonb_agg('{"em_condicional":0}'::jsonb || e) from jsonb_array_elements(p->'produtos') e));
  insert into public.produto_custos select * from jsonb_populate_recordset(null::public.produto_custos, p->'produto_custos');
  insert into public.bolsas select * from jsonb_populate_recordset(null::public.bolsas, p->'bolsas');
  insert into public.bolsa_itens select * from jsonb_populate_recordset(null::public.bolsa_itens, p->'bolsa_itens');
  insert into public.vendas (id, cliente, pagamento, subtotal, desconto, data, usuario_id, usuario_nome, estornada_em, bolsa_id)
    select id, cliente, pagamento, subtotal, desconto, data, usuario_id, usuario_nome, estornada_em, bolsa_id
    from jsonb_populate_recordset(null::public.vendas, p->'vendas');
  insert into public.encomendas select * from jsonb_populate_recordset(null::public.encomendas, p->'encomendas');
  insert into public.movimentos overriding system value
    select * from jsonb_populate_recordset(null::public.movimentos, p->'movimentos');
  insert into public.movimento_custos select * from jsonb_populate_recordset(null::public.movimento_custos, p->'movimento_custos');
  perform setval(pg_get_serial_sequence('public.movimentos','id'), coalesce((select max(id) from public.movimentos), 1),
    exists (select 1 from public.movimentos));
  update public.loja set nome = coalesce(p->'loja'->>'nome', nome), cor = coalesce(p->'loja'->>'cor', cor) where id = 1;
end $$;

-- ---------- Atualização ao vivo ----------
alter publication supabase_realtime add table public.grades;
