-- Migration 055: DOG CITIZEN (programa) e a campanha FOUNDING CITIZENS, SEASON 01. NÃO APLICADA.
--
-- Quatro coisas SEPARADAS, cada uma com a sua tabela e o seu estado:
--   1. progresso das missões        dogcity_citizen_mission_event / _mission_progress
--   2. qualificação (o selo)        dogcity_citizen_credential ('dog_citizen': carteira vinculada e missões verificadas)
--   3. seleção entre as vagas       dogcity_citizen_allocation (a vaga e o orçamento reservados)
--   4. pagamento                    dogcity_citizen_payout_batch / _payout_item / _tx_attempt
--
-- INVARIANTES GARANTIDAS AQUI (não no código que chama):
--   - no máximo `max_slots` alocações vivas por campanha (vaga 1..max_slots, única entre as não rejeitadas);
--   - cada alocação vale EXATAMENTE `reward_dog` (gatilho), e reward_dog * max_slots <= pool_dog (check);
--   - um cidadão, um endereço de recebimento, um terreno e uma licença respaldam no máximo UMA alocação viva;
--   - um pagamento econômico por alocação (um item ativo por alocação; uma tentativa confirmada por lote);
--   - a ordem de conclusão sai de um contador da campanha, sob a trava da linha dela (relógio e ordem do servidor);
--   - repetir um pedido não cria nada de novo (cid único por cidadão; desafio de uso único; submissão idempotente);
--   - a auditoria e as versões de regra só crescem (gatilhos recusam update e delete).
--
-- Quantias: `reward_dog`/`pool_dog` em DOG inteiro (bigint). As unidades atômicas da Rune (numeric(40,0), nunca float)
-- só aparecem no lote de pagamento, com a divisibilidade LIDA DO INDEXADOR e gravada no manifesto.
--
-- A campanha nasce em 'draft', com os parâmetros ainda não decididos em null: dogcity_citizen_campaign_state recusa
-- abrir enquanto houver pendência. Depois da primeira abertura as regras e as missões ficam congeladas (nada retroativo).
--
-- Lida e escrita SÓ pelo servidor (service role). RLS ligada, zero políticas. Repo público: nenhum segredo aqui.
-- Depende de: 018 (dogcity_profiles), 046 (dogcity_phone_account), 047/048 (dogcity_phone_post, para a missão do Social City).

-- ── 1. campanhas e regras ──────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.dogcity_citizen_campaign (
  id text primary key check (id ~ '^[a-z0-9_]{3,40}$'),
  program text not null default 'dog_citizen',
  name text not null,
  state text not null default 'draft' check (state in ('draft', 'open', 'paused', 'closed')),
  rune_id text not null check (rune_id ~ '^[0-9]{1,9}:[0-9]{1,6}$'),
  rune_name text not null,
  reward_dog bigint not null check (reward_dog > 0),
  max_slots int not null check (max_slots between 1 and 1000),
  pool_dog bigint not null check (pool_dog > 0),
  rules_version int,
  opened_at timestamptz,
  seq_next bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (reward_dog * max_slots <= pool_dog)
);

create table if not exists public.dogcity_citizen_campaign_rule (
  campaign_id text not null references public.dogcity_citizen_campaign (id),
  version int not null check (version >= 1),
  config jsonb not null,
  created_by text not null,
  note text,
  created_at timestamptz not null default now(),
  primary key (campaign_id, version)
);

create table if not exists public.dogcity_citizen_mission_def (
  campaign_id text not null references public.dogcity_citizen_campaign (id),
  id text not null check (id ~ '^[a-z0-9_]{2,32}$'),
  ord int not null,
  kind text not null check (kind in ('link_out', 'video', 'interact', 'play_start', 'asset_land', 'asset_licence', 'social_post')),
  required boolean not null default true,
  enabled boolean not null default true,
  version int not null default 1 check (version >= 1),
  config jsonb not null default '{}'::jsonb,
  primary key (campaign_id, id)
);

-- ── 2. cidadãos, prova de carteira, credencial ─────────────────────────────────────────────────────────────────
create table if not exists public.dogcity_citizen_enrollment (
  id uuid primary key default gen_random_uuid(),
  campaign_id text not null references public.dogcity_citizen_campaign (id),
  account uuid not null references public.dogcity_phone_account (id),
  login_address text not null check (length(login_address) between 26 and 90),
  terms_version text not null check (length(terms_version) between 1 and 40),
  payout_address text check (payout_address is null or length(payout_address) between 26 and 90),
  payout_proof bigint,
  state text not null default 'enrolled' check (state in ('enrolled', 'submitted', 'waitlisted', 'rejected')),
  seq bigint,
  submitted_at timestamptz,
  flags jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, account),
  unique (campaign_id, seq),
  check ((seq is null) = (submitted_at is null))
);
-- um endereço de recebimento serve a UM cidadão por campanha
create unique index if not exists dogcity_citizen_enrollment_payout_idx
  on public.dogcity_citizen_enrollment (campaign_id, payout_address) where payout_address is not null;
create index if not exists dogcity_citizen_enrollment_fila_idx
  on public.dogcity_citizen_enrollment (campaign_id, seq) where state = 'waitlisted';

create table if not exists public.dogcity_citizen_wallet_proof (
  id bigint generated always as identity primary key,
  citizen uuid not null references public.dogcity_citizen_enrollment (id),
  address text not null check (length(address) between 26 and 90),
  purpose text not null default 'runes_receive' check (purpose in ('runes_receive')),
  nonce text not null unique check (nonce ~ '^[a-f0-9]{32,64}$'),
  message text not null check (char_length(message) <= 1200),
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  protocol text,
  signature text,
  state text not null default 'issued' check (state in ('issued', 'verified', 'superseded'))
);
create index if not exists dogcity_citizen_wallet_proof_cid_idx on public.dogcity_citizen_wallet_proof (citizen, id desc);

-- o selo é da CONTA e do programa, não da campanha: não some quando o pool acaba
create table if not exists public.dogcity_citizen_credential (
  id bigint generated always as identity primary key,
  account uuid not null references public.dogcity_phone_account (id),
  kind text not null check (kind in ('dog_citizen', 'founding_citizen_s01')),
  campaign_id text references public.dogcity_citizen_campaign (id),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoke_reason text,
  unique (account, kind),
  check ((revoked_at is null) = (revoke_reason is null))
);

-- ── 3. missões: eventos, progresso, presença, vídeo, ativos ────────────────────────────────────────────────────
create table if not exists public.dogcity_citizen_mission_event (
  id bigint generated always as identity primary key,
  citizen uuid not null references public.dogcity_citizen_enrollment (id),
  mission text not null,
  kind text not null check (kind ~ '^[a-z_]{2,24}$'),
  -- a chave de idempotência do cliente: o mesmo evento repetido não entra de novo
  cid text not null check (cid ~ '^[A-Za-z0-9_-]{8,64}$'),
  payload jsonb not null default '{}'::jsonb,
  flags jsonb not null default '[]'::jsonb,
  at timestamptz not null default now(),
  unique (citizen, cid)
);
create index if not exists dogcity_citizen_mission_event_idx on public.dogcity_citizen_mission_event (citizen, mission, id desc);

create table if not exists public.dogcity_citizen_mission_progress (
  citizen uuid not null references public.dogcity_citizen_enrollment (id),
  mission text not null,
  state text not null default 'done' check (state in ('done', 'revoked')),
  done_at timestamptz not null default now(),
  def_version int not null,
  evidence jsonb not null default '{}'::jsonb,
  event bigint,
  primary key (citizen, mission)
);

