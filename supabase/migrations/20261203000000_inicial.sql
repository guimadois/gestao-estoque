-- Gestão de estoque: tabelas, permissões e regras.
-- O navegador só lê as tabelas. Toda gravação passa por funções, que rodam
-- inteiras ou não rodam (nunca gravam pela metade).

create schema if not exists privado;
grant usage on schema privado to authenticated;

-- ---------- Tabelas ----------
create table public.perfis (
  id uuid primary key references auth.users on delete cascade,
  nome text not null check (length(nome) between 1 and 80),
  papel text not null default 'leitor' check (papel in ('dono','vendedor','leitor')),
  ativo boolean not null default false,
  criado_em timestamptz not null default now()
);

create table public.loja (
  id int primary key default 1 check (id = 1),
  nome text not null default 'Minha loja' check (length(nome) between 1 and 80),
  cor text not null default '#2346c7' check (cor ~ '^#[0-9a-fA-F]{6}$'),
  logo text
);
insert into public.loja default values;

create table public.produtos (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (length(trim(nome)) between 1 and 120),
  marca text not null default '',
  categoria text not null default '',
  colecao text not null default '',
  cor text not null default '',
  tamanho text not null default '',
  sku text not null check (length(sku) between 1 and 60),
  qtd int not null default 0 check (qtd >= 0),
  minimo int not null default 0 check (minimo >= 0),
  preco numeric(12,2) not null default 0 check (preco >= 0),
  local text not null default '',
  foto text,
  arquivado boolean not null default false,
  criado_em timestamptz not null default now()
);
create unique index produtos_sku on public.produtos (upper(sku)) where not arquivado;
create unique index produtos_variacao on public.produtos
  (lower(nome), lower(marca), lower(cor), tamanho) where not arquivado;

-- Custos ficam em tabelas separadas porque só o dono pode vê-los.
create table public.produto_custos (
  produto_id uuid primary key references public.produtos on delete cascade,
  custo numeric(12,2) not null default 0 check (custo >= 0),
  fornecedor text not null default ''
);

create table public.vendas (
  id uuid primary key,
  cliente text not null default '',
  pagamento text not null check (pagamento in ('dinheiro','pix','debito','credito','outro')),
  subtotal numeric(12,2) not null,
  desconto numeric(12,2) not null default 0 check (desconto >= 0 and desconto <= subtotal),
  total numeric(12,2) generated always as (subtotal - desconto) stored,
  data timestamptz not null,
  usuario_id uuid,
  usuario_nome text not null,
  estornada_em timestamptz
);

create table public.encomendas (
  id uuid primary key default gen_random_uuid(),
  produto_id uuid references public.produtos,
  marca text not null default '',
  nome text not null,
  cor text not null default '',
  tamanho text not null default '',
  qtd int not null check (qtd > 0),
  cliente text not null default '',
  obs text not null default '',
  status text not null default 'apedir' check (status in ('apedir','pedido','recebido')),
  criada_em timestamptz not null default now(),
  pedida_em timestamptz,
  recebida_em timestamptz
);

create table public.movimentos (
  id bigint generated always as identity primary key,
  chave uuid not null unique,
  produto_id uuid not null references public.produtos,
  produto_nome text not null,
  sku text not null,
  modelo text not null,
  marca text not null,
  tipo text not null check (tipo in ('entrada','saida','devolucao','ajuste','estorno')),
  delta int not null,
  saldo int not null check (saldo >= 0),
  preco numeric(12,2) not null default 0,
  desconto numeric(12,2) not null default 0,
  motivo text not null default '',
  data timestamptz not null,
  criado_em timestamptz not null default now(),
  usuario_id uuid,
  usuario_nome text not null,
  venda_id uuid references public.vendas,
  encomenda_id uuid references public.encomendas,
  estorno_de bigint references public.movimentos,
  estornado boolean not null default false
);
create unique index movimentos_um_estorno on public.movimentos (estorno_de) where estorno_de is not null;
create index movimentos_data on public.movimentos (data);
create index movimentos_produto on public.movimentos (produto_id);
create index movimentos_venda on public.movimentos (venda_id);
create index movimentos_encomenda on public.movimentos (encomenda_id);
create index encomendas_produto on public.encomendas (produto_id);

create table public.movimento_custos (
  movimento_id bigint primary key references public.movimentos on delete cascade,
  custo numeric(12,2) not null check (custo >= 0)
);

