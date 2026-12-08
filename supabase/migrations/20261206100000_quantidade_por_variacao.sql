-- Cadastro com quantidade por variação: cada cor e tamanho chega com a sua
-- quantidade inicial, no lugar de um número só para todas.

drop function public.cadastrar_produtos(jsonb, jsonb, int);

-- p_variacoes: [{cor, tamanho, sku, qtd}]
create function public.cadastrar_produtos(p_dados jsonb, p_variacoes jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare r record; v_id uuid; v_n int := 0; v_custo numeric;
begin
  perform privado.exigir('dono');
  if jsonb_typeof(p_variacoes) is distinct from 'array' or jsonb_array_length(p_variacoes) not between 1 and 80 then
    raise exception 'Cadastre de 1 a 80 variações por vez.';
  end if;
  -- numeric, e não int: uma quantidade como 1,5 vira mensagem clara em vez de erro de tipo.
  if exists (select 1 from jsonb_to_recordset(p_variacoes) as x(qtd numeric)
    where coalesce(x.qtd,0) < 0 or coalesce(x.qtd,0) <> trunc(coalesce(x.qtd,0))) then
    raise exception 'As quantidades precisam ser números inteiros, sem negativo.';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_variacoes) as x(cor text, tamanho text)
    group by lower(trim(coalesce(x.cor,''))), coalesce(x.tamanho,'') having count(*) > 1) then
    raise exception 'Há cor repetida no cadastro.';
  end if;
  v_custo := round(coalesce((p_dados->>'custo')::numeric,0),2);
  for r in select * from jsonb_to_recordset(p_variacoes) as x(cor text, tamanho text, sku text, qtd numeric) loop
    insert into public.produtos (nome, marca, categoria, colecao, cor, tamanho, sku, minimo, preco, local, foto)
    values (trim(p_dados->>'nome'), trim(coalesce(p_dados->>'marca','')), trim(coalesce(p_dados->>'categoria','')),
      trim(coalesce(p_dados->>'colecao','')), trim(coalesce(r.cor,'')), coalesce(r.tamanho,''), upper(trim(r.sku)),
      coalesce((p_dados->>'minimo')::int,0), coalesce((p_dados->>'preco')::numeric,0),
      trim(coalesce(p_dados->>'local','')), nullif(p_dados->>'foto',''))
    returning id into v_id;
    insert into public.produto_custos values (v_id, v_custo, trim(coalesce(p_dados->>'fornecedor','')));
    if coalesce(r.qtd,0) > 0 then
      perform privado.mover(gen_random_uuid(), v_id, 'entrada', r.qtd::int, 0, 0, v_custo, 'Estoque inicial', now());
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke all on function public.cadastrar_produtos(jsonb, jsonb) from public, anon;
grant execute on function public.cadastrar_produtos(jsonb, jsonb) to authenticated;
