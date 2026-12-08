-- Cadastro de clientes. Vendas, encomendas e bolsas passam a apontar para o
-- cliente, mas continuam guardando o nome como texto: mudar o cadastro não
-- muda o histórico. Cliente nunca é apagado, só marcado como excluído.

-- ---------- Comparar nomes e telefones ----------
-- "  Ána   Paula " e "ana paula" têm a mesma chave.
create function privado.limpar_nome(p text) returns text
language sql immutable set search_path = '' as $$
  select left(regexp_replace(trim(coalesce(p, '')), '\s+', ' ', 'g'), 80)
$$;
create function privado.chave_nome(p text) returns text
language sql immutable set search_path = '' as $$
  select translate(lower(privado.limpar_nome(p)),
    'áàâãäåéèêëíìîïóòôõöúùûüçñýÿ', 'aaaaaaeeeeiiiiooooouuuucnyy')
$$;
-- "(11) 90000-0000" e "11 90000-0000" são o mesmo telefone.
create function privado.chave_fone(p text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(nullif(regexp_replace(coalesce(p, ''), '\D', '', 'g'), ''), lower(trim(coalesce(p, ''))))
$$;
create function privado.cpf_valido(p text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare d int[]; s int;
begin
  if p is null or p !~ '^[0-9]{11}$' or p ~ '^(.)\1{10}$' then return false; end if;
  d := array(select substr(p, i, 1)::int from generate_series(1, 11) i);
  s := 0; for i in 1..9 loop s := s + d[i] * (11 - i); end loop;
  if (s * 10) % 11 % 10 <> d[10] then return false; end if;
  s := 0; for i in 1..10 loop s := s + d[i] * (12 - i); end loop;
  return (s * 10) % 11 % 10 = d[11];
end $$;
revoke all on function privado.limpar_nome(text), privado.chave_nome(text), privado.chave_fone(text),
  privado.cpf_valido(text) from public;

-- ---------- Tabela ----------
create table public.clientes (
  id uuid primary key,
  nome text not null check (length(nome) between 1 and 80 and nome = trim(nome)),
  telefone text check (length(telefone) between 1 and 30),
  cpf text check (cpf ~ '^[0-9]{11}$'),
  email text check (length(email) <= 120 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  excluido boolean not null default false,
  criado_em timestamptz not null default now()
);
-- Telefone e CPF repetidos só contam entre clientes não excluídos.
create unique index clientes_telefone on public.clientes (privado.chave_fone(telefone)) where not excluido and telefone is not null;
create unique index clientes_cpf on public.clientes (cpf) where not excluido and cpf is not null;

alter table public.vendas add column cliente_id uuid references public.clientes;
alter table public.encomendas add column cliente_id uuid references public.clientes;
alter table public.bolsas add column cliente_id uuid references public.clientes;
create index vendas_cliente on public.vendas (cliente_id);
create index encomendas_cliente on public.encomendas (cliente_id);
create index bolsas_cliente on public.bolsas (cliente_id);

-- ---------- Regras de leitura ----------
-- Leitor não vê clientes, como já acontece com vendas, encomendas e bolsas.
alter table public.clientes enable row level security;
revoke all on public.clientes from anon, authenticated;
grant select on public.clientes to authenticated;
create policy ler on public.clientes for select to authenticated using ((select privado.papel()) in ('dono','vendedor'));

-- ---------- Conferências usadas por várias funções ----------
-- Trava única: dois cadastros simultâneos com o mesmo telefone não passam juntos.
create function privado.conferir_contato(p_id uuid, p_fone text, p_cpf text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(727275);
  if p_fone is not null and exists (select 1 from public.clientes
    where not excluido and id <> p_id and telefone is not null and privado.chave_fone(telefone) = privado.chave_fone(p_fone)) then
    raise exception 'Já existe um cliente com esse telefone.';
  end if;
  if p_cpf is not null and exists (select 1 from public.clientes where not excluido and id <> p_id and cpf = p_cpf) then
    raise exception 'Já existe um cliente com esse CPF.';
  end if;
end $$;
revoke all on function privado.conferir_contato(uuid,text,text) from public;

-- Nome do cliente ativo, ou erro.
create function privado.nome_cliente(p_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v text;
begin
  select nome into v from public.clientes where id = p_id and not excluido;
  if not found then raise exception 'Cliente não encontrado. Escolha outro ou cadastre de novo.'; end if;
  return v;
end $$;
revoke all on function privado.nome_cliente(uuid) from public;

-- ---------- Cadastrar e editar ----------
-- p_id vem do navegador: cliente novo e edição usam a mesma função, e o reenvio não duplica.
create function public.salvar_cliente(p_id uuid, p_dados jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_nome text; v_fone text; v_cpf text; v_email text; v_cpf_bruto text;
begin
  perform privado.exigir('dono','vendedor');
  if p_id is null then raise exception 'Cliente inválido.'; end if;
  v_nome := regexp_replace(trim(coalesce(p_dados->>'nome', '')), '\s+', ' ', 'g');
  v_fone := nullif(trim(coalesce(p_dados->>'telefone', '')), '');
  v_cpf_bruto := nullif(trim(coalesce(p_dados->>'cpf', '')), '');
  v_cpf := regexp_replace(v_cpf_bruto, '[.\-\s]', '', 'g');
  v_email := nullif(trim(coalesce(p_dados->>'email', '')), '');
  if v_nome = '' then raise exception 'Informe o nome do cliente.'; end if;
  if length(v_nome) > 80 then raise exception 'O nome pode ter até 80 letras.'; end if;
  if length(v_fone) > 30 then raise exception 'O telefone pode ter até 30 letras.'; end if;
  if v_cpf_bruto is not null and not privado.cpf_valido(v_cpf) then raise exception 'CPF inválido. Confira os números.'; end if;
  if v_email is not null and (length(v_email) > 120 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'E-mail inválido. Exemplo: nome@email.com';
  end if;
  perform privado.conferir_contato(p_id, v_fone, v_cpf);
  insert into public.clientes as c (id, nome, telefone, cpf, email) values (p_id, v_nome, v_fone, v_cpf, v_email)
  on conflict (id) do update set nome = excluded.nome, telefone = excluded.telefone, cpf = excluded.cpf, email = excluded.email
    where not c.excluido
  returning id into v_id;
  if v_id is null then raise exception 'Cliente não encontrado.'; end if;
  return v_id;
end $$;

-- Exclusão lógica: a linha fica, e vendas, encomendas e bolsas continuam ligadas a ela.
create function public.excluir_cliente(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  update public.clientes set excluido = true where id = p_id and not excluido;
  if not found then raise exception 'Cliente não encontrado.'; end if;
end $$;

-- ---------- Venda: aceita o cliente do cadastro ----------
drop function public.registrar_venda(uuid,jsonb,text,numeric,text,text,timestamptz);
-- p_id vem do navegador: repetir o envio não vende de novo.
-- Com p_cliente_id, o nome gravado é o do cadastro. Sem ele, vale o texto (app antigo).
create function public.registrar_venda(
  p_id uuid, p_itens jsonb, p_pagamento text, p_desconto numeric, p_cliente text, p_motivo text, p_data timestamptz,
  p_cliente_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_sub numeric(12,2); v_resta numeric(12,2); v_parte numeric(12,2); v_n int; v_i int := 0; r record; v_cliente text;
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
  v_cliente := case when p_cliente_id is null then left(coalesce(p_cliente,''),80) else privado.nome_cliente(p_cliente_id) end;
  insert into public.vendas (id, cliente, cliente_id, pagamento, subtotal, desconto, data, usuario_id, usuario_nome)
  values (p_id, v_cliente, p_cliente_id, p_pagamento, v_sub, round(coalesce(p_desconto,0),2),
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

-- ---------- Encomenda: aceita o cliente do cadastro ----------
-- p_dados.cliente_id liga ao cadastro. Sem ele, vale o texto em p_dados.cliente (app antigo e
-- encomendas de antes do cadastro). Editar sem trocar o cliente mantém o nome gravado.
create or replace function public.salvar_encomenda(p_id uuid, p_dados jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_prod uuid := nullif(p_dados->>'produto_id','')::uuid; p public.produtos; v_status text;
  v_cli_id uuid := nullif(p_dados->>'cliente_id','')::uuid; v_cli text; v_antes public.encomendas;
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
  if v_cli_id is null then
    v_cli := left(coalesce(p_dados->>'cliente',''),80);
  else
    select * into v_antes from public.encomendas where id = p_id;
    -- O cliente pode ter sido excluído depois: a encomenda dele continua editável.
    v_cli := case when v_antes.cliente_id = v_cli_id then v_antes.cliente else privado.nome_cliente(v_cli_id) end;
  end if;
  insert into public.encomendas as e (id, produto_id, marca, nome, cor, tamanho, qtd, cliente, cliente_id, obs, status, pedida_em)
  values (p_id, v_prod, coalesce(p.marca, trim(p_dados->>'marca'), ''), coalesce(p.nome, trim(p_dados->>'nome')),
    coalesce(p.cor, trim(p_dados->>'cor'), ''), coalesce(p.tamanho, p_dados->>'tamanho', ''), (p_dados->>'qtd')::int,
    v_cli, v_cli_id, left(coalesce(p_dados->>'obs',''),140), v_status,
    case when v_status = 'pedido' then now() end)
  on conflict (id) do update set produto_id = excluded.produto_id, marca = excluded.marca, nome = excluded.nome,
    cor = excluded.cor, tamanho = excluded.tamanho, qtd = excluded.qtd, cliente = excluded.cliente,
    cliente_id = excluded.cliente_id, obs = excluded.obs, status = excluded.status,
    pedida_em = case when excluded.status = 'pedido' then coalesce(e.pedida_em, now()) end
    where e.status <> 'recebido'
  returning id into v_id;
  if v_id is null then raise exception 'Encomenda recebida não pode ser editada. Estorne a entrada antes.'; end if;
  return v_id;
end $$;

-- ---------- Bolsa: cliente do cadastro, com telefone ----------
drop function public.abrir_bolsa(uuid,jsonb,text,text,timestamptz,date);
-- p_id vem do navegador: repetir o envio não abre outra bolsa.
-- Com p_cliente_id, nome e telefone vêm do cadastro. Se o cliente não tiver telefone,
-- p_telefone é gravado no cadastro. Sem p_cliente_id, valem os textos (app antigo).
create function public.abrir_bolsa(
  p_id uuid, p_itens jsonb, p_cliente text, p_telefone text, p_saida timestamptz, p_prazo date,
  p_cliente_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_saida timestamptz := coalesce(p_saida, now()); r record; c public.clientes;
  v_cliente text := trim(p_cliente); v_fone text := trim(p_telefone);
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
  if p_cliente_id is not null then
    v_cliente := privado.nome_cliente(p_cliente_id);
    select * into c from public.clientes where id = p_cliente_id for update;
    if c.telefone is not null then v_fone := c.telefone;
    elsif coalesce(v_fone,'') <> '' then
      if length(v_fone) > 30 then raise exception 'O telefone pode ter até 30 letras.'; end if;
      perform privado.conferir_contato(c.id, v_fone, null);
      update public.clientes set telefone = v_fone where id = c.id;
    end if;
  end if;
  if coalesce(v_cliente,'') = '' then raise exception 'Informe o nome da cliente.'; end if;
  if coalesce(v_fone,'') = '' then raise exception 'Informe o telefone da cliente.'; end if;
  if p_prazo is null then raise exception 'Informe o prazo de devolução.'; end if;
  if p_prazo < (v_saida at time zone 'America/Sao_Paulo')::date then
    raise exception 'O prazo não pode vir antes da saída.';
  end if;
  insert into public.bolsas (id, cliente, cliente_id, telefone, saida, prazo, aberta_por_id, aberta_por_nome)
  values (p_id, v_cliente, p_cliente_id, v_fone, v_saida, p_prazo, auth.uid(),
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

-- A venda que sai da bolsa fica com o cliente da bolsa, mesmo que ele tenha sido excluído.
create or replace function public.fechar_bolsa(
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
    update public.vendas set bolsa_id = p_bolsa, cliente_id = b.cliente_id where id = p_id;
  end if;
  if not exists (select 1 from public.bolsa_itens where bolsa_id = p_bolsa and devolvida + vendida < qtd) then
    update public.bolsas set fechada_em = now(), fechada_por_id = auth.uid(),
      fechada_por_nome = (select nome from public.perfis where id = auth.uid()) where id = p_bolsa;
  end if;
end $$;

-- ---------- Clientes a partir dos nomes já gravados ----------
-- Nomes iguais (sem diferenciar maiúscula, acento e espaços) com o mesmo telefone, ou sem
-- telefone, viram um cliente só. Nomes iguais com telefones diferentes viram clientes
-- diferentes. O telefone vem das bolsas. Venda ou encomenda cujo nome bate com mais de um
-- cliente fica sem cliente_id. Se dois nomes diferentes usam o mesmo telefone, só o cliente
-- mais antigo fica com ele; o outro fica sem telefone (a bolsa guarda o número dela).
-- Só olha registros ainda sem cliente_id.
create function privado.criar_clientes() returns void
language plpgsql security definer set search_path = '' as $$
begin
  create temp table cli_grupos on commit drop as
  with r as (
    select privado.chave_nome(cliente) chave, privado.limpar_nome(cliente) nome, '' fone, null::text tel, data quando
      from public.vendas where cliente_id is null and bolsa_id is null
    union all select privado.chave_nome(cliente), privado.limpar_nome(cliente), '', null, criada_em
      from public.encomendas where cliente_id is null
    union all select privado.chave_nome(cliente), privado.limpar_nome(cliente), privado.chave_fone(telefone),
      left(trim(telefone), 30), saida from public.bolsas where cliente_id is null
  ), f as (
    select chave, fone, nome, count(*) n, min(quando) primeiro, max(quando) ultimo,
      mode() within group (order by tel) tel
    from r where chave <> '' group by chave, fone, nome
  )
  -- Entre as formas do nome, vale a mais usada; no empate, a que tem maiúscula e depois a mais recente.
  select gen_random_uuid() id, chave, fone,
    (array_agg(nome order by n desc, nome = lower(nome), ultimo desc))[1] nome,
    (array_agg(tel order by n desc, ultimo desc) filter (where tel is not null))[1] tel,
    min(primeiro) primeiro
  from f group by chave, fone;
  -- Nome que aparece em bolsa já tem cliente com telefone: o grupo sem telefone sobra.
  delete from cli_grupos g where g.fone = '' and exists (select 1 from cli_grupos x where x.chave = g.chave and x.fone <> '');
  -- O mesmo telefone em nomes diferentes: fica com o cliente mais antigo.
  update cli_grupos g set tel = null where g.tel is not null and (
    exists (select 1 from cli_grupos x where x.fone = g.fone and x.chave <> g.chave and (x.primeiro, x.chave) < (g.primeiro, g.chave))
    or exists (select 1 from public.clientes c where not c.excluido and c.telefone is not null and privado.chave_fone(c.telefone) = g.fone));
  insert into public.clientes (id, nome, telefone, criado_em) select id, nome, tel, coalesce(primeiro, now()) from cli_grupos;

  update public.bolsas b set cliente_id = g.id from cli_grupos g
    where b.cliente_id is null and g.chave = privado.chave_nome(b.cliente) and g.fone = privado.chave_fone(b.telefone);
  update public.vendas v set cliente_id = b.cliente_id from public.bolsas b
    where v.cliente_id is null and v.bolsa_id = b.id and b.cliente_id is not null;
  update public.vendas v set cliente_id = g.id from cli_grupos g
    where v.cliente_id is null and v.bolsa_id is null and g.chave = privado.chave_nome(v.cliente)
      and (select count(*) from cli_grupos x where x.chave = g.chave) = 1;
  update public.encomendas e set cliente_id = g.id from cli_grupos g
    where e.cliente_id is null and g.chave = privado.chave_nome(e.cliente)
      and (select count(*) from cli_grupos x where x.chave = g.chave) = 1;
  drop table pg_temp.cli_grupos;
end $$;
revoke all on function privado.criar_clientes() from public;

select privado.criar_clientes();

-- ---------- Backup ----------
-- A versão 4 impede que o app antigo restaure sem os clientes.
create or replace function public.baixar_backup() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  return jsonb_build_object('app','gestao-estoque','versao',4,'gerado',now(),
    'loja',(select to_jsonb(t) from public.loja t),
    'grades',(select coalesce(jsonb_agg(t),'[]') from public.grades t),
    'clientes',(select coalesce(jsonb_agg(t),'[]') from public.clientes t),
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
    public.bolsas, public.bolsa_itens, public.grades, public.clientes in exclusive mode;
  if p->>'app' is distinct from 'gestao-estoque' or coalesce(p->>'versao','') not in ('1','2','3','4') then
    raise exception 'Este arquivo não é um backup válido.';
  end if;
  if exists (select 1 from public.produtos) or exists (select 1 from public.movimentos)
    or exists (select 1 from public.encomendas) or exists (select 1 from public.bolsas)
    or exists (select 1 from public.clientes) then
    raise exception 'Só é possível restaurar em um estoque vazio.';
  end if;
  -- Backup antigo não tem grades: ficam as que já existem.
  if jsonb_typeof(p->'grades') = 'array' then
    delete from public.grades;
    insert into public.grades select * from jsonb_populate_recordset(null::public.grades, p->'grades');
  end if;
  insert into public.clientes select * from jsonb_populate_recordset(null::public.clientes, coalesce(p->'clientes', '[]'));
  insert into public.produtos select * from jsonb_populate_recordset(null::public.produtos,
    -- Backup antigo não tem esta coluna.
    (select jsonb_agg('{"em_condicional":0}'::jsonb || e) from jsonb_array_elements(p->'produtos') e));
  insert into public.produto_custos select * from jsonb_populate_recordset(null::public.produto_custos, p->'produto_custos');
  insert into public.bolsas select * from jsonb_populate_recordset(null::public.bolsas, p->'bolsas');
  insert into public.bolsa_itens select * from jsonb_populate_recordset(null::public.bolsa_itens, p->'bolsa_itens');
  insert into public.vendas (id, cliente, cliente_id, pagamento, subtotal, desconto, data, usuario_id, usuario_nome, estornada_em, bolsa_id)
    select id, cliente, cliente_id, pagamento, subtotal, desconto, data, usuario_id, usuario_nome, estornada_em, bolsa_id
    from jsonb_populate_recordset(null::public.vendas, p->'vendas');
  insert into public.encomendas select * from jsonb_populate_recordset(null::public.encomendas, p->'encomendas');
  insert into public.movimentos overriding system value
    select * from jsonb_populate_recordset(null::public.movimentos, p->'movimentos');
  insert into public.movimento_custos select * from jsonb_populate_recordset(null::public.movimento_custos, p->'movimento_custos');
  perform setval(pg_get_serial_sequence('public.movimentos','id'), coalesce((select max(id) from public.movimentos), 1),
    exists (select 1 from public.movimentos));
  -- Backup de antes do cadastro: os clientes saem dos nomes, como na migração.
  if jsonb_typeof(p->'clientes') is distinct from 'array' then perform privado.criar_clientes(); end if;
  update public.loja set nome = coalesce(p->'loja'->>'nome', nome), cor = coalesce(p->'loja'->>'cor', cor) where id = 1;
end $$;

-- Só pessoas logadas chamam as funções; cada uma confere o papel por dentro.
revoke all on function public.salvar_cliente(uuid,jsonb) from public, anon;
revoke all on function public.excluir_cliente(uuid) from public, anon;
revoke all on function public.registrar_venda(uuid,jsonb,text,numeric,text,text,timestamptz,uuid) from public, anon;
revoke all on function public.abrir_bolsa(uuid,jsonb,text,text,timestamptz,date,uuid) from public, anon;
grant execute on function public.salvar_cliente(uuid,jsonb) to authenticated;
grant execute on function public.excluir_cliente(uuid) to authenticated;
grant execute on function public.registrar_venda(uuid,jsonb,text,numeric,text,text,timestamptz,uuid) to authenticated;
grant execute on function public.abrir_bolsa(uuid,jsonb,text,text,timestamptz,date,uuid) to authenticated;

-- ---------- Atualização ao vivo ----------
alter publication supabase_realtime add table public.clientes;