-- o rastro recente de posição que o CLIENTE informou (a cidade não tem posição autoritativa): o servidor só confere
-- plausibilidade (relógio dele, velocidade entre amostras, zona). Uma linha por cidadão, troca condicional por `version`.
create table if not exists public.dogcity_citizen_presence (
  citizen uuid primary key references public.dogcity_citizen_enrollment (id),
  version int not null default 0,
  trace jsonb not null default '[]'::jsonb,
  zone text,
  zone_since timestamptz,
  jumps int not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.dogcity_citizen_video_session (
  id uuid primary key default gen_random_uuid(),
  citizen uuid not null references public.dogcity_citizen_enrollment (id),
  mission text not null,
  video text not null,
  video_version int not null,
  duration_ms int not null check (duration_ms between 1000 and 4 * 3600 * 1000),
  state text not null default 'active' check (state in ('active', 'superseded', 'completed', 'expired')),
  version int not null default 0,
  last_seq int not null default 0,
  -- intervalos assistidos, em ms do vídeo, já unidos e sem sobreposição: [[de, ate], ...]
  watched jsonb not null default '[]'::jsonb,
  watched_ms int not null default 0,
  flags jsonb not null default '[]'::jsonb,
  started_at timestamptz not null default now(),
  last_beat_at timestamptz not null default now(),
  finished_at timestamptz
);
-- uma sessão de reprodução viva por cidadão: a segunda aba toma a vez e a primeira para de contar
create unique index if not exists dogcity_citizen_video_uma_idx on public.dogcity_citizen_video_session (citizen) where state = 'active';

create table if not exists public.dogcity_citizen_asset_snapshot (
  id bigint generated always as identity primary key,
  campaign_id text not null references public.dogcity_citizen_campaign (id),
  citizen uuid not null references public.dogcity_citizen_enrollment (id),
  kind text not null check (kind in ('land', 'licence', 'holder')),
  asset_id text,
  phase text not null check (phase in ('mission', 'submission', 'review')),
  source text not null,
  ref_block int,
  registry_version text,
  ok boolean not null,
  observed jsonb not null default '{}'::jsonb,
  taken_at timestamptz not null default now()
);
create index if not exists dogcity_citizen_asset_snapshot_idx on public.dogcity_citizen_asset_snapshot (citizen, kind, id desc);

-- ── 4. seleção: a vaga e o orçamento ───────────────────────────────────────────────────────────────────────────
create table if not exists public.dogcity_citizen_allocation (
  id uuid primary key default gen_random_uuid(),
  campaign_id text not null references public.dogcity_citizen_campaign (id),
  citizen uuid not null references public.dogcity_citizen_enrollment (id),
  slot int not null check (slot >= 1),
  amount_dog bigint not null check (amount_dog > 0),
  -- o endereço CONGELADO: trocar exige nova prova e devolve a alocação para revisão (dogcity_citizen_proof_consume)
  address text not null check (length(address) between 26 and 90),
  land_asset text not null,
  licence_asset text not null,
  state text not null default 'reserved' check (state in (
    'reserved', 'reviewed', 'approved', 'built', 'awaiting_signature', 'signed',
    'broadcast_pending', 'broadcast', 'confirmed', 'manual_review', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- um cidadão nunca tem duas alocações na campanha, nem depois de rejeitado
  unique (campaign_id, citizen)
);
create unique index if not exists dogcity_citizen_allocation_vaga_idx on public.dogcity_citizen_allocation (campaign_id, slot) where state <> 'rejected';
create unique index if not exists dogcity_citizen_allocation_endereco_idx on public.dogcity_citizen_allocation (campaign_id, address) where state <> 'rejected';
create unique index if not exists dogcity_citizen_allocation_terreno_idx on public.dogcity_citizen_allocation (campaign_id, land_asset) where state <> 'rejected';
create unique index if not exists dogcity_citizen_allocation_licenca_idx on public.dogcity_citizen_allocation (campaign_id, licence_asset) where state <> 'rejected';

create table if not exists public.dogcity_citizen_review (
  id bigint generated always as identity primary key,
  campaign_id text not null references public.dogcity_citizen_campaign (id),
  citizen uuid not null references public.dogcity_citizen_enrollment (id),
  kind text not null check (kind in ('note', 'flag', 'review', 'approve', 'unapprove', 'reject', 'contest', 'contest_reply')),
  -- 'admin:<endereço>', 'citizen' ou 'system'
  author text not null,
  reason text not null check (char_length(reason) between 3 and 2000),
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists dogcity_citizen_review_idx on public.dogcity_citizen_review (citizen, id desc);

-- ── 5. pagamento ───────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.dogcity_citizen_payout_batch (
  id uuid primary key default gen_random_uuid(),
  campaign_id text not null references public.dogcity_citizen_campaign (id),
  network text not null check (network in ('mainnet', 'testnet', 'signet', 'regtest')),
  state text not null default 'built' check (state in (
    'built', 'awaiting_signature', 'signed', 'broadcast_pending', 'broadcast', 'confirmed', 'manual_review', 'cancelled')),
  resume_state text,
  n int not null check (n >= 1),
  manifest jsonb not null,
  manifest_hash text not null check (manifest_hash ~ '^[a-f0-9]{64}$'),
  approved_hash text,
  approved_by text,
  approved_at timestamptz,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((approved_hash is null) or (approved_hash = manifest_hash))
);

create table if not exists public.dogcity_citizen_payout_item (
  batch_id uuid not null references public.dogcity_citizen_payout_batch (id),
  allocation uuid not null references public.dogcity_citizen_allocation (id),
  vout int not null check (vout >= 0),
  address text not null,
  amount_units numeric(40, 0) not null check (amount_units > 0),
  active boolean not null default true,
  primary key (batch_id, allocation),
  unique (batch_id, vout)
);
-- UM pagamento econômico por alocação
create unique index if not exists dogcity_citizen_payout_item_um_idx on public.dogcity_citizen_payout_item (allocation) where active;

create table if not exists public.dogcity_citizen_tx_attempt (
  id bigint generated always as identity primary key,
  batch_id uuid not null references public.dogcity_citizen_payout_batch (id),
  txid text not null check (txid ~ '^[a-f0-9]{64}$'),
  psbt text,
  raw_hex text,
  fee_sats bigint not null check (fee_sats >= 0),
  vsize int not null check (vsize > 0),
  state text not null default 'built' check (state in ('built', 'signed', 'broadcast_pending', 'broadcast', 'confirmed', 'replaced', 'dropped', 'conflicted')),
  -- a tentativa que esta substitui (RBF): o vínculo com as alocações originais é o lote, que não muda
  replaces bigint references public.dogcity_citizen_tx_attempt (id),
  block_hash text,
  block_height int,
  confirmations int not null default 0,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (batch_id, txid)
);
create unique index if not exists dogcity_citizen_tx_attempt_uma_idx on public.dogcity_citizen_tx_attempt (batch_id) where state = 'confirmed';

-- exclusão mútua PERSISTENTE dos UTXOs: enquanto um lote vivo segura um outpoint, nenhum outro lote o seleciona
create table if not exists public.dogcity_citizen_utxo_lock (
  id bigint generated always as identity primary key,
  outpoint text not null check (outpoint ~ '^[a-f0-9]{64}:[0-9]{1,6}$'),
  batch_id uuid not null references public.dogcity_citizen_payout_batch (id),
  kind text not null check (kind in ('rune', 'btc')),
  locked_at timestamptz not null default now(),
  released_at timestamptz,
  release_reason text
);
create unique index if not exists dogcity_citizen_utxo_lock_vivo_idx on public.dogcity_citizen_utxo_lock (outpoint) where released_at is null;

-- ── 6. auditoria e saúde do node ───────────────────────────────────────────────────────────────────────────────
create table if not exists public.dogcity_citizen_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor text not null,
  action text not null,
  campaign_id text,
  subject text,
  detail jsonb not null default '{}'::jsonb
);
create index if not exists dogcity_citizen_audit_idx on public.dogcity_citizen_audit (campaign_id, id desc);

-- o último relatório do serviço privado (Bitcoin Core e ord na máquina do operador). O site só LÊ.
create table if not exists public.dogcity_citizen_node_health (
  id int primary key default 1 check (id = 1),
  at timestamptz not null default now(),
  report jsonb not null
);

do $$
declare t text;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'dogcity\_citizen\_%' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end;
$$;

-- ── gatilhos das invariantes ───────────────────────────────────────────────────────────────────────────────────
create or replace function public.dogcity_citizen_so_cresce() returns trigger
language plpgsql as $$
begin
  raise exception 'dogcity_citizen: % e'' so de acrescimo', tg_table_name using errcode = 'P0001';
end;
$$;

drop trigger if exists dogcity_citizen_audit_so_cresce on public.dogcity_citizen_audit;
create trigger dogcity_citizen_audit_so_cresce before update or delete on public.dogcity_citizen_audit
  for each row execute function public.dogcity_citizen_so_cresce();
drop trigger if exists dogcity_citizen_rule_so_cresce on public.dogcity_citizen_campaign_rule;
create trigger dogcity_citizen_rule_so_cresce before update or delete on public.dogcity_citizen_campaign_rule
  for each row execute function public.dogcity_citizen_so_cresce();
drop trigger if exists dogcity_citizen_event_so_cresce on public.dogcity_citizen_mission_event;
create trigger dogcity_citizen_event_so_cresce before update or delete on public.dogcity_citizen_mission_event
  for each row execute function public.dogcity_citizen_so_cresce();
drop trigger if exists dogcity_citizen_review_so_cresce on public.dogcity_citizen_review;
create trigger dogcity_citizen_review_so_cresce before update or delete on public.dogcity_citizen_review
  for each row execute function public.dogcity_citizen_so_cresce();

-- valor exato, vaga dentro do teto, e campos que não mudam depois de nascer
create or replace function public.dogcity_citizen_allocation_regra() returns trigger
language plpgsql as $$
declare c public.dogcity_citizen_campaign;
begin
  select * into c from public.dogcity_citizen_campaign where id = new.campaign_id;
  if new.amount_dog <> c.reward_dog then
    raise exception 'dogcity_citizen: a alocacao vale exatamente % DOG', c.reward_dog using errcode = 'P0001';
  end if;
  if new.slot > c.max_slots then
    raise exception 'dogcity_citizen: vaga % acima do teto %', new.slot, c.max_slots using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' then
    if new.campaign_id <> old.campaign_id or new.citizen <> old.citizen or new.slot <> old.slot or new.amount_dog <> old.amount_dog then
      raise exception 'dogcity_citizen: campanha, cidadao, vaga e valor da alocacao nao mudam' using errcode = 'P0001';
    end if;
    -- o endereço congelado só troca antes de entrar num lote
    if new.address <> old.address and old.state not in ('reserved', 'reviewed', 'approved') then
      raise exception 'dogcity_citizen: endereco congelado no lote' using errcode = 'P0001';
    end if;
    if old.state = 'rejected' and new.state <> 'rejected' then
      raise exception 'dogcity_citizen: alocacao rejeitada nao volta' using errcode = 'P0001';
    end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists dogcity_citizen_allocation_regra on public.dogcity_citizen_allocation;
create trigger dogcity_citizen_allocation_regra before insert or update on public.dogcity_citizen_allocation
  for each row execute function public.dogcity_citizen_allocation_regra();
drop trigger if exists dogcity_citizen_allocation_fica on public.dogcity_citizen_allocation;
create trigger dogcity_citizen_allocation_fica before delete on public.dogcity_citizen_allocation
  for each row execute function public.dogcity_citizen_so_cresce();

-- ── funções ────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.dogcity_citizen_log(p_actor text, p_action text, p_campaign text, p_subject text, p_detail jsonb) returns void
language sql as $$
  insert into public.dogcity_citizen_audit (actor, action, campaign_id, subject, detail)
  values (p_actor, p_action, p_campaign, p_subject, coalesce(p_detail, '{}'::jsonb));
$$;

-- Os caminhos da configuração que TÊM de estar decididos para abrir a campanha (nada presumido em silêncio).
create or replace function public.dogcity_citizen_rules_pending(p_config jsonb) returns text[]
language sql immutable as $$
  select coalesce(array_agg(p order by p), '{}'::text[]) from unnest(array[
    'starts_at', 'ends_at', 'terms_version',
    'holder.required', 'land.accept', 'land.snapshot_block', 'licence.tiers', 'licence.registry_version',
    'campaign_wallet.address', 'fees.btc_reserve_sats', 'fees.max_fee_sats_per_batch', 'fees.max_fee_rate',
    'selection.criterion', 'review.contest_days', 'review.rules_url', 'payout.confirmations', 'payout.postage_sats'
  ]) as p
  where (p_config #> string_to_array(p, '.')) is null or jsonb_typeof(p_config #> string_to_array(p, '.')) = 'null'
     or (p = 'holder.required' and (p_config #>> '{holder,required}') = 'true'
         and ((p_config #> '{holder,min_dog}') is null or jsonb_typeof(p_config #> '{holder,min_dog}') = 'null'
           or (p_config #> '{holder,block}') is null or jsonb_typeof(p_config #> '{holder,block}') = 'null'));
$$;

create or replace function public.dogcity_citizen_rules_set(p_campaign text, p_config jsonb, p_actor text, p_note text) returns jsonb
language plpgsql as $$
declare c public.dogcity_citizen_campaign; v int;
begin
  select * into c from public.dogcity_citizen_campaign where id = p_campaign for update;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  -- nada retroativo: depois da primeira abertura as regras não mudam mais
  if c.opened_at is not null then return jsonb_build_object('ok', false, 'why', 'rules_frozen'); end if;
  if jsonb_typeof(p_config) <> 'object' then return jsonb_build_object('ok', false, 'why', 'invalid'); end if;
  select coalesce(max(version), 0) + 1 into v from public.dogcity_citizen_campaign_rule where campaign_id = p_campaign;
  insert into public.dogcity_citizen_campaign_rule (campaign_id, version, config, created_by, note) values (p_campaign, v, p_config, p_actor, p_note);
  update public.dogcity_citizen_campaign set rules_version = v, updated_at = now() where id = p_campaign;
  perform public.dogcity_citizen_log(p_actor, 'rules_set', p_campaign, v::text, jsonb_build_object('note', p_note, 'pending', to_jsonb(public.dogcity_citizen_rules_pending(p_config))));
  return jsonb_build_object('ok', true, 'version', v, 'pending', to_jsonb(public.dogcity_citizen_rules_pending(p_config)));
end;
$$;

create or replace function public.dogcity_citizen_mission_set(p_campaign text, p_id text, p_config jsonb, p_enabled boolean, p_required boolean, p_actor text) returns jsonb
language plpgsql as $$
declare c public.dogcity_citizen_campaign;
begin
  select * into c from public.dogcity_citizen_campaign where id = p_campaign for update;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  if c.opened_at is not null then return jsonb_build_object('ok', false, 'why', 'rules_frozen'); end if;
  update public.dogcity_citizen_mission_def
     set config = coalesce(p_config, config), enabled = coalesce(p_enabled, enabled), required = coalesce(p_required, required), version = version + 1
   where campaign_id = p_campaign and id = p_id;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  perform public.dogcity_citizen_log(p_actor, 'mission_set', p_campaign, p_id, jsonb_build_object('enabled', p_enabled, 'required', p_required));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.dogcity_citizen_campaign_state(p_campaign text, p_to text, p_actor text, p_reason text) returns jsonb
language plpgsql as $$
declare c public.dogcity_citizen_campaign; cfg jsonb; pend text[];
begin
  select * into c from public.dogcity_citizen_campaign where id = p_campaign for update;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  if c.state = p_to then return jsonb_build_object('ok', true, 'state', c.state); end if;
  if not ((c.state = 'draft' and p_to = 'open') or (c.state = 'open' and p_to in ('paused', 'closed'))
       or (c.state = 'paused' and p_to in ('open', 'closed'))) then
    return jsonb_build_object('ok', false, 'why', 'bad_transition', 'state', c.state);
  end if;
  if p_to = 'open' then
    select config into cfg from public.dogcity_citizen_campaign_rule where campaign_id = p_campaign and version = c.rules_version;
    if cfg is null then return jsonb_build_object('ok', false, 'why', 'pending', 'pending', '["rules"]'::jsonb); end if;
    pend := public.dogcity_citizen_rules_pending(cfg);
    -- missão de vídeo sem vídeo elegível configurado não é verificável: a campanha não abre com ela ligada
    select pend || coalesce(array_agg('mission.' || m.id || '.videos'), '{}'::text[]) into pend
      from public.dogcity_citizen_mission_def m
     where m.campaign_id = p_campaign and m.enabled and m.kind = 'video' and jsonb_array_length(coalesce(m.config -> 'videos', '[]'::jsonb)) = 0;
    if cardinality(pend) > 0 then return jsonb_build_object('ok', false, 'why', 'pending', 'pending', to_jsonb(pend)); end if;
  end if;
  update public.dogcity_citizen_campaign
     set state = p_to, opened_at = case when p_to = 'open' then coalesce(opened_at, now()) else opened_at end, updated_at = now()
   where id = p_campaign;
  perform public.dogcity_citizen_log(p_actor, 'campaign_' || p_to, p_campaign, null, jsonb_build_object('from', c.state, 'reason', p_reason));
  return jsonb_build_object('ok', true, 'state', p_to);
end;
$$;

-- A campanha, as regras em vigor e as missões (o que o servidor lê a cada pedido).
create or replace function public.dogcity_citizen_setup(p_campaign text) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'campaign', to_jsonb(c) - 'seq_next',
    'rules', (select r.config from public.dogcity_citizen_campaign_rule r where r.campaign_id = c.id and r.version = c.rules_version),
    'missions', coalesce((select jsonb_agg(to_jsonb(m) - 'campaign_id' order by m.ord) from public.dogcity_citizen_mission_def m where m.campaign_id = c.id), '[]'::jsonb))
  from public.dogcity_citizen_campaign c where c.id = p_campaign;
$$;

create or replace function public.dogcity_citizen_enroll(p_campaign text, p_account uuid, p_address text, p_terms text) returns jsonb
language plpgsql as $$
declare c public.dogcity_citizen_campaign; v uuid; novo boolean := false;
begin
  select * into c from public.dogcity_citizen_campaign where id = p_campaign;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  select id into v from public.dogcity_citizen_enrollment where campaign_id = p_campaign and account = p_account;
  if v is null then
    if c.state <> 'open' then return jsonb_build_object('ok', false, 'why', 'not_open'); end if;
    insert into public.dogcity_citizen_enrollment (campaign_id, account, login_address, terms_version)
      values (p_campaign, p_account, p_address, p_terms)
      on conflict (campaign_id, account) do nothing returning id into v;
    if v is null then
      select id into v from public.dogcity_citizen_enrollment where campaign_id = p_campaign and account = p_account;
    else
      novo := true;
      perform public.dogcity_citizen_log('citizen:' || v, 'enroll', p_campaign, v::text, jsonb_build_object('terms', p_terms));
    end if;
  end if;
  return jsonb_build_object('ok', true, 'citizen', v, 'fresh', novo);
end;
$$;

create or replace function public.dogcity_citizen_of(p_campaign text, p_account uuid) returns uuid
language sql stable as $$
  select id from public.dogcity_citizen_enrollment where campaign_id = p_campaign and account = p_account;
$$;

-- ── prova de controle do endereço de recebimento de Runes ──────────────────────────────────────────────────────
create or replace function public.dogcity_citizen_proof_issue(p_citizen uuid, p_address text, p_nonce text, p_message text, p_ttl_s int, p_cap_hour int) returns jsonb
language plpgsql as $$
declare n int;
begin
  perform 1 from public.dogcity_citizen_enrollment where id = p_citizen for update;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  select count(*) into n from public.dogcity_citizen_wallet_proof where citizen = p_citizen and issued_at > now() - interval '1 hour';
  if n >= p_cap_hour then return jsonb_build_object('ok', false, 'why', 'rate'); end if;
  update public.dogcity_citizen_wallet_proof set state = 'superseded' where citizen = p_citizen and state = 'issued';
  insert into public.dogcity_citizen_wallet_proof (citizen, address, nonce, message, expires_at)
    values (p_citizen, p_address, p_nonce, p_message, now() + make_interval(secs => p_ttl_s));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.dogcity_citizen_proof_get(p_citizen uuid, p_nonce text) returns jsonb
language sql stable as $$
  select jsonb_build_object('address', address, 'message', message, 'live', state = 'issued' and used_at is null and expires_at > now())
  from public.dogcity_citizen_wallet_proof where citizen = p_citizen and nonce = p_nonce;
$$;

-- Consome o desafio (uso único) DEPOIS de o servidor conferir a assinatura, e grava o endereço de recebimento.
-- Com alocação viva: antes do lote, o endereço congelado troca e a alocação VOLTA para 'reserved' (a aprovação antiga cai);
-- já num lote, recusa ('locked_in_batch'): o lote tem de ser cancelado por um admin antes.
create or replace function public.dogcity_citizen_proof_consume(p_citizen uuid, p_nonce text, p_protocol text, p_signature text) returns jsonb
language plpgsql as $$
declare e public.dogcity_citizen_enrollment; pr public.dogcity_citizen_wallet_proof; a public.dogcity_citizen_allocation; caiu boolean := false;
begin
  select * into e from public.dogcity_citizen_enrollment where id = p_citizen for update;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  select * into a from public.dogcity_citizen_allocation where campaign_id = e.campaign_id and citizen = p_citizen and state <> 'rejected' for update;
  if found and a.state not in ('reserved', 'reviewed', 'approved') then
    return jsonb_build_object('ok', false, 'why', 'locked_in_batch');
  end if;
  update public.dogcity_citizen_wallet_proof
     set used_at = now(), state = 'verified', protocol = p_protocol, signature = p_signature
   where citizen = p_citizen and nonce = p_nonce and state = 'issued' and used_at is null and expires_at > now()
   returning * into pr;
  if not found then return jsonb_build_object('ok', false, 'why', 'challenge_gone'); end if;
  begin
    update public.dogcity_citizen_enrollment set payout_address = pr.address, payout_proof = pr.id, updated_at = now() where id = p_citizen;
    if a.id is not null and a.address <> pr.address then
      update public.dogcity_citizen_allocation set address = pr.address, state = 'reserved' where id = a.id;
      caiu := a.state <> 'reserved';
      -- a aprovação antiga caiu: a distinção dos selecionados cai junto, até uma nova aprovação
      update public.dogcity_citizen_credential set revoked_at = now(), revoke_reason = 'receiving address changed: approval invalidated'
       where account = e.account and kind = 'founding_citizen_s01' and revoked_at is null;
      insert into public.dogcity_citizen_review (campaign_id, citizen, kind, author, reason, evidence)
        values (e.campaign_id, p_citizen, 'flag', 'system', 'Receiving address changed after reservation: previous review and approval invalidated.',
                jsonb_build_object('from_state', a.state, 'proof', pr.id));
    end if;
  exception when unique_violation then
    -- o endereço já é de outro cidadão (ou de outra alocação viva) nesta campanha. O desafio NÃO é gasto: a transação volta.
    raise exception 'dogcity_citizen: address_in_use' using errcode = 'P0002';
  end;
  perform public.dogcity_citizen_log('citizen:' || p_citizen, 'payout_address_proved', e.campaign_id, p_citizen::text,
    jsonb_build_object('proof', pr.id, 'changed', e.payout_address is not null and e.payout_address <> pr.address, 'approval_dropped', caiu));
  return jsonb_build_object('ok', true, 'address', pr.address, 'approval_dropped', caiu);
end;
$$;

-- ── missões ────────────────────────────────────────────────────────────────────────────────────────────────────
-- Um evento autenticado. `cid` repetido não entra de novo (replay vira no-op). `p_complete` é a decisão do servidor,
-- depois de validar: marca a missão como feita uma única vez.
create or replace function public.dogcity_citizen_event(
  p_citizen uuid, p_mission text, p_kind text, p_cid text, p_payload jsonb, p_flags jsonb, p_complete boolean, p_evidence jsonb
) returns jsonb
language plpgsql as $$
declare e public.dogcity_citizen_enrollment; d public.dogcity_citizen_mission_def; c public.dogcity_citizen_campaign; ev bigint; feita boolean := false; ja boolean;
begin
  select * into e from public.dogcity_citizen_enrollment where id = p_citizen;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  select * into c from public.dogcity_citizen_campaign where id = e.campaign_id;
  if c.state <> 'open' then return jsonb_build_object('ok', false, 'why', 'not_open'); end if;
  select * into d from public.dogcity_citizen_mission_def where campaign_id = e.campaign_id and id = p_mission and enabled;
  if not found then return jsonb_build_object('ok', false, 'why', 'unknown_mission'); end if;
  insert into public.dogcity_citizen_mission_event (citizen, mission, kind, cid, payload, flags)
    values (p_citizen, p_mission, p_kind, p_cid, coalesce(p_payload, '{}'::jsonb), coalesce(p_flags, '[]'::jsonb))
    on conflict (citizen, cid) do nothing returning id into ev;
  select exists (select 1 from public.dogcity_citizen_mission_progress where citizen = p_citizen and mission = p_mission and state = 'done') into ja;
  if ev is null then return jsonb_build_object('ok', true, 'fresh', false, 'done', ja); end if;
  if p_complete and not ja then
    insert into public.dogcity_citizen_mission_progress (citizen, mission, def_version, evidence, event)
      values (p_citizen, p_mission, d.version, coalesce(p_evidence, '{}'::jsonb), ev)
      on conflict (citizen, mission) do nothing;
    feita := found;
  end if;
  return jsonb_build_object('ok', true, 'fresh', true, 'done', ja or feita, 'completed_now', feita);
end;
$$;

create or replace function public.dogcity_citizen_presence_get(p_citizen uuid) returns jsonb
language sql stable as $$
  select to_jsonb(p) from public.dogcity_citizen_presence p where p.citizen = p_citizen;
$$;

create or replace function public.dogcity_citizen_presence_save(p_citizen uuid, p_version int, p_trace jsonb, p_zone text, p_zone_since timestamptz, p_jumps int) returns boolean
language plpgsql as $$
begin
  if p_version = 0 then
    insert into public.dogcity_citizen_presence (citizen, version, trace, zone, zone_since, jumps)
      values (p_citizen, 1, p_trace, p_zone, p_zone_since, p_jumps) on conflict (citizen) do nothing;
    return found;
  end if;
  update public.dogcity_citizen_presence
     set version = version + 1, trace = p_trace, zone = p_zone, zone_since = p_zone_since, jumps = p_jumps, updated_at = now()
   where citizen = p_citizen and version = p_version;
  return found;
end;
$$;

create or replace function public.dogcity_citizen_video_start(p_citizen uuid, p_mission text, p_video text, p_video_version int, p_duration_ms int, p_resume_s int) returns jsonb
language plpgsql as $$
declare s public.dogcity_citizen_video_session;
begin
  perform 1 from public.dogcity_citizen_enrollment where id = p_citizen for update;
  if not found then return null; end if;
  update public.dogcity_citizen_video_session set state = 'expired'
   where citizen = p_citizen and state = 'active' and last_beat_at < now() - make_interval(secs => p_resume_s);
  -- o MESMO vídeo ainda vivo: retoma (queda de conexão, recarga da página) em vez de zerar
  select * into s from public.dogcity_citizen_video_session
   where citizen = p_citizen and state = 'active' and mission = p_mission and video = p_video and video_version = p_video_version;
  if found then
    -- a retomada troca a vez: quem segurava o número de sequência antigo (outra aba) deixa de contar
    update public.dogcity_citizen_video_session set version = version + 1, last_seq = last_seq + 1000, last_beat_at = now() where id = s.id returning * into s;
    return to_jsonb(s) || jsonb_build_object('resumed', true);
  end if;
  update public.dogcity_citizen_video_session set state = 'superseded' where citizen = p_citizen and state = 'active';
  insert into public.dogcity_citizen_video_session (citizen, mission, video, video_version, duration_ms)
    values (p_citizen, p_mission, p_video, p_video_version, p_duration_ms) returning * into s;
  return to_jsonb(s) || jsonb_build_object('resumed', false);
end;
$$;

create or replace function public.dogcity_citizen_video_get(p_citizen uuid, p_session uuid) returns jsonb
language sql stable as $$
  select to_jsonb(s) || jsonb_build_object('now', now(), 'age_ms', (extract(epoch from (now() - s.last_beat_at)) * 1000)::bigint,
                                           'total_ms', (extract(epoch from (now() - s.started_at)) * 1000)::bigint)
  from public.dogcity_citizen_video_session s where s.id = p_session and s.citizen = p_citizen;
$$;

create or replace function public.dogcity_citizen_video_save(p_session uuid, p_version int, p_seq int, p_watched jsonb, p_watched_ms int, p_flags jsonb, p_state text) returns boolean
language plpgsql as $$
begin
  update public.dogcity_citizen_video_session
     set version = version + 1, last_seq = p_seq, watched = p_watched, watched_ms = p_watched_ms, flags = p_flags,
         last_beat_at = now(), state = p_state, finished_at = case when p_state = 'completed' then now() else finished_at end
   where id = p_session and version = p_version and state = 'active';
  return found;
end;
$$;

create or replace function public.dogcity_citizen_snapshot_add(
  p_campaign text, p_citizen uuid, p_kind text, p_asset text, p_phase text, p_source text, p_block int, p_registry text, p_ok boolean, p_observed jsonb
) returns bigint
language sql as $$
  insert into public.dogcity_citizen_asset_snapshot (campaign_id, citizen, kind, asset_id, phase, source, ref_block, registry_version, ok, observed)
  values (p_campaign, p_citizen, p_kind, p_asset, p_phase, p_source, p_block, p_registry, p_ok, coalesce(p_observed, '{}'::jsonb))
  returning id;
$$;

-- A missão do Social City: um post ORIGINAL (não resposta), vivo, do próprio cidadão, escrito depois de `p_since`, com
-- texto de verdade e que não repete um post anterior dele. Devolve o id do post mais antigo que serve, ou null.
create or replace function public.dogcity_citizen_social_post(p_account uuid, p_since timestamptz, p_min_len int, p_max_reports int) returns jsonb
language sql stable as $$
  select jsonb_build_object('post', p.id, 'at', p.created_at)
  from public.dogcity_phone_post p
  where p.author = p_account and p.reply_to is null and p.deleted_at is null and p.created_at >= p_since
    and char_length(btrim(p.body)) >= p_min_len
    and not exists (select 1 from public.dogcity_phone_post o
                    where o.author = p.author and o.id < p.id and lower(btrim(o.body)) = lower(btrim(p.body)))
    and (select count(*) from public.dogcity_phone_post_report r where r.post = p.id) <= p_max_reports
  order by p.id limit 1;
$$;

-- ── seleção ────────────────────────────────────────────────────────────────────────────────────────────────────
-- Tenta dar a menor vaga livre a um cidadão. Só chamada com a linha da campanha travada.
create or replace function public.dogcity_citizen_reservar(p_campaign text, p_citizen uuid, p_land text, p_licence text) returns jsonb
language plpgsql as $$
declare c public.dogcity_citizen_campaign; e public.dogcity_citizen_enrollment; v_slot int; n int; a uuid;
begin
  select * into c from public.dogcity_citizen_campaign where id = p_campaign;
  select * into e from public.dogcity_citizen_enrollment where id = p_citizen;
  if exists (select 1 from public.dogcity_citizen_allocation where campaign_id = p_campaign and citizen = p_citizen) then
    return jsonb_build_object('reserved', false, 'why', 'already_allocated');
  end if;
  select count(*) into n from public.dogcity_citizen_allocation where campaign_id = p_campaign and state <> 'rejected';
  if n >= c.max_slots or (n + 1) * c.reward_dog > c.pool_dog then return jsonb_build_object('reserved', false, 'why', 'full'); end if;
  if exists (select 1 from public.dogcity_citizen_allocation where campaign_id = p_campaign and state <> 'rejected'
             and (land_asset = p_land or licence_asset = p_licence)) then
    return jsonb_build_object('reserved', false, 'why', 'asset_in_use');
  end if;
  if exists (select 1 from public.dogcity_citizen_allocation where campaign_id = p_campaign and state <> 'rejected' and address = e.payout_address) then
    return jsonb_build_object('reserved', false, 'why', 'address_in_use');
  end if;
  select s into v_slot from generate_series(1, c.max_slots) s
   where not exists (select 1 from public.dogcity_citizen_allocation where campaign_id = p_campaign and slot = s and state <> 'rejected')
   order by s limit 1;
  insert into public.dogcity_citizen_allocation (campaign_id, citizen, slot, amount_dog, address, land_asset, licence_asset)
    values (p_campaign, p_citizen, v_slot, c.reward_dog, e.payout_address, p_land, p_licence) returning id into a;
  return jsonb_build_object('reserved', true, 'allocation', a, 'slot', v_slot);
end;
$$;

-- "Solicitar verificação": confere que tudo está feito, fixa a ordem (contador da campanha, sob trava) e reserva a vaga
-- e o orçamento na mesma transação. Sem vaga, entra na lista de espera NA SUA POSIÇÃO. Idempotente.
create or replace function public.dogcity_citizen_submit(p_citizen uuid, p_land text, p_licence text) returns jsonb
language plpgsql as $$
declare e public.dogcity_citizen_enrollment; c public.dogcity_citizen_campaign; falta int; r jsonb; v_seq bigint; st text;
begin
  select campaign_id into st from public.dogcity_citizen_enrollment where id = p_citizen;
  if st is null then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  -- a trava da campanha serializa TODAS as submissões: a ordem e a vaga saem juntas, uma de cada vez
  select * into c from public.dogcity_citizen_campaign where id = st for update;
  select * into e from public.dogcity_citizen_enrollment where id = p_citizen for update;
  if e.seq is not null then
    return jsonb_build_object('ok', true, 'fresh', false, 'seq', e.seq, 'state', e.state,
      'slot', (select slot from public.dogcity_citizen_allocation where campaign_id = c.id and citizen = p_citizen));
  end if;
  if c.state <> 'open' then return jsonb_build_object('ok', false, 'why', 'not_open'); end if;
  if e.payout_address is null then return jsonb_build_object('ok', false, 'why', 'no_payout_address'); end if;
  if p_land is null or p_licence is null then return jsonb_build_object('ok', false, 'why', 'assets_missing'); end if;
  select count(*) into falta from public.dogcity_citizen_mission_def d
   where d.campaign_id = c.id and d.enabled and d.required
     and not exists (select 1 from public.dogcity_citizen_mission_progress p where p.citizen = p_citizen and p.mission = d.id and p.state = 'done');
  if falta > 0 then return jsonb_build_object('ok', false, 'why', 'missions_missing', 'missing', falta); end if;

  v_seq := c.seq_next;
  update public.dogcity_citizen_campaign set seq_next = seq_next + 1, updated_at = now() where id = c.id;
  r := public.dogcity_citizen_reservar(c.id, p_citizen, p_land, p_licence);
  st := case when (r ->> 'reserved')::boolean then 'submitted' else 'waitlisted' end;
  update public.dogcity_citizen_enrollment
     set seq = v_seq, submitted_at = now(), state = st, updated_at = now(),
         flags = case when (r ->> 'reserved')::boolean or r ->> 'why' = 'full' then flags else flags || jsonb_build_array(r ->> 'why') end
   where id = p_citizen;
  -- o selo DOG Citizen é da qualificação (carteira vinculada e missões verificadas), com ou sem vaga
  insert into public.dogcity_citizen_credential (account, kind, campaign_id) values (e.account, 'dog_citizen', c.id) on conflict (account, kind) do nothing;
  perform public.dogcity_citizen_log('citizen:' || p_citizen, 'submit', c.id, p_citizen::text,
    jsonb_build_object('seq', v_seq, 'state', st, 'slot', r -> 'slot', 'why', r -> 'why', 'land', p_land, 'licence', p_licence));
  return jsonb_build_object('ok', true, 'fresh', true, 'seq', v_seq, 'state', st, 'slot', r -> 'slot', 'why', r -> 'why');
end;
$$;

-- Guarda os ativos com que o cidadão se qualificou (para a fila de espera ser promovida mais tarde com os MESMOS ativos).
create table if not exists public.dogcity_citizen_submission_asset (
  citizen uuid primary key references public.dogcity_citizen_enrollment (id),
  land_asset text not null,
  licence_asset text not null
);
alter table public.dogcity_citizen_submission_asset enable row level security;

create or replace function public.dogcity_citizen_submit_full(p_citizen uuid, p_land text, p_licence text) returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  r := public.dogcity_citizen_submit(p_citizen, p_land, p_licence);
  if (r ->> 'ok')::boolean and (r ->> 'fresh')::boolean then
    insert into public.dogcity_citizen_submission_asset (citizen, land_asset, licence_asset) values (p_citizen, p_land, p_licence)
      on conflict (citizen) do nothing;
  end if;
  return r;
end;
$$;

-- Promove da lista de espera, em ordem, quem ainda cabe (ativos e endereço livres). Só com a campanha travada.
create or replace function public.dogcity_citizen_promote(p_campaign text) returns jsonb
language plpgsql as $$
declare w record; r jsonb; subiu jsonb := '[]'::jsonb;
begin
  for w in select e.id, e.seq, s.land_asset, s.licence_asset from public.dogcity_citizen_enrollment e
            join public.dogcity_citizen_submission_asset s on s.citizen = e.id
            where e.campaign_id = p_campaign and e.state = 'waitlisted' order by e.seq loop
    r := public.dogcity_citizen_reservar(p_campaign, w.id, w.land_asset, w.licence_asset);
    if (r ->> 'reserved')::boolean then
      update public.dogcity_citizen_enrollment set state = 'submitted', updated_at = now() where id = w.id;
      perform public.dogcity_citizen_log('system', 'promote', p_campaign, w.id::text, jsonb_build_object('seq', w.seq, 'slot', r -> 'slot'));
      subiu := subiu || jsonb_build_array(jsonb_build_object('citizen', w.id, 'seq', w.seq, 'slot', r -> 'slot'));
    elsif r ->> 'why' = 'full' then
      exit;
    end if;
  end loop;
  return subiu;
end;
$$;

-- Revisão administrativa de uma alocação: reserved -> reviewed -> approved (e de volta), ou rejeição FUNDAMENTADA.
-- O motivo é obrigatório e fica na revisão e na auditoria. Rejeitar libera a vaga e promove a lista de espera, em ordem.
create or replace function public.dogcity_citizen_alloc_review(p_alloc uuid, p_to text, p_admin text, p_reason text) returns jsonb
language plpgsql as $$
declare a public.dogcity_citizen_allocation; e public.dogcity_citizen_enrollment; tipo text; subiu jsonb := '[]'::jsonb;
begin
  if p_reason is null or char_length(btrim(p_reason)) < 3 then return jsonb_build_object('ok', false, 'why', 'reason_required'); end if;
  select campaign_id into tipo from public.dogcity_citizen_allocation where id = p_alloc;
  if tipo is null then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  perform 1 from public.dogcity_citizen_campaign where id = tipo for update;
  select * into a from public.dogcity_citizen_allocation where id = p_alloc for update;
  select * into e from public.dogcity_citizen_enrollment where id = a.citizen for update;
  if not ((a.state = 'reserved' and p_to in ('reviewed', 'rejected')) or (a.state = 'reviewed' and p_to in ('approved', 'reserved', 'rejected'))
       or (a.state = 'approved' and p_to in ('reviewed', 'rejected'))) then
    return jsonb_build_object('ok', false, 'why', 'bad_transition', 'state', a.state);
  end if;
  -- o endereço congelado tem de ser o que o cidadão provou por último
  if p_to = 'approved' and a.address is distinct from e.payout_address then return jsonb_build_object('ok', false, 'why', 'address_changed'); end if;
  update public.dogcity_citizen_allocation set state = p_to where id = p_alloc;
  tipo := case p_to when 'reviewed' then (case when a.state = 'approved' then 'unapprove' else 'review' end)
                    when 'approved' then 'approve' when 'rejected' then 'reject' else 'note' end;
  insert into public.dogcity_citizen_review (campaign_id, citizen, kind, author, reason, evidence)
    values (a.campaign_id, a.citizen, tipo, 'admin:' || p_admin, p_reason, jsonb_build_object('allocation', a.id, 'slot', a.slot, 'from', a.state, 'to', p_to));
  if p_to = 'approved' then
    insert into public.dogcity_citizen_credential (account, kind, campaign_id) values (e.account, 'founding_citizen_s01', a.campaign_id)
      on conflict (account, kind) do update set revoked_at = null, revoke_reason = null, granted_at = now();
  elsif a.state = 'approved' then
    update public.dogcity_citizen_credential set revoked_at = now(), revoke_reason = p_reason
     where account = e.account and kind = 'founding_citizen_s01' and revoked_at is null;
  end if;
  if p_to = 'rejected' then
    update public.dogcity_citizen_enrollment set state = 'rejected', updated_at = now() where id = a.citizen;
    subiu := public.dogcity_citizen_promote(a.campaign_id);
  end if;
  perform public.dogcity_citizen_log('admin:' || p_admin, 'alloc_' || p_to, a.campaign_id, a.id::text,
    jsonb_build_object('from', a.state, 'slot', a.slot, 'reason', p_reason, 'promoted', subiu));
  return jsonb_build_object('ok', true, 'state', p_to, 'promoted', subiu);
end;
$$;

-- Nota de admin, sinal do sistema ou contestação do cidadão (o canal de contestação): só acrescenta.
create or replace function public.dogcity_citizen_review_add(p_citizen uuid, p_kind text, p_author text, p_reason text, p_evidence jsonb, p_cap_day int) returns jsonb
language plpgsql as $$
declare e public.dogcity_citizen_enrollment; n int;
begin
  select * into e from public.dogcity_citizen_enrollment where id = p_citizen;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  if p_kind not in ('note', 'flag', 'contest', 'contest_reply') then return jsonb_build_object('ok', false, 'why', 'invalid'); end if;
  if p_kind = 'contest' then
    select count(*) into n from public.dogcity_citizen_review where citizen = p_citizen and kind = 'contest' and created_at > now() - interval '1 day';
    if n >= p_cap_day then return jsonb_build_object('ok', false, 'why', 'rate'); end if;
  end if;
  insert into public.dogcity_citizen_review (campaign_id, citizen, kind, author, reason, evidence)
    values (e.campaign_id, p_citizen, p_kind, p_author, p_reason, coalesce(p_evidence, '{}'::jsonb));
  perform public.dogcity_citizen_log(p_author, 'review_' || p_kind, e.campaign_id, p_citizen::text, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end;
$$;

-- ── pagamento ──────────────────────────────────────────────────────────────────────────────────────────────────
-- Cria o lote: congela destinatários, grava o manifesto e o hash, trava os UTXOs e registra a transação construída.
-- Tudo ou nada. p_items: [{allocation, vout, address, amount_units}], p_utxos: [{outpoint, kind}].
create or replace function public.dogcity_citizen_batch_create(
  p_campaign text, p_network text, p_manifest jsonb, p_hash text, p_items jsonb, p_utxos jsonb,
  p_txid text, p_psbt text, p_fee bigint, p_vsize int, p_actor text
) returns jsonb
language plpgsql as $$
declare b uuid; it jsonb; a public.dogcity_citizen_allocation; e public.dogcity_citizen_enrollment; n int := 0;
begin
  perform 1 from public.dogcity_citizen_campaign where id = p_campaign for update;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then return jsonb_build_object('ok', false, 'why', 'empty'); end if;
  insert into public.dogcity_citizen_payout_batch (campaign_id, network, n, manifest, manifest_hash, created_by)
    values (p_campaign, p_network, jsonb_array_length(p_items), p_manifest, p_hash, p_actor) returning id into b;
  for it in select * from jsonb_array_elements(p_items) loop
    select * into a from public.dogcity_citizen_allocation where id = (it ->> 'allocation')::uuid and campaign_id = p_campaign for update;
    if not found then raise exception 'dogcity_citizen: allocation_not_found' using errcode = 'P0002'; end if;
    if a.state <> 'approved' then raise exception 'dogcity_citizen: allocation_not_approved' using errcode = 'P0002'; end if;
    select * into e from public.dogcity_citizen_enrollment where id = a.citizen;
    -- o destinatário do lote é o endereço congelado, e ele ainda é o que o cidadão provou
    if a.address <> (it ->> 'address') or a.address is distinct from e.payout_address then
      raise exception 'dogcity_citizen: address_mismatch' using errcode = 'P0002';
    end if;
    insert into public.dogcity_citizen_payout_item (batch_id, allocation, vout, address, amount_units)
      values (b, a.id, (it ->> 'vout')::int, a.address, (it ->> 'amount_units')::numeric);
    update public.dogcity_citizen_allocation set state = 'built' where id = a.id;
    n := n + 1;
  end loop;
  for it in select * from jsonb_array_elements(coalesce(p_utxos, '[]'::jsonb)) loop
    insert into public.dogcity_citizen_utxo_lock (outpoint, batch_id, kind) values (it ->> 'outpoint', b, it ->> 'kind');
  end loop;
  insert into public.dogcity_citizen_tx_attempt (batch_id, txid, psbt, fee_sats, vsize) values (b, p_txid, p_psbt, p_fee, p_vsize);
  perform public.dogcity_citizen_log(p_actor, 'batch_built', p_campaign, b::text, jsonb_build_object('n', n, 'hash', p_hash, 'txid', p_txid, 'fee', p_fee));
  return jsonb_build_object('ok', true, 'batch', b, 'n', n);
exception
  when unique_violation then return jsonb_build_object('ok', false, 'why', 'conflict', 'detail', sqlerrm);
  when sqlstate 'P0002' then return jsonb_build_object('ok', false, 'why', replace(sqlerrm, 'dogcity_citizen: ', ''));
end;
$$;

-- Move o lote e, junto, as alocações dos itens ativos. Só de um dos estados em p_from.
create or replace function public.dogcity_citizen_batch_move(p_batch uuid, p_from text[], p_to text, p_actor text, p_note jsonb) returns jsonb
language plpgsql as $$
declare b public.dogcity_citizen_payout_batch;
begin
  select * into b from public.dogcity_citizen_payout_batch where id = p_batch for update;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  if b.state = p_to then return jsonb_build_object('ok', true, 'state', b.state, 'fresh', false); end if;
  if not (b.state = any (p_from)) then return jsonb_build_object('ok', false, 'why', 'bad_transition', 'state', b.state); end if;
  update public.dogcity_citizen_payout_batch
     set state = p_to, resume_state = case when p_to = 'manual_review' then b.state else resume_state end, updated_at = now()
   where id = p_batch;
  if p_to <> 'cancelled' then
    update public.dogcity_citizen_allocation set state = p_to
     where id in (select allocation from public.dogcity_citizen_payout_item where batch_id = p_batch and active);
  end if;
  perform public.dogcity_citizen_log(p_actor, 'batch_' || p_to, b.campaign_id, p_batch::text, coalesce(p_note, '{}'::jsonb) || jsonb_build_object('from', b.state));
  return jsonb_build_object('ok', true, 'state', p_to, 'fresh', true);
end;
$$;

-- A aprovação é do lote EXATO: o hash aprovado tem de ser o do manifesto gravado.
create or replace function public.dogcity_citizen_batch_approve(p_batch uuid, p_hash text, p_admin text) returns jsonb
language plpgsql as $$
declare b public.dogcity_citizen_payout_batch; r jsonb;
begin
  select * into b from public.dogcity_citizen_payout_batch where id = p_batch for update;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  if b.manifest_hash <> p_hash then return jsonb_build_object('ok', false, 'why', 'hash_mismatch'); end if;
  if b.state = 'awaiting_signature' and b.approved_hash = p_hash then return jsonb_build_object('ok', true, 'state', b.state, 'fresh', false); end if;
  r := public.dogcity_citizen_batch_move(p_batch, array['built'], 'awaiting_signature', 'admin:' || p_admin, jsonb_build_object('hash', p_hash));
  if (r ->> 'ok')::boolean then
    update public.dogcity_citizen_payout_batch set approved_hash = p_hash, approved_by = p_admin, approved_at = now() where id = p_batch;
  end if;
  return r;
end;
$$;

-- A transação ASSINADA entra aqui ANTES de qualquer envio. O txid tem de ser o da tentativa construída e aprovada.
create or replace function public.dogcity_citizen_batch_signed(p_batch uuid, p_txid text, p_raw_hex text, p_actor text) returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  perform 1 from public.dogcity_citizen_payout_batch where id = p_batch and approved_hash is not null and approved_hash = manifest_hash for update;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_approved'); end if;
  perform 1 from public.dogcity_citizen_tx_attempt where batch_id = p_batch and txid = p_txid and state in ('built', 'signed');
  if not found then return jsonb_build_object('ok', false, 'why', 'txid_mismatch'); end if;
  r := public.dogcity_citizen_batch_move(p_batch, array['awaiting_signature'], 'signed', p_actor, jsonb_build_object('txid', p_txid));
  if (r ->> 'ok')::boolean then
    update public.dogcity_citizen_tx_attempt set raw_hex = p_raw_hex, state = 'signed', updated_at = now() where batch_id = p_batch and txid = p_txid;
  end if;
  return r;
end;
$$;

-- O andamento do envio: signed -> broadcast_pending (gravado ANTES de enviar) -> broadcast -> confirmed.
create or replace function public.dogcity_citizen_batch_tx(
  p_batch uuid, p_txid text, p_to text, p_block_hash text, p_height int, p_confs int, p_actor text, p_note text
) returns jsonb
language plpgsql as $$
declare r jsonb; de text[];
begin
  -- 'broadcast' só depois de 'broadcast_pending' gravado; 'confirmed' também de 'broadcast_pending' (a resposta do envio
  -- se perdeu e a transação apareceu confirmada: é a MESMA transação, nunca uma segunda)
  de := case p_to when 'broadcast_pending' then array['signed'] when 'broadcast' then array['broadcast_pending']
                  when 'confirmed' then array['broadcast', 'broadcast_pending'] else null end;
  if de is null then return jsonb_build_object('ok', false, 'why', 'invalid'); end if;
  perform 1 from public.dogcity_citizen_tx_attempt where batch_id = p_batch and txid = p_txid and raw_hex is not null;
  if not found then return jsonb_build_object('ok', false, 'why', 'unknown_tx'); end if;
  r := public.dogcity_citizen_batch_move(p_batch, de, p_to, p_actor, jsonb_build_object('txid', p_txid, 'height', p_height, 'confs', p_confs, 'note', p_note));
  if (r ->> 'ok')::boolean then
    update public.dogcity_citizen_tx_attempt
       set state = p_to, block_hash = coalesce(p_block_hash, block_hash), block_height = coalesce(p_height, block_height),
           confirmations = coalesce(p_confs, confirmations), note = coalesce(p_note, note), updated_at = now()
     where batch_id = p_batch and txid = p_txid;
    if p_to = 'confirmed' then
      update public.dogcity_citizen_utxo_lock set released_at = now(), release_reason = 'spent:' || p_txid where batch_id = p_batch and released_at is null;
    end if;
  end if;
  return r;
end;
$$;

-- Qualquer dúvida (reorg, conflito, tx fora da mempool, indexador divergente) para o lote em revisão manual. Nada é
-- liberado: as vagas, os itens e as travas dos UTXOs continuam do lote.
create or replace function public.dogcity_citizen_batch_hold(p_batch uuid, p_actor text, p_reason text) returns jsonb
language sql as $$
  select public.dogcity_citizen_batch_move(p_batch,
    array['built', 'awaiting_signature', 'signed', 'broadcast_pending', 'broadcast', 'confirmed'], 'manual_review', p_actor, jsonb_build_object('reason', p_reason));
$$;

-- Sai da revisão manual para o estado de onde entrou (ou para um anterior, nunca adiante), com motivo auditado.
create or replace function public.dogcity_citizen_batch_resume(p_batch uuid, p_to text, p_admin text, p_reason text) returns jsonb
language plpgsql as $$
declare b public.dogcity_citizen_payout_batch; ordem text[] := array['built', 'awaiting_signature', 'signed', 'broadcast_pending', 'broadcast', 'confirmed'];
begin
  if p_reason is null or char_length(btrim(p_reason)) < 3 then return jsonb_build_object('ok', false, 'why', 'reason_required'); end if;
  select * into b from public.dogcity_citizen_payout_batch where id = p_batch for update;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  if b.state <> 'manual_review' then return jsonb_build_object('ok', false, 'why', 'bad_transition', 'state', b.state); end if;
  if array_position(ordem, p_to) is null or array_position(ordem, p_to) > array_position(ordem, b.resume_state) then
    return jsonb_build_object('ok', false, 'why', 'cannot_skip_ahead', 'resume_state', b.resume_state);
  end if;
  return public.dogcity_citizen_batch_move(p_batch, array['manual_review'], p_to, 'admin:' || p_admin, jsonb_build_object('reason', p_reason));
end;
$$;

-- Cancela um lote que NUNCA foi assinado: os itens saem, as alocações voltam para revisão (pedem nova aprovação) e as
-- travas dos UTXOs são soltas. Depois de assinado não há cancelamento por aqui: a transação existe e pode ser enviada
-- por quem a tem; o caminho é a revisão manual (gastar as entradas de outro jeito antes de reabrir).
create or replace function public.dogcity_citizen_batch_cancel(p_batch uuid, p_admin text, p_reason text) returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  if p_reason is null or char_length(btrim(p_reason)) < 3 then return jsonb_build_object('ok', false, 'why', 'reason_required'); end if;
  r := public.dogcity_citizen_batch_move(p_batch, array['built', 'awaiting_signature'], 'cancelled', 'admin:' || p_admin, jsonb_build_object('reason', p_reason));
  if (r ->> 'ok')::boolean and (r ->> 'fresh')::boolean then
    update public.dogcity_citizen_allocation set state = 'reviewed'
     where id in (select allocation from public.dogcity_citizen_payout_item where batch_id = p_batch and active);
    update public.dogcity_citizen_payout_item set active = false where batch_id = p_batch;
    update public.dogcity_citizen_utxo_lock set released_at = now(), release_reason = 'cancelled' where batch_id = p_batch and released_at is null;
    update public.dogcity_citizen_tx_attempt set state = 'dropped', note = 'batch cancelled', updated_at = now() where batch_id = p_batch;
  end if;
  return r;
end;
$$;

-- Registra a substituta de uma tentativa (RBF) com o lote parado em revisão manual: mesma lista de alocações, nova
-- transação e novo manifesto, que pede NOVA aprovação e nova assinatura. A antiga fica 'replaced', ligada à nova.
create or replace function public.dogcity_citizen_tx_replace(
  p_batch uuid, p_old_txid text, p_txid text, p_psbt text, p_fee bigint, p_vsize int, p_manifest jsonb, p_hash text, p_admin text, p_reason text
) returns jsonb
language plpgsql as $$
declare b public.dogcity_citizen_payout_batch; antiga bigint;
begin
  if p_reason is null or char_length(btrim(p_reason)) < 3 then return jsonb_build_object('ok', false, 'why', 'reason_required'); end if;
  select * into b from public.dogcity_citizen_payout_batch where id = p_batch for update;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  if b.state <> 'manual_review' then return jsonb_build_object('ok', false, 'why', 'bad_transition', 'state', b.state); end if;
  select id into antiga from public.dogcity_citizen_tx_attempt where batch_id = p_batch and txid = p_old_txid and state not in ('confirmed', 'replaced');
  if antiga is null then return jsonb_build_object('ok', false, 'why', 'unknown_tx'); end if;
  update public.dogcity_citizen_tx_attempt set state = 'replaced', updated_at = now() where id = antiga;
  insert into public.dogcity_citizen_tx_attempt (batch_id, txid, psbt, fee_sats, vsize, replaces) values (p_batch, p_txid, p_psbt, p_fee, p_vsize, antiga);
  update public.dogcity_citizen_payout_batch
     set manifest = p_manifest, manifest_hash = p_hash, approved_hash = null, approved_by = null, approved_at = null,
         state = 'built', resume_state = null, updated_at = now()
   where id = p_batch;
  update public.dogcity_citizen_allocation set state = 'built'
   where id in (select allocation from public.dogcity_citizen_payout_item where batch_id = p_batch and active);
  perform public.dogcity_citizen_log('admin:' || p_admin, 'tx_replace', b.campaign_id, p_batch::text,
    jsonb_build_object('old', p_old_txid, 'new', p_txid, 'fee', p_fee, 'hash', p_hash, 'reason', p_reason));
  return jsonb_build_object('ok', true);
exception when unique_violation then return jsonb_build_object('ok', false, 'why', 'conflict');
end;
$$;

-- O monitor anota o que viu de UMA tentativa (fora da mempool, em conflito, de volta à mempool depois de um reorg) sem
-- mexer no lote: quem para o lote é dogcity_citizen_batch_hold.
create or replace function public.dogcity_citizen_tx_mark(p_batch uuid, p_txid text, p_state text, p_confs int, p_note text) returns boolean
language plpgsql as $$
begin
  if p_state not in ('broadcast', 'dropped', 'conflicted') then return false; end if;
  update public.dogcity_citizen_tx_attempt
     set state = p_state, confirmations = coalesce(p_confs, 0), note = p_note, updated_at = now(),
         block_hash = case when p_state = 'broadcast' then null else block_hash end,
         block_height = case when p_state = 'broadcast' then null else block_height end
   where batch_id = p_batch and txid = p_txid and state not in ('replaced', 'built');
  return found;
end;
$$;

create or replace function public.dogcity_citizen_batch_get(p_batch uuid) returns jsonb
language sql stable as $$
  select to_jsonb(b) || jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.vout) from public.dogcity_citizen_payout_item i where i.batch_id = b.id), '[]'::jsonb),
    'attempts', coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.dogcity_citizen_tx_attempt t where t.batch_id = b.id), '[]'::jsonb),
    'utxos', coalesce((select jsonb_agg(jsonb_build_object('outpoint', u.outpoint, 'kind', u.kind, 'released', u.released_at is not null) order by u.id)
                       from public.dogcity_citizen_utxo_lock u where u.batch_id = b.id), '[]'::jsonb))
  from public.dogcity_citizen_payout_batch b where b.id = p_batch;
$$;

-- Os lotes que o monitor acompanha: assinados, em envio, enviados e os confirmados (para ver reorganização).
create or replace function public.dogcity_citizen_batches_live(p_campaign text) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(public.dogcity_citizen_batch_get(b.id) order by b.created_at), '[]'::jsonb)
  from public.dogcity_citizen_payout_batch b
  where b.campaign_id = p_campaign and b.state in ('signed', 'broadcast_pending', 'broadcast', 'confirmed', 'manual_review');
$$;

create or replace function public.dogcity_citizen_utxo_locked(p_outpoints text[]) returns text[]
language sql stable as $$
  select coalesce(array_agg(outpoint), '{}'::text[]) from public.dogcity_citizen_utxo_lock where released_at is null and outpoint = any (p_outpoints);
$$;

create or replace function public.dogcity_citizen_health_set(p_report jsonb) returns void
language sql as $$
  insert into public.dogcity_citizen_node_health (id, at, report) values (1, now(), p_report)
  on conflict (id) do update set at = now(), report = excluded.report;
$$;

-- ── leituras ───────────────────────────────────────────────────────────────────────────────────────────────────
-- Totais públicos: vagas reservadas, aprovadas e pagas SEPARADAMENTE. Nenhum handle, nenhum endereço.
create or replace function public.dogcity_citizen_totals(p_campaign text) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'state', c.state, 'reward_dog', c.reward_dog, 'max_slots', c.max_slots, 'pool_dog', c.pool_dog,
    'rune_id', c.rune_id, 'rune_name', c.rune_name,
    'enrolled', (select count(*) from public.dogcity_citizen_enrollment e where e.campaign_id = c.id),
    'qualified', (select count(*) from public.dogcity_citizen_enrollment e where e.campaign_id = c.id and e.seq is not null and e.state <> 'rejected'),
    'waitlisted', (select count(*) from public.dogcity_citizen_enrollment e where e.campaign_id = c.id and e.state = 'waitlisted'),
    'reserved', (select count(*) from public.dogcity_citizen_allocation a where a.campaign_id = c.id and a.state <> 'rejected'),
    'approved', (select count(*) from public.dogcity_citizen_allocation a where a.campaign_id = c.id and a.state not in ('rejected', 'reserved', 'reviewed')),
    'sent', (select count(*) from public.dogcity_citizen_allocation a where a.campaign_id = c.id and a.state = 'broadcast'),
    'paid', (select count(*) from public.dogcity_citizen_allocation a where a.campaign_id = c.id and a.state = 'confirmed'),
    'reserved_dog', (select coalesce(sum(a.amount_dog), 0) from public.dogcity_citizen_allocation a where a.campaign_id = c.id and a.state <> 'rejected'),
    'paid_dog', (select coalesce(sum(a.amount_dog), 0) from public.dogcity_citizen_allocation a where a.campaign_id = c.id and a.state = 'confirmed'))
  from public.dogcity_citizen_campaign c where c.id = p_campaign;
$$;

-- O estado de UM cidadão, para o DOG Phone: missões, endereço, vaga, justificativas e o txid depois do envio.
create or replace function public.dogcity_citizen_state(p_citizen uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'citizen', e.id, 'state', e.state, 'seq', e.seq, 'submitted_at', e.submitted_at, 'terms_version', e.terms_version, 'enrolled_at', e.created_at,
    'payout_address', e.payout_address, 'flags', e.flags,
    'done', coalesce((select jsonb_object_agg(p.mission, p.done_at) from public.dogcity_citizen_mission_progress p where p.citizen = e.id and p.state = 'done'), '{}'::jsonb),
    'allocation', (select jsonb_build_object('id', a.id, 'slot', a.slot, 'state', a.state, 'amount_dog', a.amount_dog, 'address', a.address,
        'txid', (select t.txid from public.dogcity_citizen_payout_item i join public.dogcity_citizen_tx_attempt t on t.batch_id = i.batch_id
                 where i.allocation = a.id and i.active and t.state in ('broadcast', 'confirmed') order by t.id desc limit 1),
        'confirmations', (select t.confirmations from public.dogcity_citizen_payout_item i join public.dogcity_citizen_tx_attempt t on t.batch_id = i.batch_id
                 where i.allocation = a.id and i.active and t.state in ('broadcast', 'confirmed') order by t.id desc limit 1))
      from public.dogcity_citizen_allocation a where a.campaign_id = e.campaign_id and a.citizen = e.id),
    'credentials', coalesce((select jsonb_agg(jsonb_build_object('kind', k.kind, 'granted_at', k.granted_at) order by k.id)
                             from public.dogcity_citizen_credential k where k.account = e.account and k.revoked_at is null), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('kind', r.kind, 'reason', r.reason, 'at', r.created_at, 'mine', r.author = 'citizen') order by r.id)
                       from (select * from public.dogcity_citizen_review r where r.citizen = e.id and r.kind in ('reject', 'contest', 'contest_reply', 'flag') order by r.id desc limit 12) r), '[]'::jsonb))
  from public.dogcity_citizen_enrollment e where e.id = p_citizen;
