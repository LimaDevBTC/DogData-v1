-- DOG Citizen: uma conta do X por cidadão (o login com o X, OAuth 2.0 com PKCE). Depende da 055.
--
-- Por quê (pedido do fundador, 08/12/2026): carteira não é pessoa. A campanha já exige lote e licença (cada um respalda uma
-- alocação só); o X é a segunda trava: o cidadão entra com a conta do X dele, o servidor guarda o ID NUMÉRICO da conta (o @
-- muda, o id não) e esse id só vale para UM cidadão na campanha. Com `x.required = true` nas regras, a submissão exige o X.
-- O vínculo é definitivo: o cidadão não troca de conta do X (trocar soltaria o id para outra carteira); só o banco, à mão.
--
-- O servidor NÃO guarda token do X: troca o código, lê /2/users/me uma vez, revoga o token e guarda só o que a regra pede
-- (id, @, data de criação da conta, seguidores e posts naquele momento).

-- ── 1. o pedido de login em andamento (o `state` e o verificador do PKCE) ─────────────────────────────────────────
create table if not exists public.dogcity_citizen_x_oauth (
  state_hash text primary key check (state_hash ~ '^[0-9a-f]{64}$'),
  citizen uuid not null references public.dogcity_citizen_enrollment (id),
  verifier text not null check (verifier ~ '^[A-Za-z0-9._~-]{43,128}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists dogcity_citizen_x_oauth_cidadao_idx on public.dogcity_citizen_x_oauth (citizen, created_at);
alter table public.dogcity_citizen_x_oauth enable row level security;

-- ── 2. o vínculo: um cidadão, uma conta do X; uma conta do X, um cidadão por campanha ──────────────────────────────
create table if not exists public.dogcity_citizen_x_link (
  citizen uuid primary key references public.dogcity_citizen_enrollment (id),
  campaign_id text not null references public.dogcity_citizen_campaign (id),
  x_user_id text not null check (x_user_id ~ '^[0-9]{1,25}$'),
  x_username text not null check (x_username ~ '^[A-Za-z0-9_]{1,15}$'),
  x_created_at timestamptz not null,
  followers int not null check (followers >= 0),
  posts int not null check (posts >= 0),
  linked_at timestamptz not null default now(),
  unique (campaign_id, x_user_id)
);
alter table public.dogcity_citizen_x_link enable row level security;

-- ── 3. as regras: `x.required` tem de estar decidido; ligado, os três limites também ───────────────────────────────
create or replace function public.dogcity_citizen_rules_pending(p_config jsonb) returns text[]
language sql immutable as $$
  select coalesce(array_agg(p order by p), '{}'::text[]) from unnest(array[
    'starts_at', 'ends_at', 'terms_version',
    'holder.required', 'land.accept', 'land.snapshot_block', 'licence.tiers', 'licence.registry_version',
    'campaign_wallet.address', 'fees.btc_reserve_sats', 'fees.max_fee_sats_per_batch', 'fees.max_fee_rate',
    'selection.criterion', 'review.contest_days', 'review.rules_url', 'payout.confirmations', 'payout.postage_sats',
    'x.required', 'x.created_before', 'x.min_followers', 'x.min_posts'
  ]) as p
  where (
      -- os três limites do X só contam como pendência com o X exigido
      p not in ('x.created_before', 'x.min_followers', 'x.min_posts')
      or (p_config #>> '{x,required}') = 'true'
    )
    and (
      (p_config #> string_to_array(p, '.')) is null or jsonb_typeof(p_config #> string_to_array(p, '.')) = 'null'
      or (p = 'holder.required' and (p_config #>> '{holder,required}') = 'true'
          and ((p_config #> '{holder,min_dog}') is null or jsonb_typeof(p_config #> '{holder,min_dog}') = 'null'
            or (p_config #> '{holder,block}') is null or jsonb_typeof(p_config #> '{holder,block}') = 'null'))
    );
$$;

-- ── 4. o login: emitir o pedido, consumir na volta, gravar o vínculo ──────────────────────────────────────────────
create or replace function public.dogcity_citizen_x_oauth_issue(p_citizen uuid, p_state_hash text, p_verifier text, p_ttl_s int, p_cap_hour int) returns jsonb
language plpgsql as $$
declare n int;
begin
  if exists (select 1 from public.dogcity_citizen_x_link where citizen = p_citizen) then
    return jsonb_build_object('ok', false, 'why', 'x_already_linked');
  end if;
  select count(*) into n from public.dogcity_citizen_x_oauth where citizen = p_citizen and created_at > now() - interval '1 hour';
  if n >= p_cap_hour then return jsonb_build_object('ok', false, 'why', 'rate'); end if;
  insert into public.dogcity_citizen_x_oauth (state_hash, citizen, verifier, expires_at)
    values (p_state_hash, p_citizen, p_verifier, now() + make_interval(secs => p_ttl_s));
  return jsonb_build_object('ok', true);
end;
$$;

-- Uma vez só, do MESMO cidadão que pediu, dentro do prazo. Devolve o verificador do PKCE.
create or replace function public.dogcity_citizen_x_oauth_consume(p_citizen uuid, p_state_hash text) returns jsonb
language plpgsql as $$
declare o public.dogcity_citizen_x_oauth;
begin
  select * into o from public.dogcity_citizen_x_oauth where state_hash = p_state_hash for update;
  if not found or o.citizen <> p_citizen or o.used_at is not null or o.expires_at < now() then
    return jsonb_build_object('ok', false, 'why', 'challenge_gone');
  end if;
  update public.dogcity_citizen_x_oauth set used_at = now() where state_hash = p_state_hash;
  return jsonb_build_object('ok', true, 'verifier', o.verifier);
end;
$$;

create or replace function public.dogcity_citizen_x_link_set(
  p_campaign text, p_citizen uuid, p_x_id text, p_username text, p_created timestamptz, p_followers int, p_posts int
) returns jsonb
language plpgsql as $$
declare atual public.dogcity_citizen_x_link; outro uuid;
begin
  select * into atual from public.dogcity_citizen_x_link where citizen = p_citizen for update;
  if found then
    if atual.x_user_id = p_x_id then return jsonb_build_object('ok', true, 'fresh', false, 'username', atual.x_username); end if;
    return jsonb_build_object('ok', false, 'why', 'x_already_linked');
  end if;
  select citizen into outro from public.dogcity_citizen_x_link where campaign_id = p_campaign and x_user_id = p_x_id;
  if outro is not null then
    perform public.dogcity_citizen_log('citizen:' || p_citizen, 'x_in_use', p_campaign, p_citizen::text, jsonb_build_object('x_user_id', p_x_id, 'holder', outro));
    return jsonb_build_object('ok', false, 'why', 'x_in_use');
  end if;
  begin
    insert into public.dogcity_citizen_x_link (citizen, campaign_id, x_user_id, x_username, x_created_at, followers, posts)
      values (p_citizen, p_campaign, p_x_id, p_username, p_created, p_followers, p_posts);
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'why', 'x_in_use');
  end;
  perform public.dogcity_citizen_log('citizen:' || p_citizen, 'x_link', p_campaign, p_citizen::text,
    jsonb_build_object('x_user_id', p_x_id, 'username', p_username, 'created', p_created, 'followers', p_followers, 'posts', p_posts));
  return jsonb_build_object('ok', true, 'fresh', true, 'username', p_username);
end;
$$;

create or replace function public.dogcity_citizen_x_of(p_citizen uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object('username', x_username, 'linked_at', linked_at) from public.dogcity_citizen_x_link where citizen = p_citizen;
$$;

-- ── 5. a submissão: com `x.required = true`, sem o X vinculado não entra na fila (a trava mora no banco também) ────
create or replace function public.dogcity_citizen_submit_full(p_citizen uuid, p_land text, p_licence text) returns jsonb
language plpgsql as $$
declare r jsonb; cfg jsonb; ja boolean;
begin
  select (e.seq is not null), cr.config into ja, cfg
    from public.dogcity_citizen_enrollment e
    join public.dogcity_citizen_campaign c on c.id = e.campaign_id
    left join public.dogcity_citizen_campaign_rule cr on cr.campaign_id = c.id and cr.version = c.rules_version
   where e.id = p_citizen;
  if ja is false and (cfg #>> '{x,required}') = 'true'
     and not exists (select 1 from public.dogcity_citizen_x_link where citizen = p_citizen) then
    return jsonb_build_object('ok', false, 'why', 'x_not_linked');
  end if;
  r := public.dogcity_citizen_submit(p_citizen, p_land, p_licence);
  if (r ->> 'ok')::boolean and (r ->> 'fresh')::boolean then
    insert into public.dogcity_citizen_submission_asset (citizen, land_asset, licence_asset) values (p_citizen, p_land, p_licence)
      on conflict (citizen) do nothing;
  end if;
  return r;
end;
$$;
