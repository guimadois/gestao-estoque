-- Vitrine pública (issue #55): peças marcadas "na vitrine" aparecem em /vitrine para qualquer pessoa,
-- sem login, e a cliente envia o pedido pelo WhatsApp da loja. O banco entrega só campos seguros.

alter table public.loja add column whatsapp text check (whatsapp is null or whatsapp ~ '^[0-9]{10,15}$');
alter table public.produtos add column na_vitrine boolean not null default false;

-- ---------- Loja: agora com o WhatsApp (só dígitos, com DDI) ----------
drop function public.salvar_loja(text, text, text);
create function public.salvar_loja(p_nome text, p_cor text, p_logo text, p_whatsapp text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  update public.loja set nome = trim(p_nome), cor = p_cor, logo = nullif(p_logo,''),
    whatsapp = nullif(regexp_replace(coalesce(p_whatsapp,''), '\D', '', 'g'), '') where id = 1;
end $$;
revoke all on function public.salvar_loja(text, text, text, text) from public, anon;
grant execute on function public.salvar_loja(text, text, text, text) to authenticated;

-- ---------- Cadastro e edição levam o campo novo ----------
-- Na edição, o campo vale para todos os tamanhos da mesma cor: a vitrine tem um card por cor.
create or replace function public.cadastrar_produtos(p_dados jsonb, p_variacoes jsonb) returns int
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
    insert into public.produtos (nome, marca, categoria, colecao, cor, tamanho, sku, minimo, preco, local, foto, na_vitrine)
    values (trim(p_dados->>'nome'), trim(coalesce(p_dados->>'marca','')), trim(coalesce(p_dados->>'categoria','')),
      trim(coalesce(p_dados->>'colecao','')), trim(coalesce(r.cor,'')), coalesce(r.tamanho,''), upper(trim(r.sku)),
      coalesce((p_dados->>'minimo')::int,0), coalesce((p_dados->>'preco')::numeric,0),
      trim(coalesce(p_dados->>'local','')), nullif(p_dados->>'foto',''), coalesce((p_dados->>'na_vitrine')::boolean,false))
    returning id into v_id;
    insert into public.produto_custos values (v_id, v_custo, trim(coalesce(p_dados->>'fornecedor','')));
    if coalesce(r.qtd,0) > 0 then
      perform privado.mover(gen_random_uuid(), v_id, 'entrada', r.qtd::int, 0, 0, v_custo, 'Estoque inicial', now());
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create or replace function public.editar_produto(p_id uuid, p_dados jsonb, p_foto_na_cor boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.produtos;
begin
  perform privado.exigir('dono');
  update public.produtos set nome = trim(p_dados->>'nome'), marca = trim(coalesce(p_dados->>'marca','')),
    categoria = trim(coalesce(p_dados->>'categoria','')), colecao = trim(coalesce(p_dados->>'colecao','')),
    cor = trim(coalesce(p_dados->>'cor','')), tamanho = coalesce(p_dados->>'tamanho',''),
    sku = upper(trim(p_dados->>'sku')), minimo = coalesce((p_dados->>'minimo')::int,0),
    preco = coalesce((p_dados->>'preco')::numeric,0), local = trim(coalesce(p_dados->>'local','')),
    foto = nullif(p_dados->>'foto',''), na_vitrine = coalesce((p_dados->>'na_vitrine')::boolean, na_vitrine)
  where id = p_id and not arquivado returning * into p;
  if not found then raise exception 'Peça não encontrada.'; end if;
  update public.produto_custos set custo = coalesce((p_dados->>'custo')::numeric,0),
    fornecedor = trim(coalesce(p_dados->>'fornecedor','')) where produto_id = p_id;
  if p_foto_na_cor then
    update public.produtos set foto = p.foto
      where nome = p.nome and marca = p.marca and cor = p.cor and not arquivado;
  end if;
  update public.produtos set na_vitrine = p.na_vitrine
    where nome = p.nome and marca = p.marca and cor = p.cor and not arquivado;
end $$;

-- ---------- Backup: backup antigo não tem as colunas novas ----------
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
    -- Backup antigo não tem estas colunas.
    (select jsonb_agg('{"em_condicional":0,"na_vitrine":false}'::jsonb || e) from jsonb_array_elements(p->'produtos') e));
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
  update public.loja set nome = coalesce(p->'loja'->>'nome', nome), cor = coalesce(p->'loja'->>'cor', cor),
    whatsapp = coalesce(p->'loja'->>'whatsapp', whatsapp) where id = 1;
end $$;

-- ---------- Leitura pública ----------
-- Um item por cor (nome, marca, cor), só de peças marcadas e com foto. Nunca sai custo, local, SKU
-- nem quantidade: cada tamanho vem só como disponivel, ultimas (0 < qtd <= minimo) ou esgotado.
create function public.vitrine() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'loja', (select jsonb_build_object('nome', nome, 'cor', cor, 'logo', logo, 'whatsapp', whatsapp) from public.loja where id = 1),
    'pecas', coalesce((select jsonb_agg(g.x order by g.x->>'nome', g.x->>'cor') from (
      select jsonb_build_object(
        'nome', nome, 'marca', marca, 'cor', cor, 'categoria', min(categoria), 'colecao', min(colecao), 'foto', min(foto),
        'tamanhos', jsonb_agg(jsonb_build_object('tamanho', tamanho, 'preco', preco,
          'situacao', case when qtd <= 0 then 'esgotado' when qtd <= minimo then 'ultimas' else 'disponivel' end) order by tamanho)
      ) as x
      from public.produtos
      where na_vitrine and not arquivado
      group by nome, marca, cor
      having bool_or(foto is not null)
    ) g), '[]'::jsonb));
$$;
revoke all on function public.vitrine() from public;
grant execute on function public.vitrine() to anon, authenticated;