$$;

-- As credenciais vivas de uma conta (o selo no perfil): não depende de campanha aberta.
create or replace function public.dogcity_citizen_credentials(p_account uuid) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'granted_at', granted_at) order by id), '[]'::jsonb)
  from public.dogcity_citizen_credential where account = p_account and revoked_at is null;
$$;

-- Painel administrativo: a fila na ordem de elegibilidade, com o que é preciso para revisar.
create or replace function public.dogcity_citizen_admin_queue(p_campaign text, p_limit int, p_offset int) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(x.j order by x.seq), '[]'::jsonb) from (
    select e.seq, jsonb_build_object(
      'citizen', e.id, 'seq', e.seq, 'state', e.state, 'submitted_at', e.submitted_at, 'flags', e.flags,
      'handle', (select pr.handle from public.dogcity_phone_account ac join public.dogcity_profiles pr on pr.address = ac.address where ac.id = e.account),
      'payout_address', e.payout_address, 'login_address', e.login_address,
      'allocation', (select jsonb_build_object('id', a.id, 'slot', a.slot, 'state', a.state, 'address', a.address, 'land', a.land_asset, 'licence', a.licence_asset)
                     from public.dogcity_citizen_allocation a where a.campaign_id = e.campaign_id and a.citizen = e.id),
      'missions', coalesce((select jsonb_object_agg(p.mission, jsonb_build_object('at', p.done_at, 'evidence', p.evidence))
                            from public.dogcity_citizen_mission_progress p where p.citizen = e.id and p.state = 'done'), '{}'::jsonb),
      'event_flags', (select count(*) from public.dogcity_citizen_mission_event ev where ev.citizen = e.id and jsonb_array_length(ev.flags) > 0),
      'jumps', (select pz.jumps from public.dogcity_citizen_presence pz where pz.citizen = e.id),
      'reviews', coalesce((select jsonb_agg(jsonb_build_object('kind', r.kind, 'author', r.author, 'reason', r.reason, 'at', r.created_at) order by r.id)
                           from public.dogcity_citizen_review r where r.citizen = e.id), '[]'::jsonb)) as j
    from public.dogcity_citizen_enrollment e
    where e.campaign_id = p_campaign and e.seq is not null
    order by e.seq limit greatest(1, least(p_limit, 200)) offset greatest(0, p_offset)) x;
