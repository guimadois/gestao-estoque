-- Avise-me (issue #57): a cliente da vitrine pede aviso quando um tamanho esgotado voltar.
-- O app não avisa ninguém: a equipe vê a lista e decide como avisar.

-- A peça é identificada como na vitrine (nome, marca, cor + tamanho), sem ligação com o id do produto:
-- o pedido continua valendo se a peça for recadastrada.
create table public.avisos (
  id uuid primary key default gen_random_uuid(),
  nome_peca text not null, marca text not null default '', cor text not null default '', tamanho text not null default '',
  cliente_nome text not null check (length(cliente_nome) between 2 and 80),
  telefone text not null check (telefone ~ '^55[0-9]{10,11}$'),
  consentimento_em timestamptz not null default now(),
  criado_em timestamptz not null default now(),
  avisado_em timestamptz
);
-- Um pedido aberto por telefone e peça. Depois de avisada, a cliente pode pedir de novo.
create unique index avisos_um_aberto on public.avisos (telefone, nome_peca, marca, cor, tamanho) where avisado_em is null;
create index avisos_peca on public.avisos (nome_peca, marca, cor, tamanho);

-- Tem nome e telefone: só dono e vendedor leem. O público só grava, pela função abaixo.
alter table public.avisos enable row level security;
revoke all on public.avisos from anon, authenticated;
grant select on public.avisos to authenticated;
create policy ler on public.avisos for select to authenticated using ((select privado.papel()) in ('dono','vendedor'));
alter publication supabase_realtime add table public.avisos;

-- Pública. Valida tudo no banco: o navegador é só uma conveniência.
create function public.pedir_aviso(p_nome_peca text, p_marca text, p_cor text, p_tamanho text,
  p_cliente_nome text, p_telefone text, p_consentimento boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_tel text := regexp_replace(coalesce(p_telefone,''), '\D', '', 'g'); v_nome text := trim(coalesce(p_cliente_nome,''));
begin
  if length(v_nome) not between 2 and 80 then raise exception 'Informe seu nome.'; end if;
  if length(v_tel) in (10, 11) then v_tel := '55' || v_tel; end if;
  if v_tel !~ '^55[0-9]{10,11}$' then raise exception 'Informe um WhatsApp válido, com DDD.'; end if;
  if p_consentimento is not true then raise exception 'Para pedir o aviso, aceite o uso do seu contato.'; end if;
  -- Só vale para tamanho esgotado de peça que aparece na vitrine (marcada e com foto em alguma variação da cor).
  if not exists (select 1 from public.produtos where na_vitrine and not arquivado
      and nome = p_nome_peca and marca = coalesce(p_marca,'') and cor = coalesce(p_cor,'') and tamanho = coalesce(p_tamanho,''))
    or not exists (select 1 from public.produtos where na_vitrine and not arquivado and foto is not null
      and nome = p_nome_peca and marca = coalesce(p_marca,'') and cor = coalesce(p_cor,'')) then
    raise exception 'Peça não encontrada na vitrine.';
  end if;
  if exists (select 1 from public.produtos where na_vitrine and not arquivado
      and nome = p_nome_peca and marca = coalesce(p_marca,'') and cor = coalesce(p_cor,'') and tamanho = coalesce(p_tamanho,'') and qtd > 0) then
    raise exception 'Este tamanho já voltou ao estoque. Atualize a página.';
  end if;
  if exists (select 1 from public.avisos where telefone = v_tel and nome_peca = p_nome_peca and marca = coalesce(p_marca,'')
      and cor = coalesce(p_cor,'') and tamanho = coalesce(p_tamanho,'') and avisado_em is null) then
    raise exception 'Você já pediu o aviso desta peça. Avisaremos pelo WhatsApp.';
  end if;
  -- Contra spam de um mesmo telefone em várias peças.
  if (select count(*) from public.avisos where telefone = v_tel and avisado_em is null) >= 10 then
    raise exception 'Você já tem muitos pedidos de aviso abertos. Aguarde o contato da loja.';
  end if;
  insert into public.avisos (nome_peca, marca, cor, tamanho, cliente_nome, telefone)
  values (p_nome_peca, coalesce(p_marca,''), coalesce(p_cor,''), coalesce(p_tamanho,''), v_nome, v_tel);
end $$;
revoke all on function public.pedir_aviso(text, text, text, text, text, text, boolean) from public;
grant execute on function public.pedir_aviso(text, text, text, text, text, text, boolean) to anon, authenticated;

create function public.marcar_aviso(p_id uuid, p_avisado boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono', 'vendedor');
  update public.avisos set avisado_em = case when p_avisado then now() end where id = p_id;
  if not found then raise exception 'Pedido não encontrado.'; end if;
end $$;
revoke all on function public.marcar_aviso(uuid, boolean) from public, anon;
grant execute on function public.marcar_aviso(uuid, boolean) to authenticated;

create function public.excluir_aviso(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono', 'vendedor');
  delete from public.avisos where id = p_id;
end $$;
revoke all on function public.excluir_aviso(uuid) from public, anon;
grant execute on function public.excluir_aviso(uuid) to authenticated;
