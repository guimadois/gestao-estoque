-- Papel admin: quem mantém o sistema. Tem todo o acesso do dono, não aparece
-- na equipe e não pode ser mudado nem bloqueado pelo app.

alter table public.perfis drop constraint perfis_papel_check;
alter table public.perfis add constraint perfis_papel_check check (papel in ('admin','dono','vendedor','leitor'));
alter table public.perfis add constraint perfis_admin_ativo check (papel <> 'admin' or ativo);

-- Para as regras de acesso, o admin vale como dono.
create or replace function privado.papel() returns text
language sql stable security definer set search_path = '' as $$
  select case papel when 'admin' then 'dono' else papel end
  from public.perfis where id = (select auth.uid()) and ativo
$$;

alter policy ler on public.perfis
  using (id = (select auth.uid()) or ((select privado.papel()) = 'dono' and papel <> 'admin'));

create or replace function public.salvar_perfil(p_id uuid, p_nome text, p_papel text, p_ativo boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  if p_papel = 'admin' then raise exception 'Este papel não pode ser dado pelo app.'; end if;
  -- Duas pessoas donas não podem se remover ao mesmo tempo.
  perform pg_advisory_xact_lock(727274);
  update public.perfis set nome = trim(p_nome), papel = p_papel, ativo = p_ativo where id = p_id and papel <> 'admin';
  -- A mesma resposta para quem não existe e para o admin, que fica escondido.
  if not found then raise exception 'Pessoa não encontrada.'; end if;
  -- O admin pode gerenciar a equipe mesmo enquanto a loja ainda não tem dono.
  if not exists (select 1 from public.perfis where papel = 'dono' and ativo)
    and not exists (select 1 from public.perfis where id = (select auth.uid()) and papel = 'admin') then
    raise exception 'A loja precisa de ao menos uma pessoa dona ativa.';
  end if;
end $$;

-- Usada só no painel do Supabase.
create function privado.tornar_admin(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.perfis set papel = 'admin', ativo = true
    where id = (select id from auth.users where lower(email) = lower(p_email));
  if not found then raise exception 'E-mail não encontrado. Crie a conta no app primeiro.'; end if;
end $$;
revoke all on function privado.tornar_admin(text) from public;