$$;

create or replace function public.dogcity_citizen_admin_overview(p_campaign text) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'totals', public.dogcity_citizen_totals(p_campaign),
    'setup', public.dogcity_citizen_setup(p_campaign),
    'pending', (select to_jsonb(public.dogcity_citizen_rules_pending(coalesce(r.config, '{}'::jsonb)))
                from public.dogcity_citizen_campaign c left join public.dogcity_citizen_campaign_rule r on r.campaign_id = c.id and r.version = c.rules_version
                where c.id = p_campaign),
    'contests_open', (select count(*) from public.dogcity_citizen_review r where r.campaign_id = p_campaign and r.kind = 'contest'
                      and not exists (select 1 from public.dogcity_citizen_review a where a.citizen = r.citizen and a.kind = 'contest_reply' and a.id > r.id)),
    'batches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'state', b.state, 'n', b.n, 'network', b.network, 'hash', b.manifest_hash,
                           'approved_by', b.approved_by, 'created_at', b.created_at,
                           'txid', (select t.txid from public.dogcity_citizen_tx_attempt t where t.batch_id = b.id and t.state <> 'replaced' order by t.id desc limit 1),
                           'fee_sats', (select t.fee_sats from public.dogcity_citizen_tx_attempt t where t.batch_id = b.id and t.state <> 'replaced' order by t.id desc limit 1))
                         order by b.created_at desc) from public.dogcity_citizen_payout_batch b where b.campaign_id = p_campaign), '[]'::jsonb),
    'node', (select jsonb_build_object('at', h.at, 'report', h.report) from public.dogcity_citizen_node_health h where h.id = 1),
    'audit', coalesce((select jsonb_agg(to_jsonb(a) order by a.id desc) from (select * from public.dogcity_citizen_audit a where a.campaign_id = p_campaign order by a.id desc limit 40) a), '[]'::jsonb));