-- ---------- Quem é a pessoa ----------
create function privado.papel() returns text
language sql stable security definer set search_path = '' as $$
  select papel from public.perfis where id = (select auth.uid()) and ativo
$$;
revoke all on function privado.papel() from public;
grant execute on function privado.papel() to authenticated;

create function privado.exigir(variadic p_papeis text[]) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(privado.papel(), '') <> all (p_papeis) then
    raise exception 'Você não tem permissão para fazer isso.' using errcode = '42501';
  end if;
end $$;
revoke all on function privado.exigir(text[]) from public;

-- Cadastro novo entra desligado até o dono aprovar.
create function privado.novo_usuario() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.perfis (id, nome) values (
    new.id,
    coalesce(nullif(left(trim(new.raw_user_meta_data->>'nome'), 80), ''), split_part(coalesce(new.email, 'Usuário'), '@', 1))
  );
  return new;
end $$;
revoke all on function privado.novo_usuario() from public;
create trigger criar_perfil after insert on auth.users
  for each row execute function privado.novo_usuario();

-- Usada uma vez, no painel do Supabase, para definir a primeira pessoa dona.
create function privado.tornar_dono(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.perfis set papel = 'dono', ativo = true
    where id = (select id from auth.users where lower(email) = lower(p_email));
  if not found then raise exception 'E-mail não encontrado. Crie a conta no app primeiro.'; end if;
end $$;
revoke all on function privado.tornar_dono(text) from public;

-- ---------- Regras de leitura ----------
alter table public.perfis enable row level security;
alter table public.loja enable row level security;
alter table public.produtos enable row level security;
alter table public.produto_custos enable row level security;
alter table public.vendas enable row level security;
alter table public.encomendas enable row level security;
alter table public.movimentos enable row level security;
alter table public.movimento_custos enable row level security;

revoke all on public.perfis, public.loja, public.produtos, public.produto_custos,
  public.vendas, public.encomendas, public.movimentos, public.movimento_custos
  from anon, authenticated;
grant select on public.perfis, public.loja, public.produtos, public.produto_custos,
  public.vendas, public.encomendas, public.movimentos, public.movimento_custos
  to authenticated;
grant select on public.loja to anon;

create policy ler on public.loja for select to anon, authenticated using (true);
create policy ler on public.perfis for select to authenticated
  using (id = (select auth.uid()) or (select privado.papel()) = 'dono');
create policy ler on public.produtos for select to authenticated using ((select privado.papel()) is not null);
create policy ler on public.movimentos for select to authenticated using ((select privado.papel()) is not null);
-- Vendas e encomendas têm nome de cliente: leitor não vê.
create policy ler on public.vendas for select to authenticated using ((select privado.papel()) in ('dono','vendedor'));
create policy ler on public.encomendas for select to authenticated using ((select privado.papel()) in ('dono','vendedor'));
create policy ler on public.produto_custos for select to authenticated using ((select privado.papel()) = 'dono');
create policy ler on public.movimento_custos for select to authenticated using ((select privado.papel()) = 'dono');

-- ---------- Peça central: muda o saldo e grava o histórico juntos ----------
create function privado.mover(
  p_chave uuid, p_produto uuid, p_tipo text, p_delta int, p_preco numeric, p_desconto numeric,
  p_custo numeric, p_motivo text, p_data timestamptz,
  p_venda uuid default null, p_encomenda uuid default null, p_estorno_de bigint default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare p public.produtos; v_id bigint; v_nome text;
begin
  -- O bloqueio faz a segunda venda simultânea esperar a primeira terminar.
  select * into p from public.produtos where id = p_produto for update;
  if not found then raise exception 'Peça não encontrada.'; end if;
  if p.arquivado and p_tipo <> 'estorno' then raise exception 'Esta peça foi excluída.'; end if;
  if p.qtd + p_delta < 0 then
    raise exception 'Só há % em estoque de %.', p.qtd, concat_ws(' ', p.nome, nullif(p.cor,''), nullif(p.tamanho,''));
  end if;
  if p_data > now() + interval '1 minute' then raise exception 'A data não pode ficar no futuro.'; end if;
  select nome into v_nome from public.perfis where id = auth.uid();
  update public.produtos set qtd = qtd + p_delta where id = p.id;
  insert into public.movimentos (chave, produto_id, produto_nome, sku, modelo, marca, tipo, delta, saldo,
    preco, desconto, motivo, data, usuario_id, usuario_nome, venda_id, encomenda_id, estorno_de)
  values (p_chave, p.id, concat_ws(' ', p.nome, nullif(p.cor,''), nullif(p.tamanho,'')), p.sku, p.nome, p.marca,
    p_tipo, p_delta, p.qtd + p_delta, coalesce(p_preco,0), coalesce(p_desconto,0), left(coalesce(p_motivo,''),140),
    p_data, auth.uid(), v_nome, p_venda, p_encomenda, p_estorno_de)
  returning id into v_id;
  insert into public.movimento_custos values (v_id,
    coalesce(p_custo, (select custo from public.produto_custos where produto_id = p.id), 0));
  return v_id;
end $$;
revoke all on function privado.mover(uuid,uuid,text,int,numeric,numeric,numeric,text,timestamptz,uuid,uuid,bigint) from public;

-- ---------- Venda com várias peças ----------
-- p_id vem do navegador: repetir o envio não vende de novo.
create function public.registrar_venda(
  p_id uuid, p_itens jsonb, p_pagamento text, p_desconto numeric, p_cliente text, p_motivo text, p_data timestamptz
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_sub numeric(12,2); v_resta numeric(12,2); v_parte numeric(12,2); v_n int; v_i int := 0; r record;
begin
  perform privado.exigir('dono','vendedor');
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
  if exists (select 1 from public.vendas where id = p_id) then return p_id; end if;
  if jsonb_typeof(p_itens) is distinct from 'array' then raise exception 'Adicione ao menos uma peça.'; end if;
  if exists (select 1 from jsonb_to_recordset(p_itens) as x(produto_id uuid, qtd int, preco numeric)
    where x.produto_id is null or coalesce(x.qtd,0) <= 0 or coalesce(x.preco,-1) < 0) then
    raise exception 'Confira as quantidades e os preços.';
  end if;
  select count(*), sum(x.qtd * round(x.preco,2)) into v_n, v_sub
    from jsonb_to_recordset(p_itens) as x(produto_id uuid, qtd int, preco numeric);
  if v_n = 0 then raise exception 'Adicione ao menos uma peça.'; end if;
  if coalesce(p_desconto,0) < 0 or coalesce(p_desconto,0) > v_sub then
    raise exception 'O desconto não pode passar do total da venda.';
  end if;
  insert into public.vendas (id, cliente, pagamento, subtotal, desconto, data, usuario_id, usuario_nome)
  values (p_id, left(coalesce(p_cliente,''),80), p_pagamento, v_sub, round(coalesce(p_desconto,0),2),
    coalesce(p_data, now()), auth.uid(), (select nome from public.perfis where id = auth.uid()));
  v_resta := round(coalesce(p_desconto,0),2);
  -- Ordem fixa evita que duas vendas travem uma à outra. A última peça fica com os centavos.
  for r in select x.produto_id, x.qtd, round(x.preco,2) as preco
    from jsonb_to_recordset(p_itens) as x(produto_id uuid, qtd int, preco numeric)
    order by x.produto_id, x.qtd * x.preco
  loop
    v_i := v_i + 1;
    v_parte := case when v_i = v_n then v_resta
      when v_sub = 0 then 0
      else least(v_resta, trunc(coalesce(p_desconto,0) * r.qtd * r.preco / v_sub, 2)) end;
    v_resta := v_resta - v_parte;
    perform privado.mover(gen_random_uuid(), r.produto_id, 'saida', -r.qtd, r.preco, v_parte, null,
      p_motivo, coalesce(p_data, now()), p_id);
  end loop;
  return p_id;
end $$;

-- ---------- Entrada, devolução e ajuste ----------
create function public.registrar_movimento(
  p_chave uuid, p_produto uuid, p_tipo text, p_qtd int, p_valor numeric, p_motivo text, p_data timestamptz
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_atual int; v_custo numeric;
begin
  if p_tipo = 'devolucao' then perform privado.exigir('dono','vendedor');
  elsif p_tipo in ('entrada','ajuste') then perform privado.exigir('dono');
  else raise exception 'Tipo de movimento inválido.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_chave::text, 0));
  select id into v_id from public.movimentos where chave = p_chave;
  if found then return v_id; end if;
  if p_qtd is null or p_qtd < 0 or (p_tipo <> 'ajuste' and p_qtd = 0) then
    raise exception 'Informe uma quantidade maior que zero.';
  end if;
  if coalesce(p_valor,0) < 0 then raise exception 'O valor não pode ser negativo.'; end if;
  select qtd into v_atual from public.produtos where id = p_produto for update;
  if not found then raise exception 'Peça não encontrada.'; end if;
  if p_tipo = 'ajuste' then
    if p_qtd = v_atual then raise exception 'A contagem é igual ao saldo atual.'; end if;
    return privado.mover(p_chave, p_produto, 'ajuste', p_qtd - v_atual, 0, 0, null,
      coalesce(nullif(p_motivo,''), 'Contagem (antes: ' || v_atual || ')'), coalesce(p_data, now()));
  end if;
  if p_tipo = 'entrada' then
    v_custo := round(coalesce(p_valor,0),2);
    -- Custo médio: mistura o custo das peças antigas com o das novas.
    update public.produto_custos set custo = round((custo * v_atual + v_custo * p_qtd) / (v_atual + p_qtd), 2)
      where produto_id = p_produto;
    return privado.mover(p_chave, p_produto, 'entrada', p_qtd, 0, 0, v_custo, p_motivo, coalesce(p_data, now()));
  end if;
  return privado.mover(p_chave, p_produto, 'devolucao', p_qtd, round(coalesce(p_valor,0),2), 0, null,
    p_motivo, coalesce(p_data, now()));
end $$;

-- ---------- Estorno: desfaz e mantém o registro ----------
create function privado.estornar_um(p_mov bigint, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.movimentos;
begin
  select * into m from public.movimentos where id = p_mov for update;
  if not found then raise exception 'Movimento não encontrado.'; end if;
  if m.tipo = 'estorno' or m.estornado then raise exception 'Este movimento já foi estornado.'; end if;
  update public.movimentos set estornado = true where id = m.id;
  perform privado.mover(gen_random_uuid(), m.produto_id, 'estorno', -m.delta, m.preco, m.desconto,
    (select custo from public.movimento_custos where movimento_id = m.id),
    coalesce(nullif(p_motivo,''), 'Estorno'), now(), m.venda_id, m.encomenda_id, m.id);
  if m.encomenda_id is not null then
    update public.encomendas set status = 'pedido', recebida_em = null where id = m.encomenda_id;
  end if;
end $$;
revoke all on function privado.estornar_um(bigint,text) from public;

create function public.estornar(p_mov bigint, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_venda uuid; r record;
begin
  perform privado.exigir('dono');
  select venda_id into v_venda from public.movimentos where id = p_mov;
  if not found then raise exception 'Movimento não encontrado.'; end if;
  if v_venda is null then perform privado.estornar_um(p_mov, p_motivo); return; end if;
  -- Venda é estornada inteira.
  update public.vendas set estornada_em = now() where id = v_venda and estornada_em is null;
  if not found then raise exception 'Esta venda já foi estornada.'; end if;
  for r in select id from public.movimentos where venda_id = v_venda and tipo = 'saida' order by produto_id, id loop
    perform privado.estornar_um(r.id, p_motivo);
  end loop;
end $$;

-- ---------- Peças ----------
-- p_variacoes: [{cor, tamanho, sku}]
create function public.cadastrar_produtos(p_dados jsonb, p_variacoes jsonb, p_qtd int) returns int
language plpgsql security definer set search_path = '' as $$
declare r record; v_id uuid; v_n int := 0; v_custo numeric;
begin
  perform privado.exigir('dono');
  if jsonb_array_length(p_variacoes) not between 1 and 80 then raise exception 'Cadastre de 1 a 80 variações por vez.'; end if;
  if coalesce(p_qtd,0) < 0 then raise exception 'A quantidade não pode ser negativa.'; end if;
  v_custo := round(coalesce((p_dados->>'custo')::numeric,0),2);
  for r in select * from jsonb_to_recordset(p_variacoes) as x(cor text, tamanho text, sku text) loop
    insert into public.produtos (nome, marca, categoria, colecao, cor, tamanho, sku, minimo, preco, local, foto)
    values (trim(p_dados->>'nome'), trim(coalesce(p_dados->>'marca','')), trim(coalesce(p_dados->>'categoria','')),
      trim(coalesce(p_dados->>'colecao','')), trim(coalesce(r.cor,'')), coalesce(r.tamanho,''), upper(trim(r.sku)),
      coalesce((p_dados->>'minimo')::int,0), coalesce((p_dados->>'preco')::numeric,0),
      trim(coalesce(p_dados->>'local','')), nullif(p_dados->>'foto',''))
    returning id into v_id;
    insert into public.produto_custos values (v_id, v_custo, trim(coalesce(p_dados->>'fornecedor','')));
    if coalesce(p_qtd,0) > 0 then
      perform privado.mover(gen_random_uuid(), v_id, 'entrada', p_qtd, 0, 0, v_custo, 'Estoque inicial', now());
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create function public.editar_produto(p_id uuid, p_dados jsonb, p_foto_na_cor boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.produtos;
begin
  perform privado.exigir('dono');
  update public.produtos set nome = trim(p_dados->>'nome'), marca = trim(coalesce(p_dados->>'marca','')),
    categoria = trim(coalesce(p_dados->>'categoria','')), colecao = trim(coalesce(p_dados->>'colecao','')),
    cor = trim(coalesce(p_dados->>'cor','')), tamanho = coalesce(p_dados->>'tamanho',''),
    sku = upper(trim(p_dados->>'sku')), minimo = coalesce((p_dados->>'minimo')::int,0),
    preco = coalesce((p_dados->>'preco')::numeric,0), local = trim(coalesce(p_dados->>'local','')),
    foto = nullif(p_dados->>'foto','')
  where id = p_id and not arquivado returning * into p;
  if not found then raise exception 'Peça não encontrada.'; end if;
  update public.produto_custos set custo = coalesce((p_dados->>'custo')::numeric,0),
    fornecedor = trim(coalesce(p_dados->>'fornecedor','')) where produto_id = p_id;
  if p_foto_na_cor then
    update public.produtos set foto = p.foto
      where nome = p.nome and marca = p.marca and cor = p.cor and not arquivado;
  end if;
end $$;

create function public.excluir_produto(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  if exists (select 1 from public.encomendas where produto_id = p_id and status <> 'recebido') then
    raise exception 'Esta peça tem encomenda em aberto. Conclua ou exclua a encomenda antes.';
  end if;
  update public.produtos set arquivado = true where id = p_id and not arquivado;
  if not found then raise exception 'Peça não encontrada.'; end if;
end $$;

-- ---------- Encomendas ----------
create function public.salvar_encomenda(p_id uuid, p_dados jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_prod uuid := nullif(p_dados->>'produto_id','')::uuid; p public.produtos; v_status text;
begin
  perform privado.exigir('dono','vendedor');
  if v_prod is not null then
    select * into p from public.produtos where id = v_prod and not arquivado;
    if not found then raise exception 'Peça não encontrada.'; end if;
  elsif coalesce(trim(p_dados->>'nome'),'') = '' then
    raise exception 'Escolha uma peça ou escreva o modelo.';
  end if;
  v_status := coalesce(p_dados->>'status','apedir');
  if v_status not in ('apedir','pedido') then raise exception 'Use o botão Receber para dar entrada no estoque.'; end if;
  if coalesce((p_dados->>'qtd')::int,0) <= 0 then raise exception 'Informe uma quantidade maior que zero.'; end if;
  insert into public.encomendas as e (id, produto_id, marca, nome, cor, tamanho, qtd, cliente, obs, status, pedida_em)
  values (p_id, v_prod, coalesce(p.marca, trim(p_dados->>'marca'), ''), coalesce(p.nome, trim(p_dados->>'nome')),
    coalesce(p.cor, trim(p_dados->>'cor'), ''), coalesce(p.tamanho, p_dados->>'tamanho', ''), (p_dados->>'qtd')::int,
    left(coalesce(p_dados->>'cliente',''),80), left(coalesce(p_dados->>'obs',''),140), v_status,
    case when v_status = 'pedido' then now() end)
  on conflict (id) do update set produto_id = excluded.produto_id, marca = excluded.marca, nome = excluded.nome,
    cor = excluded.cor, tamanho = excluded.tamanho, qtd = excluded.qtd, cliente = excluded.cliente, obs = excluded.obs,
    status = excluded.status,
    pedida_em = case when excluded.status = 'pedido' then coalesce(e.pedida_em, now()) end
    where e.status <> 'recebido'
  returning id into v_id;
  if v_id is null then raise exception 'Encomenda recebida não pode ser editada. Estorne a entrada antes.'; end if;
  return v_id;
end $$;

create function public.receber_encomenda(p_id uuid, p_custo numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.encomendas; v_atual int; v_custo numeric;
begin
  perform privado.exigir('dono');
  select * into e from public.encomendas where id = p_id for update;
  if not found then raise exception 'Encomenda não encontrada.'; end if;
  if e.status = 'recebido' then return; end if;
  if e.produto_id is null then raise exception 'Cadastre a peça e vincule à encomenda antes de receber.'; end if;
  if p_custo is null or p_custo < 0 then raise exception 'Informe o custo unitário.'; end if;
  v_custo := round(p_custo,2);
  select qtd into v_atual from public.produtos where id = e.produto_id for update;
  update public.produto_custos set custo = round((custo * v_atual + v_custo * e.qtd) / (v_atual + e.qtd), 2)
    where produto_id = e.produto_id;
  perform privado.mover(gen_random_uuid(), e.produto_id, 'entrada', e.qtd, 0, 0, v_custo,
    'Encomenda recebida', now(), null, e.id);
  update public.encomendas set status = 'recebido', recebida_em = now() where id = e.id;
end $$;

create function public.excluir_encomenda(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono','vendedor');
  if exists (select 1 from public.movimentos where encomenda_id = p_id) then
    raise exception 'Esta encomenda já movimentou o estoque e precisa ficar no histórico.';
  end if;
  delete from public.encomendas where id = p_id;
end $$;

-- ---------- Equipe e loja ----------
create function public.salvar_perfil(p_id uuid, p_nome text, p_papel text, p_ativo boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  -- Duas pessoas donas não podem se remover ao mesmo tempo.
  perform pg_advisory_xact_lock(727274);
  update public.perfis set nome = trim(p_nome), papel = p_papel, ativo = p_ativo where id = p_id;
  if not exists (select 1 from public.perfis where papel = 'dono' and ativo) then
    raise exception 'A loja precisa de ao menos uma pessoa dona ativa.';
  end if;
end $$;

create function public.salvar_loja(p_nome text, p_cor text, p_logo text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  update public.loja set nome = trim(p_nome), cor = p_cor, logo = nullif(p_logo,'') where id = 1;
end $$;

-- ---------- Relatório ----------
-- Somado no banco, sem limite de linhas. Movimentos estornados ficam fora.
create function public.relatorio(p_de date, p_ate date, p_marca text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb; v_dono boolean;
begin
  perform privado.exigir('dono','vendedor','leitor');
  v_dono := privado.papel() = 'dono';
  with m as (
    select x.*, abs(x.delta) as q, case x.tipo when 'saida' then 1 else -1 end as s, c.custo, d.pagamento
    from public.movimentos x
    join public.movimento_custos c on c.movimento_id = x.id
    left join public.vendas d on d.id = x.venda_id
    where x.tipo in ('saida','devolucao') and not x.estornado
      and (x.data at time zone 'America/Sao_Paulo')::date between p_de and p_ate
      and (p_marca is null or x.marca = p_marca)
  ), v as (select *, s * (q * preco - desconto) as valor, s * q as pecas, s * q * custo as custo_total from m)
  select jsonb_build_object(
    'faturamento', coalesce(sum(valor),0),
    'pecas', coalesce(sum(pecas),0),
    'vendidas', coalesce(sum(q) filter (where s = 1),0),
    'devolvidas', coalesce(sum(q) filter (where s = -1),0),
    'descontos', coalesce(sum(desconto),0),
    'custo', case when v_dono then coalesce(sum(custo_total),0) end,
    'lucro', case when v_dono then coalesce(sum(valor - custo_total),0) end,
    'modelos', (select coalesce(jsonb_agg(t),'[]') from (select modelo as nome, sum(pecas) as pecas, sum(valor) as valor,
      case when v_dono then sum(valor - custo_total) end as lucro
      from v group by modelo having sum(pecas) > 0 order by 2 desc, 3 desc limit 10) t),
    'marcas', (select coalesce(jsonb_agg(t),'[]') from (select marca as nome, sum(pecas) as pecas, sum(valor) as valor,
      case when v_dono then sum(valor - custo_total) end as lucro from v group by marca order by 3 desc) t),
    'pagamentos', (select coalesce(jsonb_agg(t),'[]') from (select pagamento as nome, sum(valor) as valor
      from v where s = 1 group by pagamento order by 2 desc) t),
    'vendedores', (select coalesce(jsonb_agg(t),'[]') from (select usuario_nome as nome, sum(pecas) as pecas, sum(valor) as valor
      from v group by usuario_nome order by 3 desc) t),
    'por_produto', (select coalesce(jsonb_object_agg(produto_id, n),'{}') from (select produto_id, sum(pecas) as n from v group by produto_id) t)
  ) into v from v;
  return v;
end $$;

-- ---------- Backup ----------
create function public.baixar_backup() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  return jsonb_build_object('app','gestao-estoque','versao',1,'gerado',now(),
    'loja',(select to_jsonb(t) from public.loja t),
    'produtos',(select coalesce(jsonb_agg(t),'[]') from public.produtos t),
    'produto_custos',(select coalesce(jsonb_agg(t),'[]') from public.produto_custos t),
    'vendas',(select coalesce(jsonb_agg(t),'[]') from public.vendas t),
    'encomendas',(select coalesce(jsonb_agg(t),'[]') from public.encomendas t),
    'movimentos',(select coalesce(jsonb_agg(t order by t.id),'[]') from public.movimentos t),
    'movimento_custos',(select coalesce(jsonb_agg(t),'[]') from public.movimento_custos t));
end $$;

-- Só restaura em estoque vazio: um backup antigo nunca apaga dados atuais.
create function public.restaurar_backup(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  lock table public.produtos, public.movimentos, public.encomendas, public.vendas in exclusive mode;
  if p->>'app' is distinct from 'gestao-estoque' or p->>'versao' is distinct from '1' then
    raise exception 'Este arquivo não é um backup válido.';
  end if;
  if exists (select 1 from public.produtos) or exists (select 1 from public.movimentos)
    or exists (select 1 from public.encomendas) then
    raise exception 'Só é possível restaurar em um estoque vazio.';
  end if;
  insert into public.produtos select * from jsonb_populate_recordset(null::public.produtos, p->'produtos');
  insert into public.produto_custos select * from jsonb_populate_recordset(null::public.produto_custos, p->'produto_custos');
  insert into public.vendas (id, cliente, pagamento, subtotal, desconto, data, usuario_id, usuario_nome, estornada_em)
    select id, cliente, pagamento, subtotal, desconto, data, usuario_id, usuario_nome, estornada_em
    from jsonb_populate_recordset(null::public.vendas, p->'vendas');
  insert into public.encomendas select * from jsonb_populate_recordset(null::public.encomendas, p->'encomendas');
  insert into public.movimentos overriding system value
    select * from jsonb_populate_recordset(null::public.movimentos, p->'movimentos');
  insert into public.movimento_custos select * from jsonb_populate_recordset(null::public.movimento_custos, p->'movimento_custos');
  perform setval(pg_get_serial_sequence('public.movimentos','id'), coalesce((select max(id) from public.movimentos), 1),
    exists (select 1 from public.movimentos));
  update public.loja set nome = coalesce(p->'loja'->>'nome', nome), cor = coalesce(p->'loja'->>'cor', cor) where id = 1;
end $$;

-- Só pessoas logadas chamam as funções; cada uma confere o papel por dentro.
do $$
declare f text;
begin
  foreach f in array array['registrar_venda','registrar_movimento','estornar','cadastrar_produtos','editar_produto',
    'excluir_produto','salvar_encomenda','receber_encomenda','excluir_encomenda','salvar_perfil','salvar_loja',
    'relatorio','baixar_backup','restaurar_backup'] loop
    execute format('revoke all on function public.%I from public, anon', f);
    execute format('grant execute on function public.%I to authenticated', f);
  end loop;
end $$;

-- ---------- Fotos ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', true, 3145728, array['image/jpeg','image/png','image/webp']);
create policy fotos_ler on storage.objects for select to authenticated
  using (bucket_id = 'fotos' and (select privado.papel()) = 'dono');
create policy fotos_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and (select privado.papel()) = 'dono');
create policy fotos_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and (select privado.papel()) = 'dono');

-- ---------- Atualização ao vivo ----------
alter publication supabase_realtime add table public.produtos, public.encomendas, public.movimentos;
