-- Bolsa de condicional: a cliente leva peças para provar em casa. Elas saem do
-- disponível, continuam sendo da loja e voltam ou viram venda.

-- ---------- Tabelas ----------
create table public.bolsas (
  id uuid primary key,
  cliente text not null check (length(trim(cliente)) between 1 and 80),
  telefone text not null check (length(trim(telefone)) between 1 and 30),
  saida timestamptz not null,
  prazo date not null,
  aberta_em timestamptz not null default now(),
  aberta_por_id uuid,
  aberta_por_nome text not null,
  fechada_em timestamptz,
  fechada_por_id uuid,
  fechada_por_nome text
);
create index bolsas_abertas on public.bolsas (prazo) where fechada_em is null;

create table public.bolsa_itens (
  id uuid primary key default gen_random_uuid(),
  bolsa_id uuid not null references public.bolsas,
  produto_id uuid not null references public.produtos,
  qtd int not null check (qtd > 0),
  preco numeric(12,2) not null check (preco >= 0),
  devolvida int not null default 0 check (devolvida >= 0),
  vendida int not null default 0 check (vendida >= 0),
  unique (bolsa_id, produto_id),
  check (devolvida + vendida <= qtd)
);
create index bolsa_itens_produto on public.bolsa_itens (produto_id);

-- Fica na peça porque quem só consulta vê a quantidade, mas não vê as bolsas.
alter table public.produtos add column em_condicional int not null default 0 check (em_condicional >= 0);
alter table public.vendas add column bolsa_id uuid references public.bolsas;
alter table public.movimentos add column bolsa_id uuid references public.bolsas;
create index vendas_bolsa on public.vendas (bolsa_id);
create index movimentos_bolsa on public.movimentos (bolsa_id);
alter table public.movimentos drop constraint movimentos_tipo_check;
alter table public.movimentos add constraint movimentos_tipo_check
  check (tipo in ('entrada','saida','devolucao','ajuste','estorno','condicional','retorno'));

-- ---------- Regras de leitura ----------
-- Bolsas têm nome e telefone de cliente: leitor não vê.
alter table public.bolsas enable row level security;
alter table public.bolsa_itens enable row level security;
revoke all on public.bolsas, public.bolsa_itens from anon, authenticated;
grant select on public.bolsas, public.bolsa_itens to authenticated;
create policy ler on public.bolsas for select to authenticated using ((select privado.papel()) in ('dono','vendedor'));
create policy ler on public.bolsa_itens for select to authenticated using ((select privado.papel()) in ('dono','vendedor'));

