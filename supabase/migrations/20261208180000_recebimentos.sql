-- Situação do pagamento da venda (issue #14). O dinheiro que entra fica em recebimentos:
-- uma venda pode ter vários, cada um com a sua forma. A situação (pago, parcial, pendente,
-- cancelada) é sempre calculada a partir deles e do estorno, nunca digitada.
-- Recebimento nunca é apagado, só marcado como desfeito.

-- ---------- Tabela ----------
create table public.recebimentos (
  id uuid primary key,
  venda_id uuid not null references public.vendas,
  valor numeric(12,2) not null check (valor > 0),
  forma text not null check (forma in ('dinheiro','pix','debito','credito','outro')),
  data timestamptz not null,
  usuario_id uuid,
  usuario_nome text not null,
  criado_em timestamptz not null default now(),
  desfeito boolean not null default false,
  desfeito_em timestamptz,
  desfeito_por_nome text
);
create index recebimentos_venda on public.recebimentos (venda_id);

-- Leitor não vê recebimentos, como já acontece com vendas.
alter table public.recebimentos enable row level security;
revoke all on public.recebimentos from anon, authenticated;
grant select on public.recebimentos to authenticated;
create policy ler on public.recebimentos for select to authenticated using ((select privado.papel()) in ('dono','vendedor'));

-- Venda "a receber" ainda não tem forma de pagamento.
alter table public.vendas alter column pagamento drop not null;

-- ---------- Vendas que já existem ----------
-- Toda venda de antes desta mudança conta como paga: um recebimento do total, na forma e na
-- data da venda. Também usada para restaurar backups antigos.
create function privado.quitar_vendas() returns void
language sql security definer set search_path = '' as $$
  insert into public.recebimentos (id, venda_id, valor, forma, data, usuario_id, usuario_nome)
  select gen_random_uuid(), v.id, v.total, coalesce(v.pagamento, 'outro'), v.data, v.usuario_id, v.usuario_nome
  from public.vendas v
  where v.total > 0 and not exists (select 1 from public.recebimentos r where r.venda_id = v.id)
$$;
revoke all on function privado.quitar_vendas() from public;
select privado.quitar_vendas();

-- ---------- Situação ----------
create function privado.situacao(p_estornada timestamptz, p_total numeric, p_recebido numeric) returns text
language sql immutable set search_path = '' as $$
  select case when p_estornada is not null then 'cancelada' when p_recebido >= p_total then 'pago'
    when p_recebido > 0 then 'parcial' else 'pendente' end
$$;
revoke all on function privado.situacao(timestamptz,numeric,numeric) from public;
grant execute on function privado.situacao(timestamptz,numeric,numeric) to authenticated;

-- Roda com os direitos de quem chama: as regras de leitura de vendas e recebimentos valem.
-- Venda cancelada não tem nada a receber.
create function public.situacao_vendas(p_ids uuid[])
returns table (id uuid, total numeric, recebido numeric, falta numeric, situacao text)
language sql stable set search_path = '' as $$
  select v.id, v.total, r.recebido,
    case when v.estornada_em is null then greatest(v.total - r.recebido, 0) else 0 end,
    privado.situacao(v.estornada_em, v.total, r.recebido)
  from public.vendas v
  cross join lateral (select coalesce(sum(x.valor), 0) as recebido from public.recebimentos x
    where x.venda_id = v.id and not x.desfeito) r
  where v.id = any (p_ids)
$$;

-- ---------- Venda: paga agora, em parte ou a receber ----------
drop function public.registrar_venda(uuid,jsonb,text,numeric,text,text,timestamptz,uuid);
-- p_id vem do navegador: repetir o envio não vende de novo.
-- Com p_cliente_id, o nome gravado é o do cadastro. Sem ele, vale o texto (app antigo).
-- p_recebido: nulo = pago agora (o total), 0 = a receber, outro valor = pago em parte.
create function public.registrar_venda(
  p_id uuid, p_itens jsonb, p_pagamento text, p_desconto numeric, p_cliente text, p_motivo text, p_data timestamptz,
  p_cliente_id uuid default null, p_recebido numeric default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_sub numeric(12,2); v_resta numeric(12,2); v_parte numeric(12,2); v_n int; v_i int := 0; r record; v_cliente text;
  v_total numeric(12,2); v_recebido numeric; v_forma text;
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
  v_total := v_sub - round(coalesce(p_desconto,0),2);
  v_recebido := coalesce(round(p_recebido,2), v_total);
  if v_recebido < 0 or v_recebido > v_total then raise exception 'O valor recebido não pode passar do total da venda.'; end if;
  if p_recebido is null or v_recebido > 0 then
    if p_pagamento is null then raise exception 'Escolha o pagamento.'; end if;
    v_forma := p_pagamento;
  end if;
  v_cliente := case when p_cliente_id is null then left(coalesce(p_cliente,''),80) else privado.nome_cliente(p_cliente_id) end;
  insert into public.vendas (id, cliente, cliente_id, pagamento, subtotal, desconto, data, usuario_id, usuario_nome)
  values (p_id, v_cliente, p_cliente_id, v_forma, v_sub, round(coalesce(p_desconto,0),2),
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
  if v_recebido > 0 then
    insert into public.recebimentos (id, venda_id, valor, forma, data, usuario_id, usuario_nome)
    values (gen_random_uuid(), p_id, v_recebido, v_forma, coalesce(p_data, now()), auth.uid(),
      (select nome from public.perfis where id = auth.uid()));
  end if;
  return p_id;
end $$;

-- ---------- Receber depois ----------
-- p_id vem do navegador: repetir o envio não recebe de novo.
create function public.receber_venda(
  p_id uuid, p_venda uuid, p_valor numeric, p_forma text, p_data timestamptz
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v public.vendas; v_outra uuid; v_falta numeric; v_valor numeric := round(p_valor,2);
begin
  perform privado.exigir('dono','vendedor');
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
  select venda_id into v_outra from public.recebimentos where id = p_id;
  if found then
    if v_outra = p_venda then return p_id; end if;
    raise exception 'Este código já foi usado. Recarregue a página.';
  end if;
  -- A trava na venda põe em fila os recebimentos e o estorno dela.
  select * into v from public.vendas where id = p_venda for update;
  if not found then raise exception 'Venda não encontrada.'; end if;
  if v.estornada_em is not null then raise exception 'Venda cancelada não aceita recebimento.'; end if;
  if v_valor is null or v_valor <= 0 then raise exception 'Informe um valor maior que zero.'; end if;
  select v.total - coalesce(sum(valor), 0) into v_falta from public.recebimentos where venda_id = p_venda and not desfeito;
  if v_valor > v_falta then
    raise exception 'O valor passa do que falta receber (R$ %).', replace(greatest(v_falta, 0)::text, '.', ',');
  end if;
  if p_forma is null then raise exception 'Escolha o pagamento.'; end if;
  if p_data > now() + interval '1 minute' then raise exception 'A data não pode ficar no futuro.'; end if;
  insert into public.recebimentos (id, venda_id, valor, forma, data, usuario_id, usuario_nome)
  values (p_id, p_venda, v_valor, p_forma, coalesce(p_data, now()), auth.uid(),
    (select nome from public.perfis where id = auth.uid()));
  return p_id;
end $$;

-- Lançamento errado: o recebimento continua no banco, marcado como desfeito.
create function public.desfazer_recebimento(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  perform 1 from public.vendas where id = (select venda_id from public.recebimentos where id = p_id) for update;
  if not found then raise exception 'Recebimento não encontrado.'; end if;
  update public.recebimentos set desfeito = true, desfeito_em = now(),
    desfeito_por_nome = (select nome from public.perfis where id = auth.uid())
  where id = p_id and not desfeito;
  if not found then raise exception 'Este recebimento já foi desfeito.'; end if;
end $$;

-- ---------- Bolsa: a venda do fechamento tem as mesmas três opções ----------
drop function public.fechar_bolsa(uuid,uuid,jsonb,text,numeric);
create function public.fechar_bolsa(
  p_id uuid, p_bolsa uuid, p_itens jsonb, p_pagamento text, p_desconto numeric, p_recebido numeric default null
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
    perform public.registrar_venda(p_id, v_venda, p_pagamento, p_desconto, b.cliente, 'Bolsa de condicional', null,
      p_recebido => p_recebido);
    update public.vendas set bolsa_id = p_bolsa, cliente_id = b.cliente_id where id = p_id;
  end if;
  if not exists (select 1 from public.bolsa_itens where bolsa_id = p_bolsa and devolvida + vendida < qtd) then
    update public.bolsas set fechada_em = now(), fechada_por_id = auth.uid(),
      fechada_por_nome = (select nome from public.perfis where id = auth.uid()) where id = p_bolsa;
  end if;
end $$;

-- ---------- Histórico: filtro "a receber" ----------
drop function public.exportar_historico(date,date,text,text[],text,boolean,bigint);
drop function public.resumo_historico(date,date,text,text[],text,boolean);
drop function public.historico(date,date,text,text[],text,boolean);

-- p_a_receber: só as vendas pendentes e parciais. Roda com os direitos de quem chama,
-- então para o leitor, que não lê vendas, esse filtro não traz nada.
create function public.historico(
  p_de date default null, p_ate date default null, p_sentido text default null,
  p_tipos text[] default null, p_q text default null, p_sem_estornos boolean default false,
  p_a_receber boolean default false
) returns setof public.movimentos
language sql stable set search_path = '' as $$
  select m.* from public.movimentos m
  where (p_de is null or m.data >= (p_de::timestamp at time zone 'America/Sao_Paulo'))
    and (p_ate is null or m.data < ((p_ate + 1)::timestamp at time zone 'America/Sao_Paulo'))
    and (p_sentido is null or (p_sentido = 'entrada' and m.delta > 0) or (p_sentido = 'saida' and m.delta < 0))
    and (coalesce(cardinality(p_tipos), 0) = 0 or m.tipo = any (p_tipos))
    and (coalesce(trim(p_q), '') = ''
      or strpos(lower(m.produto_nome), lower(trim(p_q))) > 0 or strpos(lower(m.sku), lower(trim(p_q))) > 0)
    and (not coalesce(p_sem_estornos, false) or (not m.estornado and m.tipo <> 'estorno'))
    and (not coalesce(p_a_receber, false) or (m.tipo = 'saida' and exists (
      select 1 from public.vendas v where v.id = m.venda_id and v.estornada_em is null
        and v.total > (select coalesce(sum(r.valor), 0) from public.recebimentos r
          where r.venda_id = v.id and not r.desfeito))))
$$;

create function public.resumo_historico(
  p_de date default null, p_ate date default null, p_sentido text default null,
  p_tipos text[] default null, p_q text default null, p_sem_estornos boolean default false,
  p_a_receber boolean default false
) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'entraram', coalesce(sum(delta) filter (where delta > 0), 0),
    'sairam', coalesce(-sum(delta) filter (where delta < 0), 0),
    'linhas', count(*))
  from public.historico(p_de, p_ate, p_sentido, p_tipos, p_q, p_sem_estornos, p_a_receber)
$$;

-- Como antes, mais a situação e o que falta receber. "pagamento" lista as formas já recebidas.
-- Falta receber é dividido entre as peças da venda, como o desconto: somar a coluna não repete
-- o valor, e os centavos fecham com o total da venda.
create function public.exportar_historico(
  p_de date default null, p_ate date default null, p_sentido text default null,
  p_tipos text[] default null, p_q text default null, p_sem_estornos boolean default false,
  p_antes bigint default null, p_a_receber boolean default false
) returns table (
  id bigint, data timestamptz, tipo text, delta int, saldo int, sku text, peca text, modelo text, marca text,
  preco numeric, desconto numeric, valor numeric, pagamento text, cliente text, motivo text, pessoa text,
  estornado boolean, custo numeric, custo_total numeric, situacao text, falta numeric
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_dono boolean;
begin
  perform privado.exigir('dono','vendedor');
  v_dono := privado.papel() = 'dono';
  return query
  with m as (
    select h.*, coalesce(o.tipo, h.tipo) as base,
      case when coalesce(o.tipo, h.tipo) in ('saida','devolucao') then abs(h.delta) * h.preco - h.desconto end as bruto
    from public.historico(p_de, p_ate, p_sentido, p_tipos, p_q, p_sem_estornos, p_a_receber) h
    left join public.movimentos o on h.tipo = 'estorno' and o.id = h.estorno_de
    where p_antes is null or h.id < p_antes
    order by h.id desc
    limit 1000
  )
  select m.id, m.data, m.tipo, m.delta, m.saldo, m.sku, m.produto_nome, m.modelo, m.marca,
    case when m.bruto is not null then m.preco end,
    case when m.bruto is not null then m.desconto end,
    -- Venda soma; devolução e estorno de venda subtraem.
    m.bruto * case when (m.base = 'saida') = (m.tipo <> 'estorno') then 1 else -1 end,
    coalesce(p.formas, ''),
    coalesce(nullif(v.cliente, ''), b.cliente, e.cliente, ''),
    m.motivo, m.usuario_nome, m.estornado,
    case when v_dono and m.base in ('entrada','saida','devolucao') then c.custo end,
    case when v_dono and m.base in ('entrada','saida','devolucao') then m.delta * c.custo end,
    case when v.id is null then '' else privado.situacao(v.estornada_em, v.total, coalesce(p.recebido, 0)) end,
    case when v.id is not null and m.tipo = 'saida' then
      case when v.estornada_em is not null or v.total = 0 then 0
        else round(greatest(v.total - coalesce(p.recebido, 0), 0) * a.ate / v.total, 2)
           - round(greatest(v.total - coalesce(p.recebido, 0), 0) * (a.ate - m.bruto) / v.total, 2) end
    end
  from m
  left join public.movimento_custos c on c.movimento_id = m.id
  left join public.vendas v on v.id = m.venda_id
  left join public.bolsas b on b.id = m.bolsa_id
  left join public.encomendas e on e.id = m.encomenda_id
  left join lateral (select sum(r.valor) as recebido, string_agg(distinct r.forma, ',') as formas
    from public.recebimentos r where r.venda_id = v.id and not r.desfeito) p on true
  -- Quanto da venda vai até esta peça, na ordem em que as peças foram gravadas.
  left join lateral (select sum(abs(x.delta) * x.preco - x.desconto) as ate from public.movimentos x
    where x.venda_id = m.venda_id and x.tipo = 'saida' and x.id <= m.id) a on true
  order by m.id desc;
end $$;

-- ---------- Relatório: o que falta receber ----------
-- O total vendido não muda: venda pendente conta. À parte vem o que falta receber das vendas do
-- período, e o quadro de pagamento passa a somar o que foi recebido em cada forma. Com filtro de
-- marca, cada venda entra na proporção das peças daquela marca. O leitor não recebe nada disso.
create or replace function public.relatorio(p_de date, p_ate date, p_marca text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb; v_dono boolean; v_ve boolean;
begin
  perform privado.exigir('dono','vendedor','leitor');
  v_dono := privado.papel() = 'dono';
  v_ve := privado.papel() in ('dono','vendedor');
  with m as (
    select x.*, abs(x.delta) as q, case x.tipo when 'saida' then 1 else -1 end as s, c.custo
    from public.movimentos x
    join public.movimento_custos c on c.movimento_id = x.id
    where x.tipo in ('saida','devolucao') and not x.estornado
      and (x.data at time zone 'America/Sao_Paulo')::date between p_de and p_ate
      and (p_marca is null or x.marca = p_marca)
  ), v as (select *, s * (q * preco - desconto) as valor, s * q as pecas, s * q * custo as custo_total from m),
  -- Parte de cada venda que está no filtro.
  vd as (select d.id, sum(v.valor) / d.total as fracao, d.total from v join public.vendas d on d.id = v.venda_id
    where v.s = 1 and d.total > 0 group by d.id),
  rc as (select vd.id, r.forma, r.valor, vd.fracao from vd
    join public.recebimentos r on r.venda_id = vd.id and not r.desfeito),
  falta as (select coalesce(sum(greatest(vd.total - coalesce((select sum(rc.valor) from rc where rc.id = vd.id), 0), 0)
    * vd.fracao), 0) as total from vd),
  formas as (
    select forma as nome, round(sum(valor * fracao), 2) as valor from rc group by forma
    union all select 'areceber', round(total, 2) from falta where total > 0
  )
  select jsonb_build_object(
    'faturamento', coalesce(sum(valor),0),
    'pecas', coalesce(sum(pecas),0),
    'vendidas', coalesce(sum(q) filter (where s = 1),0),
    'devolvidas', coalesce(sum(q) filter (where s = -1),0),
    'descontos', coalesce(sum(desconto),0),
    'custo', case when v_dono then coalesce(sum(custo_total),0) end,
    'lucro', case when v_dono then coalesce(sum(valor - custo_total),0) end,
    'a_receber', case when v_ve then (select round(total, 2) from falta) end,
    'modelos', (select coalesce(jsonb_agg(t),'[]') from (select modelo as nome, sum(pecas) as pecas, sum(valor) as valor,
      case when v_dono then sum(valor - custo_total) end as lucro
      from v group by modelo having sum(pecas) > 0 order by 2 desc, 3 desc limit 10) t),
    'marcas', (select coalesce(jsonb_agg(t),'[]') from (select marca as nome, sum(pecas) as pecas, sum(valor) as valor,
      case when v_dono then sum(valor - custo_total) end as lucro from v group by marca order by 3 desc) t),
    'pagamentos', (select coalesce(jsonb_agg(t order by t.valor desc),'[]') from formas t where v_ve),
    'vendedores', (select coalesce(jsonb_agg(t),'[]') from (select usuario_nome as nome, sum(pecas) as pecas, sum(valor) as valor
      from v group by usuario_nome order by 3 desc) t),
    'por_produto', (select coalesce(jsonb_object_agg(produto_id, n),'{}') from (select produto_id, sum(pecas) as n from v group by produto_id) t)
  ) into v from v;
  return v;
end $$;

-- ---------- Backup ----------
-- A versão 5 impede que o app antigo restaure sem os recebimentos.
create or replace function public.baixar_backup() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  return jsonb_build_object('app','gestao-estoque','versao',5,'gerado',now(),
    'loja',(select to_jsonb(t) from public.loja t),
    'grades',(select coalesce(jsonb_agg(t),'[]') from public.grades t),
    'clientes',(select coalesce(jsonb_agg(t),'[]') from public.clientes t),
    'produtos',(select coalesce(jsonb_agg(t),'[]') from public.produtos t),
    'produto_custos',(select coalesce(jsonb_agg(t),'[]') from public.produto_custos t),
    'bolsas',(select coalesce(jsonb_agg(t),'[]') from public.bolsas t),
    'bolsa_itens',(select coalesce(jsonb_agg(t),'[]') from public.bolsa_itens t),
    'vendas',(select coalesce(jsonb_agg(t),'[]') from public.vendas t),
    'recebimentos',(select coalesce(jsonb_agg(t),'[]') from public.recebimentos t),
    'encomendas',(select coalesce(jsonb_agg(t),'[]') from public.encomendas t),
    'movimentos',(select coalesce(jsonb_agg(t order by t.id),'[]') from public.movimentos t),
    'movimento_custos',(select coalesce(jsonb_agg(t),'[]') from public.movimento_custos t));
end $$;

create or replace function public.restaurar_backup(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  lock table public.produtos, public.movimentos, public.encomendas, public.vendas,
    public.bolsas, public.bolsa_itens, public.grades, public.clientes, public.recebimentos in exclusive mode;
  if p->>'app' is distinct from 'gestao-estoque' or coalesce(p->>'versao','') not in ('1','2','3','4','5') then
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
  -- Backup de antes dos recebimentos: as vendas contam como pagas, como na migração.
  if jsonb_typeof(p->'recebimentos') = 'array' then
    insert into public.recebimentos select * from jsonb_populate_recordset(null::public.recebimentos, p->'recebimentos');
  else
    perform privado.quitar_vendas();
  end if;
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
do $$
declare f text;
begin
  foreach f in array array[
    'situacao_vendas(uuid[])',
    'registrar_venda(uuid,jsonb,text,numeric,text,text,timestamptz,uuid,numeric)',
    'receber_venda(uuid,uuid,numeric,text,timestamptz)',
    'desfazer_recebimento(uuid)',
    'fechar_bolsa(uuid,uuid,jsonb,text,numeric,numeric)',
    'historico(date,date,text,text[],text,boolean,boolean)',
    'resumo_historico(date,date,text,text[],text,boolean,boolean)',
    'exportar_historico(date,date,text,text[],text,boolean,bigint,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------- Atualização ao vivo ----------
alter publication supabase_realtime add table public.recebimentos;
