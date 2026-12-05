-- DOG PHONE, Social City: o nome de exibição (04/12/2026). Pedido do Vava: "a pessoa pode escolher o nome e pode trocar
-- somente a cada 14 dias".
--
-- Até aqui o post mostrava o @handle duas vezes (em negrito e em cinza), porque o perfil só tinha o handle. Agora a conta do
-- celular guarda um nome livre (1 a 30 caracteres), que aparece em negrito ao lado do @handle, como no X. O handle continua
-- sendo a identidade: único, o que a busca usa, sempre visível ao lado do nome.
--
--   - dogcity_phone_account.display_name: o nome (null = a conta usa o handle no lugar);
--   - dogcity_phone_account.display_name_at: quando o nome mudou pela última vez. A primeira escolha é livre; depois dela,
--     qualquer troca (inclusive tirar o nome) só passa p_gap_days dias depois da anterior. Pedir o MESMO nome não conta;
--   - o cartão (dogcity_phone_card) passa a levar 'name' e 'name_at'. O servidor só entrega 'name_at' à própria conta.
-- A limpeza do texto (sem controle, sem invisível, sem "@", sem sinal de verificado) é do servidor, em lib/phone/rules.ts
-- lerNome; o CHECK daqui só segura o tamanho. Depende da 046 (contas, cartão, trava) e da 049 (cartão com a foto).

alter table public.dogcity_phone_account add column if not exists display_name text;
alter table public.dogcity_phone_account add column if not exists display_name_at timestamptz;
alter table public.dogcity_phone_account drop constraint if exists dogcity_phone_account_display_name_check;
alter table public.dogcity_phone_account add constraint dogcity_phone_account_display_name_check
  check (display_name is null or char_length(display_name) between 1 and 30);

-- o cartão de uma conta (046, 049) ganha o nome
create or replace function public.dogcity_phone_card(p_id uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', a.id, 'handle', p.handle, 'avatar', p.avatar_inscription_id,
    'photo', (select f.id from public.dogcity_phone_photo f where f.id = a.avatar_photo and f.deleted_at is null),
    'name', a.display_name, 'name_at', a.display_name_at)
  from public.dogcity_phone_account a
  left join public.dogcity_profiles p on p.address = a.address
  where a.id = p_id;
$$;

-- escolhe, troca (p_name) ou tira (p_name null) o nome de exibição. Devolve 'ok' com a data da última troca, ou 'wait' com
-- ela quando ainda não passaram p_gap_days dias.
create or replace function public.dogcity_phone_name_set(p_me uuid, p_name text, p_gap_days int) returns jsonb
language plpgsql as $$
declare
  v_old text;
  v_at timestamptz;
begin
  perform public.dogcity_phone_lock(p_me);
  -- o nome aparece ao lado do @handle: sem handle não há o que acompanhar
  if (public.dogcity_phone_card(p_me) ->> 'handle') is null then
    return jsonb_build_object('status', 'no_handle');
  end if;
  select display_name, display_name_at into v_old, v_at from public.dogcity_phone_account where id = p_me;
  -- o mesmo nome: nada muda e a espera não recomeça
  if v_old is not distinct from p_name then
    return jsonb_build_object('status', 'ok', 'at', v_at, 'changed', false);
  end if;
  if v_at is not null and v_at > now() - make_interval(days => p_gap_days) then
    return jsonb_build_object('status', 'wait', 'at', v_at);
  end if;
  update public.dogcity_phone_account set display_name = p_name, display_name_at = now() where id = p_me
    returning display_name_at into v_at;
  return jsonb_build_object('status', 'ok', 'at', v_at, 'changed', true);
end;
$$;

-- Acesso: como na 048, nada do celular é chamável pela chave pública. A função nova nasce com EXECUTE para todo mundo (padrão
-- do Postgres); este bloco fecha de novo e deixa só o servidor (service_role). Num Postgres local (PGlite, testes) não há os
-- papéis do Supabase e o bloco não faz nada.
do $$
declare r record;
begin
  if exists (select 1 from pg_roles where rolname = 'anon') and exists (select 1 from pg_roles where rolname = 'service_role') then
    for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname like 'dogcity\_phone\_%' loop
      execute format('revoke all on function %s from public, anon, authenticated', r.f);
      execute format('grant execute on function %s to service_role', r.f);
    end loop;
  end if;
end;
$$;