-- ---------- Peça central: passa a conhecer a bolsa ----------
drop function privado.mover(uuid,uuid,text,int,numeric,numeric,numeric,text,timestamptz,uuid,uuid,bigint);
create function privado.mover(
  p_chave uuid, p_produto uuid, p_tipo text, p_delta int, p_preco numeric, p_desconto numeric,
  p_custo numeric, p_motivo text, p_data timestamptz,
  p_venda uuid default null, p_encomenda uuid default null, p_estorno_de bigint default null,
  p_bolsa uuid default null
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
  update public.produtos set qtd = qtd + p_delta,
    -- O que sai para uma bolsa deixa o disponível, mas continua sendo da loja.
    em_condicional = em_condicional - case when p_tipo in ('condicional','retorno') then p_delta else 0 end
  where id = p.id;
  insert into public.movimentos (chave, produto_id, produto_nome, sku, modelo, marca, tipo, delta, saldo,
    preco, desconto, motivo, data, usuario_id, usuario_nome, venda_id, encomenda_id, estorno_de, bolsa_id)
  values (p_chave, p.id, concat_ws(' ', p.nome, nullif(p.cor,''), nullif(p.tamanho,'')), p.sku, p.nome, p.marca,
    p_tipo, p_delta, p.qtd + p_delta, coalesce(p_preco,0), coalesce(p_desconto,0), left(coalesce(p_motivo,''),140),
    p_data, auth.uid(), v_nome, p_venda, p_encomenda, p_estorno_de, p_bolsa)
  returning id into v_id;
  insert into public.movimento_custos values (v_id,
    coalesce(p_custo, (select custo from public.produto_custos where produto_id = p.id), 0));
  return v_id;
end $$;
revoke all on function privado.mover(uuid,uuid,text,int,numeric,numeric,numeric,text,timestamptz,uuid,uuid,bigint,uuid) from public;

-- ---------- Abrir ----------
-- p_id vem do navegador: repetir o envio não abre outra bolsa.
create function public.abrir_bolsa(
  p_id uuid, p_itens jsonb, p_cliente text, p_telefone text, p_saida timestamptz, p_prazo date
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_saida timestamptz := coalesce(p_saida, now()); r record;
begin
  perform privado.exigir('dono','vendedor');
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
  if exists (select 1 from public.bolsas where id = p_id) then return p_id; end if;
  if jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) = 0 then
    raise exception 'Adicione ao menos uma peça.';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_itens) as x(produto_id uuid, qtd int)
    where x.produto_id is null or coalesce(x.qtd,0) <= 0) then
    raise exception 'Confira as quantidades.';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_itens) as x(produto_id uuid) group by x.produto_id having count(*) > 1) then
    raise exception 'A mesma peça aparece mais de uma vez na bolsa.';
  end if;
  if coalesce(trim(p_cliente),'') = '' then raise exception 'Informe o nome da cliente.'; end if;
  if coalesce(trim(p_telefone),'') = '' then raise exception 'Informe o telefone da cliente.'; end if;
  if p_prazo is null then raise exception 'Informe o prazo de devolução.'; end if;
  if p_prazo < (v_saida at time zone 'America/Sao_Paulo')::date then
    raise exception 'O prazo não pode vir antes da saída.';
  end if;
  insert into public.bolsas (id, cliente, telefone, saida, prazo, aberta_por_id, aberta_por_nome)
  values (p_id, trim(p_cliente), trim(p_telefone), v_saida, p_prazo, auth.uid(),
    (select nome from public.perfis where id = auth.uid()));
  -- Ordem fixa evita que dois pedidos travem um ao outro.
  for r in select x.produto_id, x.qtd from jsonb_to_recordset(p_itens) as x(produto_id uuid, qtd int) order by x.produto_id loop
    perform privado.mover(gen_random_uuid(), r.produto_id, 'condicional', -r.qtd, 0, 0, null, '', v_saida,
      null, null, null, p_id);
    insert into public.bolsa_itens (bolsa_id, produto_id, qtd, preco)
    select p_id, id, r.qtd, preco from public.produtos where id = r.produto_id;
  end loop;
  return p_id;
end $$;