$$;

-- As alocações aprovadas que ainda não entraram num lote, na ordem da vaga (o que o serviço privado lê para preparar).
create or replace function public.dogcity_citizen_approved(p_campaign text, p_limit int) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('allocation', a.id, 'slot', a.slot, 'address', a.address, 'amount_dog', a.amount_dog) order by a.slot), '[]'::jsonb)
  from (select * from public.dogcity_citizen_allocation where campaign_id = p_campaign and state = 'approved' order by slot limit greatest(1, least(p_limit, 1000))) a;
$$;

-- ── a campanha e as dez missões (ids estáveis; a configuração é editável enquanto a campanha está em 'draft') ──
insert into public.dogcity_citizen_campaign (id, name, rune_id, rune_name, reward_dog, max_slots, pool_dog)
values ('founding_s01', 'Founding Citizens — Season 01', '840000:3', 'DOG•GO•TO•THE•MOON', 10000, 100, 1000000)
on conflict (id) do nothing;

-- Os parâmetros AINDA NÃO DECIDIDOS ficam em null: a campanha não abre enquanto houver um (dogcity_citizen_rules_pending).
insert into public.dogcity_citizen_campaign_rule (campaign_id, version, config, created_by, note)
select 'founding_s01', 1, '{
  "starts_at": null, "ends_at": null, "terms_version": null,
  "holder": { "required": null, "min_dog": null, "block": null },
  "land": { "accept": null, "snapshot_block": null },
  "licence": { "tiers": null, "registry_version": null },
  "campaign_wallet": { "address": null },
  "fees": { "btc_reserve_sats": null, "max_fee_sats_per_batch": null, "max_fee_rate": null },
  "selection": { "criterion": null },
  "review": { "contest_days": null, "rules_url": null },
  "payout": { "confirmations": null, "postage_sats": null },
  "presence": { "dwell_s": 8, "fresh_s": 20, "max_speed_mps": 95, "max_gap_s": 30 },
  "video": { "min_coverage": 0.97, "max_rate": 1.05, "beat_max_s": 15, "resume_s": 7200, "hidden_counts": false },
  "social": { "min_len": 20, "max_reports": 0 }
}'::jsonb, 'migration:055', 'defaults; every null is a decision still to be made'
where not exists (select 1 from public.dogcity_citizen_campaign_rule where campaign_id = 'founding_s01');
update public.dogcity_citizen_campaign set rules_version = 1 where id = 'founding_s01' and rules_version is null;

