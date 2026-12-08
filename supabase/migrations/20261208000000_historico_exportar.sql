-- Histórico em Entradas, Saídas e Consolidado, com resumo e planilha (issue #19).
-- O sentido vem do sinal de delta: positivo entra no estoque, negativo sai.
-- Ajustes e estornos caem em Entradas ou Saídas pelo sinal.

-- ---------- Filtro ----------
-- O mesmo filtro serve a lista da tela, o resumo e a planilha.
-- Roda com os direitos de quem chama: a regra de leitura de movimentos continua valendo.
create function public.historico(
  p_de date default null, p_ate date default null, p_sentido text default null,
  p_tipos text[] default null, p_q text default null, p_sem_estornos boolean default false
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
$$;

-- Peças que entraram e saíram com o filtro atual, sem limite de linhas.
create function public.resumo_historico(
  p_de date default null, p_ate date default null, p_sentido text default null,
  p_tipos text[] default null, p_q text default null, p_sem_estornos boolean default false
) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'entraram', coalesce(sum(delta) filter (where delta > 0), 0),
    'sairam', coalesce(-sum(delta) filter (where delta < 0), 0),
    'linhas', count(*))
  from public.historico(p_de, p_ate, p_sentido, p_tipos, p_q, p_sem_estornos)
$$;

-- ---------- Planilha ----------
-- Entrega 1.000 linhas por vez, da mais nova para a mais antiga: p_antes é o último id recebido.
-- Custo só para o dono (e o admin, que vale como dono). Leitor não exporta.
-- Valor: o que a venda trouxe (+) ou a devolução levou (−); o estorno inverte o movimento original.
-- Condicional, retorno e ajuste só movem peças: ficam sem valor e sem custo.
create function public.exportar_historico(
  p_de date default null, p_ate date default null, p_sentido text default null,
  p_tipos text[] default null, p_q text default null, p_sem_estornos boolean default false,
  p_antes bigint default null
) returns table (
  id bigint, data timestamptz, tipo text, delta int, saldo int, sku text, peca text, modelo text, marca text,
  preco numeric, desconto numeric, valor numeric, pagamento text, cliente text, motivo text, pessoa text,
  estornado boolean, custo numeric, custo_total numeric
)
language plpgsql stable security definer set search_path = '' as $$
declare v_dono boolean;
begin
  perform privado.exigir('dono','vendedor');
  v_dono := privado.papel() = 'dono';
  return query
  with m as (
    select h.*, coalesce(o.tipo, h.tipo) as base,
      case when coalesce(o.tipo, h.tipo) in ('saida','devolucao') then abs(h.delta) * h.preco - h.desconto end as bruto
    from public.historico(p_de, p_ate, p_sentido, p_tipos, p_q, p_sem_estornos) h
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
    coalesce(v.pagamento, ''),
    coalesce(nullif(v.cliente, ''), b.cliente, e.cliente, ''),
    m.motivo, m.usuario_nome, m.estornado,
    case when v_dono and m.base in ('entrada','saida','devolucao') then c.custo end,
    case when v_dono and m.base in ('entrada','saida','devolucao') then m.delta * c.custo end
  from m
  left join public.movimento_custos c on c.movimento_id = m.id
  left join public.vendas v on v.id = m.venda_id
  left join public.bolsas b on b.id = m.bolsa_id
  left join public.encomendas e on e.id = m.encomenda_id
  order by m.id desc;
end $$;

revoke all on function public.historico(date,date,text,text[],text,boolean) from public, anon;
revoke all on function public.resumo_historico(date,date,text,text[],text,boolean) from public, anon;
revoke all on function public.exportar_historico(date,date,text,text[],text,boolean,bigint) from public, anon;
grant execute on function public.historico(date,date,text,text[],text,boolean) to authenticated;
grant execute on function public.resumo_historico(date,date,text,text[],text,boolean) to authenticated;
grant execute on function public.exportar_historico(date,date,text,text[],text,boolean,bigint) to authenticated;