-- ---------- Fechar, inteira ou em partes ----------
-- p_itens: [{produto_id, devolvida, vendida, preco}]. O que não vier continua com a cliente.
create function public.fechar_bolsa(
  p_id uuid, p_bolsa uuid, p_itens jsonb, p_pagamento text, p_desconto numeric
) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.bolsas; i public.bolsa_itens; r record; v_bolsa uuid; v_chave uuid := p_id; v_venda jsonb;
begin
  perform privado.exigir('dono','vendedor');
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
  -- Envio repetido: o primeiro movimento deste fechamento guarda o código.
  select bolsa_id into v_bolsa from public.movimentos where chave = p_id;
  if found and v_bolsa = p_bolsa then return; end if;
  if found or exists (select 1 from public.vendas where id = p_id) then
    raise exception 'Este código já foi usado. Recarregue a página.';
  end if;
  select * into b from public.bolsas where id = p_bolsa for update;
  if not found then raise exception 'Bolsa não encontrada.'; end if;
  if b.fechada_em is not null then raise exception 'Esta bolsa já foi fechada.'; end if;
  if jsonb_typeof(p_itens) is distinct from 'array' then raise exception 'Informe o que foi devolvido ou vendido.'; end if;
  if exists (select 1 from jsonb_to_recordset(p_itens) as x(produto_id uuid, devolvida int, vendida int)
    where x.produto_id is null or coalesce(x.devolvida,0) < 0 or coalesce(x.vendida,0) < 0) then
    raise exception 'Confira as quantidades.';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_itens) as x(produto_id uuid) group by x.produto_id having count(*) > 1) then
    raise exception 'A mesma peça aparece mais de uma vez.';
  end if;
  for r in select x.produto_id, coalesce(x.devolvida,0) as devolvida, coalesce(x.vendida,0) as vendida
    from jsonb_to_recordset(p_itens) as x(produto_id uuid, devolvida int, vendida int)
    where coalesce(x.devolvida,0) + coalesce(x.vendida,0) > 0 order by x.produto_id
  loop
    select * into i from public.bolsa_itens where bolsa_id = p_bolsa and produto_id = r.produto_id;
    if not found then raise exception 'Esta peça não está na bolsa.'; end if;
    if r.devolvida + r.vendida > i.qtd - i.devolvida - i.vendida then
      raise exception 'A quantidade passa do que ainda está com a cliente.';
    end if;
    update public.bolsa_itens set devolvida = devolvida + r.devolvida, vendida = vendida + r.vendida where id = i.id;
    -- A peça vendida também retorna antes: a venda segue a mesma regra de sempre.
    -- Ela fica travada até o fim, então ninguém a pega no meio.
    perform privado.mover(v_chave, r.produto_id, 'retorno', r.devolvida + r.vendida, 0, 0, null,
      concat_ws(', ', case when r.devolvida > 0 then r.devolvida || ' devolvida(s)' end,
        case when r.vendida > 0 then r.vendida || ' vendida(s)' end), now(), null, null, null, p_bolsa);
    v_chave := gen_random_uuid();
  end loop;
  if v_chave = p_id then raise exception 'Informe o que foi devolvido ou vendido.'; end if;
  select jsonb_agg(jsonb_build_object('produto_id', x.produto_id, 'qtd', x.vendida, 'preco', x.preco)) into v_venda
    from jsonb_to_recordset(p_itens) as x(produto_id uuid, vendida int, preco numeric) where coalesce(x.vendida,0) > 0;
  if v_venda is not null then
    if p_pagamento is null then raise exception 'Escolha o pagamento.'; end if;
    perform public.registrar_venda(p_id, v_venda, p_pagamento, p_desconto, b.cliente, 'Bolsa de condicional', null);
    update public.vendas set bolsa_id = p_bolsa where id = p_id;
  end if;
  if not exists (select 1 from public.bolsa_itens where bolsa_id = p_bolsa and devolvida + vendida < qtd) then
    update public.bolsas set fechada_em = now(), fechada_por_id = auth.uid(),
      fechada_por_nome = (select nome from public.perfis where id = auth.uid()) where id = p_bolsa;
  end if;
end $$;