-- Zonas em metros do mundo do jogo (x, z, raio). Os vídeos elegíveis (id, versão, duração) entram em config.videos:
-- sem vídeo configurado a missão de vídeo fica BLOQUEADA (não se finge verificação).
insert into public.dogcity_citizen_mission_def (campaign_id, id, ord, kind, config) values
  ('founding_s01', 'bitflow', 1, 'link_out', '{"zone": {"x": -620, "z": 0, "r": 95}, "links": {
      "dex": "https://app.bitflow.finance/trade", "usdcx": "https://app.bitflow.finance/trade?x=usdcx",
      "dca": "https://app.bitflow.finance/trade?tab=dca&x=usdcx&y=sbtc", "pools": "https://app.bitflow.finance/pools",
      "stack_sats": "https://app.bitflow.finance/stack-sats", "docs": "https://docs.bitflow.finance/bitflow-documentation/developers/overview"}}'),
  ('founding_s01', 'kraken_hq', 2, 'video', '{"zone": {"x": 514.74, "z": 500.56, "r": 110}, "place": "cinema", "videos": []}'),
  ('founding_s01', 'xverse', 3, 'interact', '{"zone": {"x": -467.65, "z": -270, "r": 80}, "targets": ["panel"]}'),
  ('founding_s01', 'the_block', 4, 'interact', '{"zone": {"x": 280, "z": 484.97, "r": 32}, "targets": ["content"]}'),
  ('founding_s01', 'vincent_house', 5, 'play_start', '{"zone": {"x": -275, "z": 476.31, "r": 70}, "targets": ["player"]}'),
  ('founding_s01', 'land', 6, 'asset_land', '{}'),
  ('founding_s01', 'licence', 7, 'asset_licence', '{}'),
  ('founding_s01', 'dog_social', 8, 'social_post', '{}'),
  ('founding_s01', 'cathedral', 9, 'interact', '{"zone": {"x": 0, "z": 620, "r": 110}, "targets": ["visit_point"]}'),
  ('founding_s01', 'sphere', 10, 'video', '{"zone": {"x": 0, "z": -620, "r": 90}, "place": "dome", "videos": []}')
on conflict (campaign_id, id) do nothing;

-- Acesso: nada é chamável pela chave pública; só o servidor (service_role). O bloco só age onde os papéis do Supabase existem.
do $$
declare r record;
begin
  if exists (select 1 from pg_roles where rolname = 'anon') and exists (select 1 from pg_roles where rolname = 'service_role') then
    for r in select c.oid::regclass as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'dogcity\_citizen\_%' loop
      execute format('revoke all on table %s from anon, authenticated', r.t);
    end loop;
    for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname like 'dogcity\_citizen\_%' loop
      execute format('revoke all on function %s from public, anon, authenticated', r.f);
      execute format('grant execute on function %s to service_role', r.f);
    end loop;
  end if;
end;
$$;
