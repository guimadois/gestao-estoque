-- Banners rotativos da vitrine (issue #56): a loja cadastra em Ajustes, a vitrine mostra os ativos.

create table public.banners (
  id uuid primary key,
  foto text not null check (length(foto) between 1 and 200),
  titulo text not null check (length(trim(titulo)) between 1 and 60),
  subtitulo text not null default '' check (length(subtitulo) <= 140),
  botao text not null default '' check (length(botao) <= 30),
  -- Para onde o botão leva: uma categoria, uma coleção ou a grade com todas as peças.
  destino_tipo text not null default 'todas' check (destino_tipo in ('categoria','colecao','todas')),
  destino_valor text not null default '' check (length(destino_valor) <= 80),
  ordem int not null default 0,
  ativo boolean not null default true,
  check ((destino_tipo = 'todas') = (destino_valor = ''))
);

-- Só o dono lê a tabela; o público recebe os ativos pela função vitrine().
alter table public.banners enable row level security;
revoke all on public.banners from anon, authenticated;
grant select on public.banners to authenticated;
create policy ler on public.banners for select to authenticated using ((select privado.papel()) = 'dono');

-- p_id vem do navegador: banner novo ou edição usam a mesma função. Banner novo vai para o fim da fila.
create function public.salvar_banner(p_id uuid, p_dados jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_tipo text := coalesce(nullif(p_dados->>'destino_tipo',''), 'todas'); v_valor text := trim(coalesce(p_dados->>'destino_valor',''));
begin
  perform privado.exigir('dono');
  if p_id is null then raise exception 'Banner inválido.'; end if;
  if length(trim(coalesce(p_dados->>'titulo',''))) not between 1 and 60 then raise exception 'Dê um título de até 60 letras para o banner.'; end if;
  if length(coalesce(p_dados->>'subtitulo','')) > 140 then raise exception 'O subtítulo pode ter até 140 letras.'; end if;
  if length(coalesce(p_dados->>'botao','')) > 30 then raise exception 'O texto do botão pode ter até 30 letras.'; end if;
  if coalesce(p_dados->>'foto','') = '' then raise exception 'Escolha a foto do banner.'; end if;
  if v_tipo not in ('categoria','colecao','todas') then raise exception 'Destino inválido.'; end if;
  if v_tipo = 'todas' then v_valor := ''; elsif v_valor = '' then raise exception 'Escolha a categoria ou a coleção do botão.'; end if;
  insert into public.banners (id, foto, titulo, subtitulo, botao, destino_tipo, destino_valor, ordem, ativo)
  values (p_id, p_dados->>'foto', trim(p_dados->>'titulo'), trim(coalesce(p_dados->>'subtitulo','')), trim(coalesce(p_dados->>'botao','')),
    v_tipo, v_valor, coalesce((select max(ordem) + 1 from public.banners), 0), coalesce((p_dados->>'ativo')::boolean, true))
  on conflict (id) do update set foto = excluded.foto, titulo = excluded.titulo, subtitulo = excluded.subtitulo, botao = excluded.botao,
    destino_tipo = excluded.destino_tipo, destino_valor = excluded.destino_valor, ativo = excluded.ativo;
end $$;

-- A ordem é a da lista recebida. Precisa trazer todos os banners, cada um uma vez.
create function public.ordenar_banners(p_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  if (select count(distinct i) from unnest(p_ids) i) <> coalesce(cardinality(p_ids), 0)
    or coalesce(cardinality(p_ids), 0) <> (select count(*) from public.banners)
    or exists (select 1 from unnest(p_ids) i where not exists (select 1 from public.banners b where b.id = i)) then
    raise exception 'A lista de banners mudou. Recarregue a página.';
  end if;
  update public.banners b set ordem = u.n from unnest(p_ids) with ordinality as u(i, n) where b.id = u.i;
end $$;

create function public.excluir_banner(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  delete from public.banners where id = p_id;
end $$;

revoke all on function public.salvar_banner(uuid, jsonb), public.ordenar_banners(uuid[]), public.excluir_banner(uuid) from public, anon;
grant execute on function public.salvar_banner(uuid, jsonb), public.ordenar_banners(uuid[]), public.excluir_banner(uuid) to authenticated;

-- ---------- Leitura pública: a vitrine passa a trazer os banners ativos ----------
create or replace function public.vitrine() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'loja', (select jsonb_build_object('nome', nome, 'cor', cor, 'logo', logo, 'whatsapp', whatsapp) from public.loja where id = 1),
    'banners', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'foto', foto, 'titulo', titulo, 'subtitulo', subtitulo,
      'botao', botao, 'destino_tipo', destino_tipo, 'destino_valor', destino_valor) order by ordem, id) from public.banners where ativo), '[]'::jsonb),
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