-- ---------- Funções que passam a considerar as bolsas ----------
create or replace function public.registrar_movimento(
  p_chave uuid, p_produto uuid, p_tipo text, p_qtd int, p_valor numeric, p_motivo text, p_data timestamptz
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_atual int; v_fora int; v_custo numeric;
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
  select qtd, em_condicional into v_atual, v_fora from public.produtos where id = p_produto for update;
  if not found then raise exception 'Peça não encontrada.'; end if;
  if p_tipo = 'ajuste' then
    if p_qtd = v_atual then raise exception 'A contagem é igual ao saldo atual.'; end if;
    return privado.mover(p_chave, p_produto, 'ajuste', p_qtd - v_atual, 0, 0, null,
      coalesce(nullif(p_motivo,''), 'Contagem (antes: ' || v_atual || ')'), coalesce(p_data, now()));
  end if;
  if p_tipo = 'entrada' then
    v_custo := round(coalesce(p_valor,0),2);
    -- Custo médio: mistura o custo das peças antigas, inclusive as que estão em bolsas, com o das novas.
    update public.produto_custos set custo = round((custo * (v_atual + v_fora) + v_custo * p_qtd) / (v_atual + v_fora + p_qtd), 2)
      where produto_id = p_produto;
    return privado.mover(p_chave, p_produto, 'entrada', p_qtd, 0, 0, v_custo, p_motivo, coalesce(p_data, now()));
  end if;
  return privado.mover(p_chave, p_produto, 'devolucao', p_qtd, round(coalesce(p_valor,0),2), 0, null,
    p_motivo, coalesce(p_data, now()));
end $$;

create or replace function public.receber_encomenda(p_id uuid, p_custo numeric) returns void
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
  select qtd + em_condicional into v_atual from public.produtos where id = e.produto_id for update;
  update public.produto_custos set custo = round((custo * v_atual + v_custo * e.qtd) / (v_atual + e.qtd), 2)
    where produto_id = e.produto_id;
  perform privado.mover(gen_random_uuid(), e.produto_id, 'entrada', e.qtd, 0, 0, v_custo,
    'Encomenda recebida', now(), null, e.id);
  update public.encomendas set status = 'recebido', recebida_em = now() where id = e.id;
end $$;

create or replace function public.estornar(p_mov bigint, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_venda uuid; v_tipo text; r record;
begin
  perform privado.exigir('dono');
  select venda_id, tipo into v_venda, v_tipo from public.movimentos where id = p_mov;
  if not found then raise exception 'Movimento não encontrado.'; end if;
  if v_tipo in ('condicional','retorno') then
    raise exception 'Este movimento pertence a uma bolsa e não pode ser estornado sozinho.';
  end if;
  if v_venda is null then perform privado.estornar_um(p_mov, p_motivo); return; end if;
  -- Venda é estornada inteira.
  update public.vendas set estornada_em = now() where id = v_venda and estornada_em is null;
  if not found then raise exception 'Esta venda já foi estornada.'; end if;
  for r in select id from public.movimentos where venda_id = v_venda and tipo = 'saida' order by produto_id, id loop
    perform privado.estornar_um(r.id, p_motivo);
  end loop;
end $$;

create or replace function public.excluir_produto(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  if exists (select 1 from public.encomendas where produto_id = p_id and status <> 'recebido') then
    raise exception 'Esta peça tem encomenda em aberto. Conclua ou exclua a encomenda antes.';
  end if;
  update public.produtos set arquivado = true where id = p_id and not arquivado and em_condicional = 0;
  if not found then
    if exists (select 1 from public.produtos where id = p_id and not arquivado) then
      raise exception 'Esta peça está em uma bolsa de condicional. Feche a bolsa antes.';
    end if;
    raise exception 'Peça não encontrada.';
  end if;
end $$;

-- A versão 2 impede que o app antigo restaure sem as bolsas.
create or replace function public.baixar_backup() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  return jsonb_build_object('app','gestao-estoque','versao',2,'gerado',now(),
    'loja',(select to_jsonb(t) from public.loja t),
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
    public.bolsas, public.bolsa_itens in exclusive mode;
  if p->>'app' is distinct from 'gestao-estoque' or coalesce(p->>'versao','') not in ('1','2') then
    raise exception 'Este arquivo não é um backup válido.';
  end if;
  if exists (select 1 from public.produtos) or exists (select 1 from public.movimentos)
    or exists (select 1 from public.encomendas) or exists (select 1 from public.bolsas) then
    raise exception 'Só é possível restaurar em um estoque vazio.';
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

revoke all on function public.abrir_bolsa(uuid,jsonb,text,text,timestamptz,date) from public, anon;
revoke all on function public.fechar_bolsa(uuid,uuid,jsonb,text,numeric) from public, anon;
grant execute on function public.abrir_bolsa(uuid,jsonb,text,text,timestamptz,date) to authenticated;
grant execute on function public.fechar_bolsa(uuid,uuid,jsonb,text,numeric) to authenticated;

-- ---------- Atualização ao vivo ----------
alter publication supabase_realtime add table public.bolsas, public.bolsa_itens;
