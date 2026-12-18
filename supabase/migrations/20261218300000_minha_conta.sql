-- Minha conta (issue #58): a cliente entra na vitrine por código no e-mail (Supabase Auth, sem senha) e
-- liga a conta ao cadastro de clientes. A cliente usa o mesmo Auth da equipe, mas NÃO tem linha em
-- `perfis`: sem perfil, `privado.papel()` é nulo e nenhuma regra de leitura do app a libera.
-- Ela só lê os próprios dados por funções que filtram por auth.uid().

-- ---------- Conta de cliente não ganha perfil ----------
-- O navegador marca a conta da cliente ao pedir o código. Marcar só tira o perfil: nunca dá acesso.
create or replace function privado.novo_usuario() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.raw_user_meta_data->>'conta' = 'cliente' then return new; end if;
  insert into public.perfis (id, nome, trocar_senha) values (
    new.id,
    coalesce(nullif(left(trim(new.raw_user_meta_data->>'nome'), 80), ''), split_part(coalesce(new.email, 'Usuário'), '@', 1)),
    coalesce(trim(new.raw_user_meta_data->>'nome'), '') = ''
  );
  return new;
end $$;

-- ---------- Tabela ----------
-- Guarda o que a cliente informou. Com cliente_id, os dados valem no cadastro de clientes (`clientes`).
-- Sem cliente_id a conta está "pendente de vínculo": telefone ou CPF já existiam, e a equipe decide.
create table public.contas_cliente (
  id uuid primary key references auth.users on delete cascade,
  cliente_id uuid references public.clientes,
  nome text not null check (length(nome) between 1 and 80 and nome = trim(nome)),
  telefone text not null check (length(telefone) between 1 and 30),
  cpf text check (cpf ~ '^[0-9]{11}$'),
  email text not null,
  criada_em timestamptz not null default now()
);
create index contas_cliente_cliente on public.contas_cliente (cliente_id);
create index contas_cliente_pendentes on public.contas_cliente (criada_em) where cliente_id is null;

-- Só dono e vendedor leem (já veem os mesmos dados em `clientes`). A cliente lê só por minha_conta().
alter table public.contas_cliente enable row level security;
revoke all on public.contas_cliente from anon, authenticated;
grant select on public.contas_cliente to authenticated;
create policy ler on public.contas_cliente for select to authenticated using ((select privado.papel()) in ('dono','vendedor'));
alter publication supabase_realtime add table public.contas_cliente;

-- O avise-me pedido por cliente logada fica ligado à conta e, quando houver, ao cadastro.
alter table public.avisos add column conta_id uuid references public.contas_cliente on delete set null;
alter table public.avisos add column cliente_id uuid references public.clientes;
create index avisos_cliente on public.avisos (cliente_id);

-- ---------- Conferências ----------
-- Só a conta de cliente passa: sem login ou com perfil da equipe, não.
create function privado.exigir_cliente() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.' using errcode = '42501'; end if;
  if exists (select 1 from public.perfis where id = auth.uid()) then
    raise exception 'Esta conta é da equipe da loja. Entre com um e-mail de cliente.' using errcode = '42501';
  end if;
  return auth.uid();
end $$;
revoke all on function privado.exigir_cliente() from public;

-- Telefone e CPF informados pela cliente, já conferidos: o telefone sai como "(11) 91234-5678".
create function privado.contato_cliente(p_nome text, p_telefone text, p_cpf text,
  out nome text, out telefone text, out cpf text)
language plpgsql immutable set search_path = '' as $$
declare v_d text := regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g'); v_cpf text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
begin
  nome := privado.limpar_nome(p_nome);
  if nome = '' then raise exception 'Informe seu nome.'; end if;
  if length(trim(coalesce(p_nome, ''))) > 80 then raise exception 'O nome pode ter até 80 letras.'; end if;
  if length(v_d) in (12, 13) and v_d like '55%' then v_d := substr(v_d, 3); end if;
  if length(v_d) not in (10, 11) then raise exception 'Informe um telefone válido, com DDD.'; end if;
  telefone := case when length(v_d) = 11 then format('(%s) %s-%s', left(v_d, 2), substr(v_d, 3, 5), substr(v_d, 8))
    else format('(%s) %s-%s', left(v_d, 2), substr(v_d, 3, 4), substr(v_d, 7)) end;
  if v_cpf = '' then cpf := null;
  elsif privado.cpf_valido(v_cpf) then cpf := v_cpf;
  else raise exception 'CPF inválido. Confira os números.'; end if;
end $$;
revoke all on function privado.contato_cliente(text, text, text) from public;

-- Telefone ou CPF já são de outro cliente? Com a mesma trava de conferir_contato.
create function privado.contato_em_uso(p_cliente uuid, p_fone text, p_cpf text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(727275);
  return exists (select 1 from public.clientes where not excluido and id is distinct from p_cliente
    and ((telefone is not null and privado.chave_fone(telefone) = privado.chave_fone(p_fone)) or (p_cpf is not null and cpf = p_cpf)));
end $$;
revoke all on function privado.contato_em_uso(uuid, text, text) from public;

-- Liga a conta ao cadastro: cria o cliente se telefone e CPF são novos; senão a conta continua pendente.
create function privado.ligar_conta(p_conta uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.contas_cliente; v_id uuid := gen_random_uuid();
begin
  select * into c from public.contas_cliente where id = p_conta for update;
  if not found or c.cliente_id is not null or privado.contato_em_uso(null, c.telefone, c.cpf) then return; end if;
  insert into public.clientes (id, nome, telefone, cpf, email)
  values (v_id, c.nome, c.telefone, c.cpf, case when c.email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(c.email) <= 120 then c.email end);
  update public.contas_cliente set cliente_id = v_id where id = c.id;
  update public.avisos set cliente_id = v_id where conta_id = c.id;
end $$;
revoke all on function privado.ligar_conta(uuid) from public;

-- ---------- Funções da cliente ----------
-- Primeiro acesso: nome, telefone e CPF (opcional). Repetir não muda nada.
create function public.criar_minha_conta(p_nome text, p_telefone text, p_cpf text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := privado.exigir_cliente(); v_email text; d record;
begin
  if exists (select 1 from public.contas_cliente where id = v_uid) then return; end if;
  select email into v_email from auth.users where id = v_uid;
  select * into d from privado.contato_cliente(p_nome, p_telefone, p_cpf);
  insert into public.contas_cliente (id, nome, telefone, cpf, email) values (v_uid, d.nome, d.telefone, d.cpf, coalesce(v_email, ''));
  perform privado.ligar_conta(v_uid);
end $$;
revoke all on function public.criar_minha_conta(text, text, text) from public, anon;
grant execute on function public.criar_minha_conta(text, text, text) to authenticated;

-- Mudanças valem para o cadastro de clientes, com as mesmas regras de telefone e CPF únicos.
-- A mensagem de conflito não diz de quem é o telefone ou o CPF.
create function public.salvar_minha_conta(p_nome text, p_telefone text, p_cpf text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := privado.exigir_cliente(); c public.contas_cliente; d record; v_ativo uuid;
begin
  select * into c from public.contas_cliente where id = v_uid for update;
  if not found then raise exception 'Termine seu cadastro primeiro.'; end if;
  select * into d from privado.contato_cliente(p_nome, p_telefone, p_cpf);
  select id into v_ativo from public.clientes where id = c.cliente_id and not excluido;
  if privado.contato_em_uso(v_ativo, d.telefone, d.cpf) then
    raise exception 'Não foi possível usar esse telefone ou CPF. Fale com a loja.';
  end if;
  update public.contas_cliente set nome = d.nome, telefone = d.telefone, cpf = d.cpf where id = v_uid;
  if v_ativo is not null then
    update public.clientes set nome = d.nome, telefone = d.telefone, cpf = d.cpf where id = v_ativo;
  else
    perform privado.ligar_conta(v_uid);
  end if;
end $$;
revoke all on function public.salvar_minha_conta(text, text, text) from public, anon;
grant execute on function public.salvar_minha_conta(text, text, text) to authenticated;

-- Tudo o que a cliente vê, só dela. Sem custo, SKU, estoque nem dados de outras pessoas.
-- Devolve null se ela ainda não fez o primeiro cadastro.
create function public.minha_conta() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := privado.exigir_cliente(); c public.contas_cliente; cl public.clientes;
begin
  select * into c from public.contas_cliente where id = v_uid;
  if not found then return null; end if;
  select * into cl from public.clientes where id = c.cliente_id and not excluido;
  if not found then
    return jsonb_build_object('pendente', true, 'nome', c.nome, 'telefone', c.telefone, 'cpf', c.cpf, 'email', c.email,
      'compras', '[]'::jsonb, 'encomendas', '[]'::jsonb, 'bolsas', '[]'::jsonb);
  end if;
  return jsonb_build_object('pendente', false, 'nome', cl.nome, 'telefone', cl.telefone, 'cpf', cl.cpf, 'email', c.email,
    'compras', coalesce((
      select jsonb_agg(jsonb_build_object('data', v.data, 'valor', v.subtotal - v.desconto, 'pecas', (
        select coalesce(jsonb_agg(jsonb_build_object('nome', x.nome, 'qtd', x.qtd) order by x.nome), '[]'::jsonb)
        from (select m.produto_nome as nome, -sum(m.delta)::int as qtd from public.movimentos m
          where m.venda_id = v.id and m.tipo = 'saida' group by m.produto_nome) x where x.qtd > 0)) order by v.data desc)
      from (select * from public.vendas where cliente_id = cl.id and estornada_em is null order by data desc limit 50) v), '[]'::jsonb),
    'encomendas', coalesce((
      select jsonb_agg(jsonb_build_object('nome', concat_ws(' ', e.nome, nullif(e.cor, ''), nullif(e.tamanho, '')), 'qtd', e.qtd,
        'status', e.status, 'data', e.criada_em) order by e.criada_em desc)
      from public.encomendas e where e.cliente_id = cl.id and e.status <> 'recebido'), '[]'::jsonb),
    'bolsas', coalesce((
      select jsonb_agg(jsonb_build_object('saida', b.saida, 'prazo', b.prazo, 'pecas', (
        select coalesce(jsonb_agg(jsonb_build_object('nome', concat_ws(' ', p.nome, nullif(p.cor, ''), nullif(p.tamanho, '')),
          'qtd', i.qtd - i.devolvida - i.vendida) order by p.nome), '[]'::jsonb)
        from public.bolsa_itens i join public.produtos p on p.id = i.produto_id
        where i.bolsa_id = b.id and i.qtd - i.devolvida - i.vendida > 0)) order by b.saida desc)
      from public.bolsas b where b.cliente_id = cl.id and b.fechada_em is null), '[]'::jsonb));
end $$;
revoke all on function public.minha_conta() from public, anon;
grant execute on function public.minha_conta() to authenticated;

-- ---------- Funções da equipe ----------
-- Liga uma conta pendente a um cliente que já existe.
create function public.vincular_conta(p_conta uuid, p_cliente uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.contas_cliente;
begin
  perform privado.exigir('dono', 'vendedor');
  perform privado.nome_cliente(p_cliente);
  select * into c from public.contas_cliente where id = p_conta for update;
  if not found then raise exception 'Conta não encontrada.'; end if;
  if exists (select 1 from public.clientes where id = c.cliente_id and not excluido) then raise exception 'Esta conta já está ligada a um cliente.'; end if;
  update public.contas_cliente set cliente_id = p_cliente where id = c.id;
  update public.clientes set email = c.email where id = p_cliente and email is null and c.email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(c.email) <= 120;
  update public.avisos set cliente_id = p_cliente where conta_id = c.id;
end $$;
revoke all on function public.vincular_conta(uuid, uuid) from public, anon;
grant execute on function public.vincular_conta(uuid, uuid) to authenticated;

-- Cria um cliente novo para a conta pendente, com os dados que a equipe confirmar (nome, telefone, cpf).
create function public.criar_cliente_da_conta(p_conta uuid, p_dados jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c public.contas_cliente; v_id uuid := gen_random_uuid();
begin
  perform privado.exigir('dono', 'vendedor');
  select * into c from public.contas_cliente where id = p_conta for update;
  if not found then raise exception 'Conta não encontrada.'; end if;
  if exists (select 1 from public.clientes where id = c.cliente_id and not excluido) then raise exception 'Esta conta já está ligada a um cliente.'; end if;
  perform public.salvar_cliente(v_id, p_dados || jsonb_build_object('email', c.email));
  update public.contas_cliente set cliente_id = v_id where id = c.id;
  update public.avisos set cliente_id = v_id where conta_id = c.id;
  return v_id;
end $$;
revoke all on function public.criar_cliente_da_conta(uuid, jsonb) from public, anon;
grant execute on function public.criar_cliente_da_conta(uuid, jsonb) to authenticated;

-- Cliente excluído: a conta volta a ficar pendente para a equipe ligar de novo.
create or replace function public.excluir_cliente(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir('dono');
  update public.clientes set excluido = true where id = p_id and not excluido;
  if not found then raise exception 'Cliente não encontrado.'; end if;
  update public.contas_cliente set cliente_id = null where cliente_id = p_id;
end $$;

-- ---------- Avise-me: guarda a ligação com a conta ----------
create or replace function public.pedir_aviso(p_nome_peca text, p_marca text, p_cor text, p_tamanho text,
  p_cliente_nome text, p_telefone text, p_consentimento boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_tel text := regexp_replace(coalesce(p_telefone,''), '\D', '', 'g'); v_nome text := trim(coalesce(p_cliente_nome,''));
  v_conta uuid; v_cliente uuid;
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
  -- Com a cliente logada, o pedido fica ligado à conta dela e, se já houver, ao cadastro.
  select c.id, cl.id into v_conta, v_cliente from public.contas_cliente c
    left join public.clientes cl on cl.id = c.cliente_id and not cl.excluido where c.id = auth.uid();
  insert into public.avisos (nome_peca, marca, cor, tamanho, cliente_nome, telefone, conta_id, cliente_id)
  values (p_nome_peca, coalesce(p_marca,''), coalesce(p_cor,''), coalesce(p_tamanho,''), v_nome, v_tel, v_conta, v_cliente);
end $$;
