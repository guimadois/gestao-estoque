-- Quem recebe uma conta com senha provisória precisa trocá-la antes de usar o app.

alter table public.perfis add column trocar_senha boolean not null default false;

-- Conta criada pelo app informa o nome e escolhe a própria senha. Conta criada
-- pelo painel do Supabase não informa o nome e começa com senha provisória.
create or replace function privado.novo_usuario() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.perfis (id, nome, trocar_senha) values (
    new.id,
    coalesce(nullif(left(trim(new.raw_user_meta_data->>'nome'), 80), ''), split_part(coalesce(new.email, 'Usuário'), '@', 1)),
    coalesce(trim(new.raw_user_meta_data->>'nome'), '') = ''
  );
  return new;
end $$;

-- Só a troca de verdade, feita pelo serviço de login, libera o acesso.
create function privado.senha_trocada() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.perfis set trocar_senha = false where id = new.id and trocar_senha;
  return new;
end $$;
revoke all on function privado.senha_trocada() from public;
create trigger senha_trocada after update of encrypted_password on auth.users
  for each row when (old.encrypted_password is distinct from new.encrypted_password)
  execute function privado.senha_trocada();

-- Enquanto a senha for provisória, o banco não dá acesso.
create or replace function privado.papel() returns text
language sql stable security definer set search_path = '' as $$
  select case papel when 'admin' then 'dono' else papel end
  from public.perfis where id = (select auth.uid()) and ativo and not trocar_senha
$$;
