-- Migration 066: DOG CITIZEN vira o ONBOARDING da cidade (escrita como 063 em 07/12/2026; renumerada porque a 063 da main é
-- outra). NÃO APLICADA. Depende da 055 (citizen), da 042 (dc_points) e da 046 (dogcity_phone_account); se a 064 (o primeiro
-- login com o X) estiver aplicada, esta a substitui (seção 2c).
--
-- REVISÃO DE 14/12 (Bitmax, DogData #153), decisões do fundador: 20.000 DOG x 50 vagas (1.000.000) e X com 90 dias de conta.
--   1. A semente (seção 10) grava a regra nova como a PRÓXIMA versão sempre que a campanha nunca abriu (opened_at nulo) e
--      não tem inscrição, mesmo que a versão em vigor seja do admin (a v2 de 09/12 da produção, com os três limites do X).
--   2. Um X só: o da 064 (dogcity_citizen_x_link, por cidadão, depois da inscrição) sai. O que houver nele vai para
--      dogcity_citizen_x (por conta), as funções e as tabelas da 064 são apagadas e a submissão da 055 volta sem a trava
--      antiga; a trava do X passa a ser só a de dogcity_citizen_submit_onboard (idade da conta, rules.x.min_age_days).
--   3. A função de vincular chama dogcity_citizen_x_bind (não tem mais o nome da tabela da 064).
--   4. O rollback da 064 se recusa a rodar depois desta (ele devolveria funções que a 066 substituiu).
--
-- O QUE MUDA (pedido do Vava, 07/12): virar Citizen = ter um terreno, uma licença e cumprir as missões. Quem se forma ganha
--   1. 10.000 $DOG, pagos À MÃO como os Drops (o fundador envia e cola o txid no painel; nada de lote em Runes obrigatório);
--   2. 500 DC Points, creditados pelo servidor na aprovação, uma vez por carteira (ref 'once:citizen'), fora do teto diário;
--   3. o cargo Citizen no Discord da DOG CITY (o vínculo conta Discord <-> conta do jogo mora aqui; o cargo é dado pelo bot,
--      no servidor do site, lib/citizen/discord.ts).
--
-- POR QUE: a 055 só abria com 17 parâmetros decididos (carteira da campanha, taxas, postagem, confirmações...) porque o único
-- pagamento previsto era o lote em Runes montado no node. Os Drops (059) provaram o caminho simples: registrar quem ganhou
-- "a pagar" e o fundador pagar e gravar o txid. Aqui o modo de pagamento vira regra da campanha:
--   payout.mode = 'manual'  os parâmetros do lote deixam de ser pendência; o recebimento é o endereço da SESSÃO (a carteira
--                           que assinou o login, a mesma que guarda o lote), sem segunda assinatura; o admin marca "pago"
--                           com o txid. A prova de OUTRO endereço (055) continua valendo para quem quiser receber em outro.
--   payout.mode = 'batch'   (ou ausente) tudo como na 055, sem mudança nenhuma.
-- E a aprovação pode ser automática (review.auto_approve = true): a submissão que passou por TODAS as conferências do
-- servidor (terreno e licença agora, todas as missões obrigatórias, endereço livre) e não tem sinal no cadastro é aprovada
-- na mesma transação. Salto de posição e evento fora da zona continuam visíveis no painel: o admin ainda pode rejeitar antes
-- de pagar (approved -> rejected já existe na 055).
--
-- A REGRA NOVA (versão 2 das regras da founding_s01) só é gravada se a campanha nunca abriu E as regras ainda são as da 055
-- (versão 1, criada pela migração). Se alguém já decidiu algo pelo painel, nada é sobrescrito: a migração avisa e segue.
--
-- DEPOIS DE APLICAR (o fundador): CAMPAIGN_ENABLED=true na Vercel e "Open" no /admin/citizen. Sem as 5 chaves do Discord
-- (DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, DISCORD_CITIZEN_ROLE_ID) o botão do Discord
-- some da tela e o resto funciona igual.

begin;

do $$
begin
  if to_regclass('public.dogcity_citizen_campaign') is null then raise exception '066: apply 055 first (dogcity_citizen_*)'; end if;
  if to_regclass('public.dc_points_ledger') is null then raise exception '066: apply 042 first (dc_points_*)'; end if;
end
$$;

-- ── 1. colunas novas ───────────────────────────────────────────────────────────────────────────────────────────
-- o prêmio em DC Points de quem se forma (0 = sem DC). Uma linha por carteira no livro: ref 'once:citizen'.
alter table public.dogcity_citizen_campaign add column if not exists reward_dc integer not null default 500 check (reward_dc between 0 and 5000);

-- o pagamento manual: o txid que o admin colou, quando e quem. Vários cidadãos podem estar na MESMA transação.
alter table public.dogcity_citizen_allocation add column if not exists paid_txid text check (paid_txid is null or paid_txid ~ '^[0-9a-f]{64}$');
alter table public.dogcity_citizen_allocation add column if not exists paid_at timestamptz;
alter table public.dogcity_citizen_allocation add column if not exists paid_by text;
alter table public.dogcity_citizen_allocation add column if not exists approved_at timestamptz;

-- ── 2. o vínculo com o Discord ─────────────────────────────────────────────────────────────────────────────────
-- uma conta do jogo, uma conta do Discord (e vice-versa). O cargo é dado pelo bot (servidor do site); aqui fica o resultado.
create table if not exists public.dogcity_citizen_discord (
  account uuid primary key references public.dogcity_phone_account (id),
  discord_id text not null unique check (discord_id ~ '^[0-9]{15,22}$'),
  discord_name text check (discord_name is null or char_length(discord_name) between 1 and 64),
  linked_at timestamptz not null default now(),
  -- none: o cargo nunca foi dado; granted: o bot deu; failed: a última tentativa falhou (role_error diz por quê)
  role_state text not null default 'none' check (role_state in ('none', 'granted', 'failed')),
  role_at timestamptz,
  role_error text check (role_error is null or char_length(role_error) <= 200),
  attempts integer not null default 0
);
alter table public.dogcity_citizen_discord enable row level security;

-- ── 2b. o vínculo com o X (08/12, o filtro contra conta duplicada) ─────────────────────────────────────────────────
-- uma conta do jogo, uma conta do X, PARA SEMPRE: o x_id é único e o vínculo não troca (trocar liberaria o X antigo para
-- outra carteira). A idade da conta (x_created_at) vem do próprio X na conexão; a regra da campanha (rules.x) decide o mínimo.
create table if not exists public.dogcity_citizen_x (
  account uuid primary key references public.dogcity_phone_account (id),
  x_id text not null unique check (x_id ~ '^[0-9]{1,25}$'),
  x_handle text not null check (x_handle ~ '^[A-Za-z0-9_]{1,15}$'),
  x_created_at timestamptz not null,
  followers integer check (followers is null or followers >= 0),
  linked_at timestamptz not null default now(),
  checked_at timestamptz not null default now()
);
alter table public.dogcity_citizen_x enable row level security;

-- ── 2c. um X só: a 064 sai (14/12) ─────────────────────────────────────────────────────────────────────────────────
-- Na produção a 064 está aplicada com 0 vínculos. Se houver algum, ele passa para a tabela nova pela conta do cidadão (o mesmo
-- X e a mesma conta; um X que já esteja em outra conta fica de fora e vai para a auditoria). Depois as funções e as tabelas
-- da 064 são apagadas: nada no site as chama mais.
do $$
declare n_velho int; n_novo int;
begin
  if to_regclass('public.dogcity_citizen_x_link') is not null then
    select count(*) into n_velho from public.dogcity_citizen_x_link;
    insert into public.dogcity_citizen_x (account, x_id, x_handle, x_created_at, followers, linked_at, checked_at)
      select e.account, l.x_user_id, l.x_username, l.x_created_at, l.followers, l.linked_at, l.linked_at
        from public.dogcity_citizen_x_link l join public.dogcity_citizen_enrollment e on e.id = l.citizen
      on conflict do nothing;
    get diagnostics n_novo = row_count;
    perform public.dogcity_citizen_log('migration:066', 'x_064_retired', null, null, jsonb_build_object('rows', n_velho, 'moved', n_novo));
    if n_velho <> n_novo then raise notice '066: % X links from 064 were not moved (already in use): see the audit', n_velho - n_novo; end if;
  end if;
end
$$;
drop function if exists public.dogcity_citizen_x_oauth_issue(uuid, text, text, int, int);
drop function if exists public.dogcity_citizen_x_oauth_consume(uuid, text);
drop function if exists public.dogcity_citizen_x_link_set(text, uuid, text, text, timestamptz, int, int);
drop function if exists public.dogcity_citizen_x_of(uuid);
drop table if exists public.dogcity_citizen_x_link;
drop table if exists public.dogcity_citizen_x_oauth;

-- ── 3. as regras: o que é pendência depende do modo de pagamento ───────────────────────────────────────────────
-- Modo 'manual': decidem-se os termos, quem pode (saldo, terreno, licença), o critério e o prazo de contestação. As datas são
-- opcionais (sem starts_at a campanha vale desde que abre; sem ends_at, até fechar ou acabar o orçamento) e os parâmetros do
-- lote em Runes não se aplicam. O bloco do snapshot só é pedido se o terreno do registro selado ('snapshot') conta.
-- Outro modo: a lista da 055, igual.
create or replace function public.dogcity_citizen_rules_pending(p_config jsonb) returns text[]
language sql immutable as $$
  with base as (
    select case when coalesce(p_config #>> '{payout,mode}', '') = 'manual'
      then array['terms_version', 'holder.required', 'land.accept', 'licence.tiers', 'selection.criterion', 'review.contest_days']
           || case when coalesce(p_config #> '{land,accept}', '[]'::jsonb) ? 'snapshot' then array['land.snapshot_block'] else '{}'::text[] end
           || case when (p_config #>> '{holder,required}') = 'true' then array['holder.min_dog', 'holder.block'] else '{}'::text[] end
      else array[
        'starts_at', 'ends_at', 'terms_version',
        'holder.required', 'land.accept', 'land.snapshot_block', 'licence.tiers', 'licence.registry_version',
        'campaign_wallet.address', 'fees.btc_reserve_sats', 'fees.max_fee_sats_per_batch', 'fees.max_fee_rate',
        'selection.criterion', 'review.contest_days', 'review.rules_url', 'payout.confirmations', 'payout.postage_sats']
      || case when (p_config #>> '{holder,required}') = 'true' then array['holder.min_dog', 'holder.block'] else '{}'::text[] end
    end as lista
  )
  -- (com saldo mínimo exigido, o mínimo e o bloco viram pendência pelo nome, como em rules.ts; a 055 acusava 'holder.required')
  select coalesce(array_agg(p order by p), '{}'::text[]) from base, unnest(base.lista) as p
  where (p_config #> string_to_array(p, '.')) is null or jsonb_typeof(p_config #> string_to_array(p, '.')) = 'null';
$$;

-- as regras EM VIGOR de uma campanha (ou '{}')
create or replace function public.dogcity_citizen_rules_of(p_campaign text) returns jsonb
language sql stable as $$
  select coalesce((select r.config from public.dogcity_citizen_campaign c
                     join public.dogcity_citizen_campaign_rule r on r.campaign_id = c.id and r.version = c.rules_version
                    where c.id = p_campaign), '{}'::jsonb);
$$;

-- ── 4. DC Points de quem se forma ──────────────────────────────────────────────────────────────────────────────
-- Fora do teto diário de ganho (480): o prêmio do Citizen é um bônus único, não um ganho do dia. A função da 042, igual, com
-- `source <> 'citizen'` na soma.
create or replace function public.dc_points_earned_on(p_wallet text, p_day date) returns integer
language sql stable as $$
  select coalesce(sum(delta), 0)::integer from public.dc_points_ledger
   where wallet = p_wallet and kind = 'earn' and game_day = p_day and source <> 'citizen'
$$;

-- Credita `reward_dc` UMA vez na carteira da conta (kind 'earn', source 'citizen', ref 'once:citizen'). Devolve o que entrou
-- agora (0 se já tinha entrado, se a campanha não dá DC ou se o endereço não é uma carteira de DC válida).
create or replace function public.dogcity_citizen_dc_grant(p_citizen uuid) returns integer
language plpgsql as $$
declare e public.dogcity_citizen_enrollment; c public.dogcity_citizen_campaign; w text; n integer;
begin
  select * into e from public.dogcity_citizen_enrollment where id = p_citizen;
  if not found then return 0; end if;
  select * into c from public.dogcity_citizen_campaign where id = e.campaign_id;
  if coalesce(c.reward_dc, 0) <= 0 then return 0; end if;
  select public.dc_points_norm_wallet(ac.address) into w from public.dogcity_phone_account ac where ac.id = e.account;
  if w is null then w := public.dc_points_norm_wallet(e.login_address); end if;
  if w is null then
    perform public.dogcity_citizen_log('system', 'dc_skipped', e.campaign_id, p_citizen::text, jsonb_build_object('why', 'no_dc_wallet'));
    return 0;
  end if;
  perform public.dc_points_open(w);
  perform set_config('dogcity.dc_points', 'on', true);
  insert into public.dc_points_ledger (wallet, kind, source, ref, requested, delta, note)
    values (w, 'earn', 'citizen', 'once:citizen', c.reward_dc, c.reward_dc, 'DOG Citizen')
    on conflict (wallet, ref) do nothing;
  get diagnostics n = row_count;
  perform set_config('dogcity.dc_points', 'off', true);
  if n > 0 then
    perform public.dogcity_citizen_log('system', 'dc_granted', e.campaign_id, p_citizen::text, jsonb_build_object('dc', c.reward_dc, 'wallet', w));
    return c.reward_dc;
  end if;
  return 0;
end;
$$;

-- o DC que a conta já recebeu como Citizen (0 se nenhum)
create or replace function public.dogcity_citizen_dc_of(p_account uuid) returns integer
language sql stable as $$
  select coalesce((select l.delta from public.dogcity_phone_account ac
                     join public.dc_points_ledger l on l.wallet = public.dc_points_norm_wallet(ac.address) and l.ref = 'once:citizen'
                    where ac.id = p_account), 0);
$$;

-- ── 5. o endereço de recebimento é o da sessão (modo manual) ───────────────────────────────────────────────────
-- A carteira que assinou o login JÁ provou controle do endereço (é a mesma que guarda o lote): no modo manual ela vira o
-- endereço de recebimento sem segunda assinatura. Só preenche o que está vazio; quem provou outro endereço fica com ele.
create or replace function public.dogcity_citizen_payout_session(p_citizen uuid) returns jsonb
language plpgsql as $$
declare e public.dogcity_citizen_enrollment;
begin
  select * into e from public.dogcity_citizen_enrollment where id = p_citizen for update;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  if e.payout_address is not null then return jsonb_build_object('ok', true, 'fresh', false, 'address', e.payout_address); end if;
  if coalesce(public.dogcity_citizen_rules_of(e.campaign_id) #>> '{payout,mode}', '') <> 'manual' then
    return jsonb_build_object('ok', false, 'why', 'not_manual');
  end if;
  if exists (select 1 from public.dogcity_citizen_enrollment x where x.campaign_id = e.campaign_id and x.payout_address = e.login_address and x.id <> e.id) then
    return jsonb_build_object('ok', false, 'why', 'address_in_use');
  end if;
  update public.dogcity_citizen_enrollment set payout_address = e.login_address, updated_at = now() where id = p_citizen;
  perform public.dogcity_citizen_log('citizen:' || p_citizen, 'payout_session', e.campaign_id, p_citizen::text, jsonb_build_object('address', e.login_address));
  return jsonb_build_object('ok', true, 'fresh', true, 'address', e.login_address);
end;
$$;

-- ── 6. aprovação (automática e do admin) ───────────────────────────────────────────────────────────────────────
-- O que acontece na aprovação, venha de onde vier: a hora, o selo Founding Citizen e o DC.
create or replace function public.dogcity_citizen_on_approved(p_alloc uuid) returns integer
language plpgsql as $$
declare a public.dogcity_citizen_allocation; e public.dogcity_citizen_enrollment;
begin
  select * into a from public.dogcity_citizen_allocation where id = p_alloc;
  select * into e from public.dogcity_citizen_enrollment where id = a.citizen;
  update public.dogcity_citizen_allocation set approved_at = coalesce(approved_at, now()) where id = p_alloc;
  insert into public.dogcity_citizen_credential (account, kind, campaign_id) values (e.account, 'founding_citizen_s01', a.campaign_id)
    on conflict (account, kind) do update set revoked_at = null, revoke_reason = null, granted_at = now();
  return public.dogcity_citizen_dc_grant(a.citizen);
end;
$$;

-- Aprova sozinho uma alocação 'reserved' quando a campanha pede (review.auto_approve) e o cadastro não tem sinal.
create or replace function public.dogcity_citizen_auto_approve(p_alloc uuid) returns jsonb
language plpgsql as $$
declare a public.dogcity_citizen_allocation; e public.dogcity_citizen_enrollment; dc integer;
begin
  select * into a from public.dogcity_citizen_allocation where id = p_alloc for update;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  if a.state <> 'reserved' then return jsonb_build_object('ok', false, 'why', 'state', 'state', a.state); end if;
  if coalesce((public.dogcity_citizen_rules_of(a.campaign_id) #>> '{review,auto_approve}')::boolean, false) is not true then
    return jsonb_build_object('ok', false, 'why', 'manual_review');
  end if;
  select * into e from public.dogcity_citizen_enrollment where id = a.citizen for update;
  if jsonb_array_length(coalesce(e.flags, '[]'::jsonb)) > 0 then return jsonb_build_object('ok', false, 'why', 'flagged'); end if;
  if a.address is distinct from e.payout_address then return jsonb_build_object('ok', false, 'why', 'address_changed'); end if;
  update public.dogcity_citizen_allocation set state = 'approved' where id = p_alloc;
  insert into public.dogcity_citizen_review (campaign_id, citizen, kind, author, reason, evidence)
    values (a.campaign_id, a.citizen, 'approve', 'system', 'Automatic approval: land, licence and every required mission verified by the server.',
            jsonb_build_object('allocation', a.id, 'slot', a.slot, 'from', 'reserved', 'to', 'approved'));
  dc := public.dogcity_citizen_on_approved(p_alloc);
  perform public.dogcity_citizen_log('system', 'alloc_auto_approved', a.campaign_id, a.id::text, jsonb_build_object('slot', a.slot, 'dc', dc));
  return jsonb_build_object('ok', true, 'dc', dc);
end;
$$;

-- A submissão da 055 sem a trava da 064 (que procurava o vínculo antigo): o X agora é conferido em submit_onboard, abaixo.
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

-- A submissão do onboarding: a da 055 (conferências, ordem, vaga) e, na mesma transação, a aprovação automática.
create or replace function public.dogcity_citizen_submit_onboard(p_citizen uuid, p_land text, p_licence text) returns jsonb
language plpgsql as $$
declare r jsonb; a uuid; x jsonb;
begin
  if exists (
    select 1 from public.dogcity_citizen_enrollment e
     where e.id = p_citizen and e.seq is null
       and coalesce((public.dogcity_citizen_rules_of(e.campaign_id) #>> '{x,required}')::boolean, false)
       and not exists (
         select 1 from public.dogcity_citizen_x x where x.account = e.account
           and x.x_created_at <= now() - make_interval(days => coalesce((public.dogcity_citizen_rules_of(e.campaign_id) #>> '{x,min_age_days}')::int, 90))
       )
  ) then return jsonb_build_object('ok', false, 'why', 'x_not_linked'); end if;
  r := public.dogcity_citizen_submit(p_citizen, p_land, p_licence);
  if (r ->> 'ok')::boolean and (r ->> 'fresh')::boolean then
    insert into public.dogcity_citizen_submission_asset (citizen, land_asset, licence_asset)
      values (p_citizen, p_land, p_licence) on conflict (citizen) do nothing;
  end if;
  if (r ->> 'ok')::boolean and r ->> 'state' = 'submitted' then
    select id into a from public.dogcity_citizen_allocation where citizen = p_citizen and state = 'reserved';
    if a is not null then
      x := public.dogcity_citizen_auto_approve(a);
      r := r || jsonb_build_object('approved', coalesce((x ->> 'ok')::boolean, false), 'dc', coalesce((x ->> 'dc')::int, 0));
    end if;
  end if;
  return r;
end;
$$;

-- A revisão do admin (a da 055, igual), com a aprovação passando por dogcity_citizen_on_approved (hora, selo e DC).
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
  if p_to = 'approved' and a.address is distinct from e.payout_address then return jsonb_build_object('ok', false, 'why', 'address_changed'); end if;
  update public.dogcity_citizen_allocation set state = p_to where id = p_alloc;
  tipo := case p_to when 'reviewed' then (case when a.state = 'approved' then 'unapprove' else 'review' end)
                    when 'approved' then 'approve' when 'rejected' then 'reject' else 'note' end;
  insert into public.dogcity_citizen_review (campaign_id, citizen, kind, author, reason, evidence)
    values (a.campaign_id, a.citizen, tipo, 'admin:' || p_admin, p_reason, jsonb_build_object('allocation', a.id, 'slot', a.slot, 'from', a.state, 'to', p_to));
  if p_to = 'approved' then
    perform public.dogcity_citizen_on_approved(p_alloc);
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

-- Mais vagas (e o orçamento junto): promove a lista de espera em ordem e aprova sozinho quem pode.
create or replace function public.dogcity_citizen_capacity(p_campaign text, p_slots int, p_pool bigint, p_admin text) returns jsonb
language plpgsql as $$
declare c public.dogcity_citizen_campaign; subiu jsonb; s jsonb; aprovados int := 0; x jsonb;
begin
  select * into c from public.dogcity_citizen_campaign where id = p_campaign for update;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  if p_slots is null or p_pool is null or p_slots < 1 or p_slots > 1000 or p_slots < c.max_slots or p_pool < c.pool_dog or c.reward_dog * p_slots > p_pool then
    return jsonb_build_object('ok', false, 'why', 'invalid', 'max_slots', c.max_slots, 'pool_dog', c.pool_dog, 'reward_dog', c.reward_dog);
  end if;
  update public.dogcity_citizen_campaign set max_slots = p_slots, pool_dog = p_pool, updated_at = now() where id = p_campaign;
  subiu := public.dogcity_citizen_promote(p_campaign);
  for s in select * from jsonb_array_elements(subiu) loop
    x := public.dogcity_citizen_auto_approve((select id from public.dogcity_citizen_allocation where campaign_id = p_campaign and citizen = (s ->> 'citizen')::uuid));
    if (x ->> 'ok')::boolean then aprovados := aprovados + 1; end if;
  end loop;
  perform public.dogcity_citizen_log('admin:' || p_admin, 'capacity', p_campaign, null,
    jsonb_build_object('from', jsonb_build_object('slots', c.max_slots, 'pool', c.pool_dog), 'to', jsonb_build_object('slots', p_slots, 'pool', p_pool), 'promoted', subiu, 'approved', aprovados));
  return jsonb_build_object('ok', true, 'promoted', jsonb_array_length(subiu), 'approved', aprovados);
end;
$$;

-- ── 7. pagamento manual (como os Drops) ────────────────────────────────────────────────────────────────────────
-- O admin enviou os 10.000 DOG da carteira dele e cola o txid: a alocação aprovada vira 'confirmed' com o txid. Corrigir um
-- txid colado errado pede motivo. Alocação que entrou num lote em Runes não é paga por aqui (e vice-versa: o lote só pega
-- 'approved', e esta passa a 'confirmed').
create or replace function public.dogcity_citizen_paid_manual(p_alloc uuid, p_txid text, p_admin text, p_reason text) returns jsonb
language plpgsql as $$
declare a public.dogcity_citizen_allocation; camp text; tx text := lower(btrim(coalesce(p_txid, '')));
begin
  if tx !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok', false, 'why', 'invalid_txid'); end if;
  select campaign_id into camp from public.dogcity_citizen_allocation where id = p_alloc;
  if camp is null then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  perform 1 from public.dogcity_citizen_campaign where id = camp for update;
  select * into a from public.dogcity_citizen_allocation where id = p_alloc for update;
  if coalesce(public.dogcity_citizen_rules_of(camp) #>> '{payout,mode}', '') <> 'manual' then return jsonb_build_object('ok', false, 'why', 'not_manual'); end if;
  if a.state = 'confirmed' and a.paid_txid is not null then
    if p_reason is null or char_length(btrim(p_reason)) < 3 then return jsonb_build_object('ok', false, 'why', 'reason_required'); end if;
    update public.dogcity_citizen_allocation set paid_txid = tx, paid_at = now(), paid_by = p_admin where id = p_alloc;
    insert into public.dogcity_citizen_review (campaign_id, citizen, kind, author, reason, evidence)
      values (camp, a.citizen, 'note', 'admin:' || p_admin, p_reason, jsonb_build_object('allocation', a.id, 'txid_from', a.paid_txid, 'txid_to', tx));
    perform public.dogcity_citizen_log('admin:' || p_admin, 'paid_fix', camp, a.id::text, jsonb_build_object('from', a.paid_txid, 'to', tx, 'reason', p_reason));
    return jsonb_build_object('ok', true, 'state', 'confirmed', 'txid', tx, 'fixed', true);
  end if;
  if a.state <> 'approved' then return jsonb_build_object('ok', false, 'why', 'bad_state', 'state', a.state); end if;
  if exists (select 1 from public.dogcity_citizen_payout_item i where i.allocation = a.id and i.active) then
    return jsonb_build_object('ok', false, 'why', 'in_batch');
  end if;
  update public.dogcity_citizen_allocation set state = 'confirmed', paid_txid = tx, paid_at = now(), paid_by = p_admin where id = p_alloc;
  insert into public.dogcity_citizen_review (campaign_id, citizen, kind, author, reason, evidence)
    values (camp, a.citizen, 'note', 'admin:' || p_admin, 'Paid manually: ' || a.amount_dog || ' DOG, txid ' || tx || '.',
            jsonb_build_object('allocation', a.id, 'txid', tx, 'note', p_reason));
  perform public.dogcity_citizen_log('admin:' || p_admin, 'paid_manual', camp, a.id::text, jsonb_build_object('txid', tx, 'amount_dog', a.amount_dog, 'address', a.address));
  return jsonb_build_object('ok', true, 'state', 'confirmed', 'txid', tx);
end;
$$;

-- A fila "a pagar" do painel (aprovados fora de lote, na ordem da aprovação) e os últimos pagos à mão.
create or replace function public.dogcity_citizen_to_pay(p_campaign text) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'to_pay', coalesce((select jsonb_agg(x.j order by x.ord, x.slot) from (
        select coalesce(a.approved_at, a.updated_at) as ord, a.slot, jsonb_build_object(
          'allocation', a.id, 'slot', a.slot, 'amount_dog', a.amount_dog, 'address', a.address, 'approved_at', a.approved_at,
          'handle', (select pr.handle from public.dogcity_citizen_enrollment e join public.dogcity_phone_account ac on ac.id = e.account
                       join public.dogcity_profiles pr on pr.address = ac.address where e.id = a.citizen),
          'land', a.land_asset, 'licence', a.licence_asset,
          'x_handle', (select x.x_handle from public.dogcity_citizen_enrollment e join public.dogcity_citizen_x x on x.account = e.account where e.id = a.citizen)) as j
        from public.dogcity_citizen_allocation a
        where a.campaign_id = p_campaign and a.state = 'approved'
          and not exists (select 1 from public.dogcity_citizen_payout_item i where i.allocation = a.id and i.active)) x), '[]'::jsonb),
    'paid', coalesce((select jsonb_agg(x.j order by x.paid_at desc) from (
        select a.paid_at, jsonb_build_object('allocation', a.id, 'slot', a.slot, 'amount_dog', a.amount_dog, 'address', a.address,
          'txid', a.paid_txid, 'paid_at', a.paid_at, 'paid_by', a.paid_by,
          'handle', (select pr.handle from public.dogcity_citizen_enrollment e join public.dogcity_phone_account ac on ac.id = e.account
                       join public.dogcity_profiles pr on pr.address = ac.address where e.id = a.citizen)) as j
        from public.dogcity_citizen_allocation a
        where a.campaign_id = p_campaign and a.paid_txid is not null
        order by a.paid_at desc limit 50) x), '[]'::jsonb));
$$;

-- ── 8. Discord ─────────────────────────────────────────────────────────────────────────────────────────────────
-- vincula (ou troca) o Discord da conta. Um Discord serve a UMA conta: o de outra conta responde 'discord_in_use'.
create or replace function public.dogcity_citizen_discord_link(p_account uuid, p_discord_id text, p_name text) returns jsonb
language plpgsql as $$
declare antes public.dogcity_citizen_discord; nome text := nullif(left(btrim(coalesce(p_name, '')), 64), '');
begin
  if p_discord_id is null or p_discord_id !~ '^[0-9]{15,22}$' then return jsonb_build_object('ok', false, 'why', 'invalid'); end if;
  if not exists (select 1 from public.dogcity_phone_account where id = p_account) then return jsonb_build_object('ok', false, 'why', 'not_found'); end if;
  if exists (select 1 from public.dogcity_citizen_discord where discord_id = p_discord_id and account <> p_account) then
    return jsonb_build_object('ok', false, 'why', 'discord_in_use');
  end if;
  select * into antes from public.dogcity_citizen_discord where account = p_account for update;
  begin
    insert into public.dogcity_citizen_discord (account, discord_id, discord_name) values (p_account, p_discord_id, nome)
      on conflict (account) do update
        set discord_name = excluded.discord_name,
            discord_id = excluded.discord_id,
            linked_at = case when dogcity_citizen_discord.discord_id = excluded.discord_id then dogcity_citizen_discord.linked_at else now() end,
            role_state = case when dogcity_citizen_discord.discord_id = excluded.discord_id then dogcity_citizen_discord.role_state else 'none' end,
            role_at = case when dogcity_citizen_discord.discord_id = excluded.discord_id then dogcity_citizen_discord.role_at else null end,
            role_error = case when dogcity_citizen_discord.discord_id = excluded.discord_id then dogcity_citizen_discord.role_error else null end;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'why', 'discord_in_use');
  end;
  if antes.account is null or antes.discord_id <> p_discord_id then
    perform public.dogcity_citizen_log('account:' || p_account, 'discord_link', null, p_account::text,
      jsonb_build_object('discord', p_discord_id, 'previous', antes.discord_id));
  end if;
  return public.dogcity_citizen_discord_of(p_account) || jsonb_build_object('ok', true);
end;
$$;

-- o vínculo da conta e se o cargo é devido (selo Founding Citizen vivo)
create or replace function public.dogcity_citizen_discord_of(p_account uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'linked', d.account is not null, 'discord_id', d.discord_id, 'name', d.discord_name, 'role_state', coalesce(d.role_state, 'none'),
    'role_at', d.role_at, 'role_error', d.role_error,
    'due', exists (select 1 from public.dogcity_citizen_credential k where k.account = p_account and k.kind = 'founding_citizen_s01' and k.revoked_at is null))
  from (select p_account as a) q left join public.dogcity_citizen_discord d on d.account = q.a;
$$;

-- o resultado da tentativa do bot
create or replace function public.dogcity_citizen_discord_role(p_account uuid, p_ok boolean, p_error text) returns jsonb
language plpgsql as $$
begin
  update public.dogcity_citizen_discord
     set role_state = case when p_ok then 'granted' else 'failed' end, role_at = now(), attempts = attempts + 1,
         role_error = case when p_ok then null else left(coalesce(p_error, 'failed'), 200) end
   where account = p_account;
  if not found then return jsonb_build_object('ok', false, 'why', 'not_linked'); end if;
  perform public.dogcity_citizen_log('system', case when p_ok then 'discord_role_granted' else 'discord_role_failed' end, null, p_account::text,
    jsonb_build_object('error', p_error));
  return jsonb_build_object('ok', true);
end;
$$;

-- vincula o X da conta. Um X serve a UMA conta ('x_in_use'); a conta que já tem outro X não troca ('x_already_linked');
-- o mesmo X de novo só atualiza o @ e os números.
create or replace function public.dogcity_citizen_x_bind(p_account uuid, p_x_id text, p_handle text, p_created_at timestamptz, p_followers integer) returns jsonb
language plpgsql as $$
declare antes public.dogcity_citizen_x;
begin
  if p_x_id is null or p_x_id !~ '^[0-9]{1,25}$' or p_handle is null or p_handle !~ '^[A-Za-z0-9_]{1,15}$' or p_created_at is null then
    return jsonb_build_object('ok', false, 'why', 'invalid');
  end if;
  if not exists (select 1 from public.dogcity_phone_account where id = p_account) then return jsonb_build_object('ok', false, 'why', 'no_account'); end if;
  if exists (select 1 from public.dogcity_citizen_x where x_id = p_x_id and account <> p_account) then
    return jsonb_build_object('ok', false, 'why', 'x_in_use');
  end if;
  select * into antes from public.dogcity_citizen_x where account = p_account for update;
  if antes.account is not null and antes.x_id <> p_x_id then
    return jsonb_build_object('ok', false, 'why', 'x_already_linked', 'handle', antes.x_handle);
  end if;
  begin
    insert into public.dogcity_citizen_x (account, x_id, x_handle, x_created_at, followers) values (p_account, p_x_id, p_handle, p_created_at, p_followers)
      on conflict (account) do update set x_handle = excluded.x_handle, x_created_at = excluded.x_created_at, followers = excluded.followers, checked_at = now();
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'why', 'x_in_use');
  end;
  if antes.account is null then
    perform public.dogcity_citizen_log('account:' || p_account, 'x_link', null, p_account::text, jsonb_build_object('x', p_x_id, 'handle', p_handle));
  end if;
  return public.dogcity_citizen_onboard_x_of(p_account) || jsonb_build_object('ok', true);
end
$$;

create or replace function public.dogcity_citizen_onboard_x_of(p_account uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object('linked', x.account is not null, 'x_id', x.x_id, 'handle', x.x_handle, 'created_at', x.x_created_at,
    'age_days', case when x.account is null then null else floor(extract(epoch from (now() - x.x_created_at)) / 86400)::int end)
  from (select p_account as a) q left join public.dogcity_citizen_x x on x.account = q.a;
$$;

-- quem tem o cargo devido e ainda não tem (para o painel tentar de novo)
create or replace function public.dogcity_citizen_discord_due(p_limit int) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('account', d.account, 'discord_id', d.discord_id, 'name', d.discord_name, 'role_state', d.role_state, 'role_error', d.role_error)), '[]'::jsonb)
  from (select * from public.dogcity_citizen_discord d
         where d.role_state <> 'granted'
           and exists (select 1 from public.dogcity_citizen_credential k where k.account = d.account and k.kind = 'founding_citizen_s01' and k.revoked_at is null)
         order by d.linked_at limit greatest(1, least(p_limit, 200))) d;
$$;

-- ── 9. o estado do cidadão (o da 055 + txid do pagamento manual, hora da aprovação, DC e Discord) ──────────────
create or replace function public.dogcity_citizen_state(p_citizen uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'citizen', e.id, 'state', e.state, 'seq', e.seq, 'submitted_at', e.submitted_at, 'terms_version', e.terms_version, 'enrolled_at', e.created_at,
    'payout_address', e.payout_address, 'flags', e.flags,
    'done', coalesce((select jsonb_object_agg(p.mission, p.done_at) from public.dogcity_citizen_mission_progress p where p.citizen = e.id and p.state = 'done'), '{}'::jsonb),
    'allocation', (select jsonb_build_object('id', a.id, 'slot', a.slot, 'state', a.state, 'amount_dog', a.amount_dog, 'address', a.address,
        'approved_at', a.approved_at, 'paid_at', a.paid_at, 'manual', a.paid_txid is not null,
        'txid', coalesce(a.paid_txid, (select t.txid from public.dogcity_citizen_payout_item i join public.dogcity_citizen_tx_attempt t on t.batch_id = i.batch_id
                 where i.allocation = a.id and i.active and t.state in ('broadcast', 'confirmed') order by t.id desc limit 1)),
        'confirmations', (select t.confirmations from public.dogcity_citizen_payout_item i join public.dogcity_citizen_tx_attempt t on t.batch_id = i.batch_id
                 where i.allocation = a.id and i.active and t.state in ('broadcast', 'confirmed') order by t.id desc limit 1))
      from public.dogcity_citizen_allocation a where a.campaign_id = e.campaign_id and a.citizen = e.id),
    'credentials', coalesce((select jsonb_agg(jsonb_build_object('kind', k.kind, 'granted_at', k.granted_at) order by k.id)
                             from public.dogcity_citizen_credential k where k.account = e.account and k.revoked_at is null), '[]'::jsonb),
    'dc', public.dogcity_citizen_dc_of(e.account),
    'discord', public.dogcity_citizen_discord_of(e.account) - 'discord_id',
    'notes', coalesce((select jsonb_agg(jsonb_build_object('kind', r.kind, 'reason', r.reason, 'at', r.created_at, 'mine', r.author = 'citizen') order by r.id)
                       from (select * from public.dogcity_citizen_review r where r.citizen = e.id and r.kind in ('reject', 'contest', 'contest_reply', 'flag') order by r.id desc limit 12) r), '[]'::jsonb))
  from public.dogcity_citizen_enrollment e where e.id = p_citizen;
$$;

-- os totais públicos da 055 + o prêmio em DC
create or replace function public.dogcity_citizen_totals(p_campaign text) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'state', c.state, 'reward_dog', c.reward_dog, 'reward_dc', c.reward_dc, 'max_slots', c.max_slots, 'pool_dog', c.pool_dog,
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

-- ── 10. a founding_s01 vira o onboarding ───────────────────────────────────────────────────────────────────────
-- A regra nova entra como a PRÓXIMA versão se a campanha nunca abriu (opened_at nulo) e não tem nenhuma inscrição, venha a
-- versão em vigor da 055 (v1, banco novo) ou do admin (a v2 de 09/12 da produção, com created_before, 20 seguidores e 50
-- posts). Aberta, ou com alguém inscrito, nada é sobrescrito: a migração avisa e segue. Rodar de novo não grava outra versão.
do $$
declare c public.dogcity_citizen_campaign; r public.dogcity_citizen_campaign_rule; v int; inscritos int;
begin
  select * into c from public.dogcity_citizen_campaign where id = 'founding_s01' for update;
  if not found then raise notice '066: founding_s01 not found, nothing seeded'; return; end if;
  select * into r from public.dogcity_citizen_campaign_rule where campaign_id = c.id and version = c.rules_version;
  select count(*) into inscritos from public.dogcity_citizen_enrollment where campaign_id = c.id;
  if r.created_by = 'migration:066' then
    raise notice '066: founding_s01 already on the 066 rules (version %): nothing to do', c.rules_version;
    return;
  end if;
  if c.opened_at is not null or inscritos > 0 then
    raise notice '066: founding_s01 already opened (%) or has % enrollments: rules left untouched (version %)', c.opened_at, inscritos, c.rules_version;
    return;
  end if;
  select coalesce(max(version), 0) + 1 into v from public.dogcity_citizen_campaign_rule where campaign_id = c.id;
  insert into public.dogcity_citizen_campaign_rule (campaign_id, version, config, created_by, note)
  values (c.id, v, '{
    "starts_at": null, "ends_at": null, "terms_version": "citizen-2026-12",
    "holder": { "required": false, "min_dog": null, "block": null },
    "land": { "accept": ["mint", "snapshot"], "snapshot_block": 840000 },
    "licence": { "tiers": ["personal", "commercial", "patron"], "registry_version": "lot-licence-037" },
    "campaign_wallet": { "address": null },
    "fees": { "btc_reserve_sats": null, "max_fee_sats_per_batch": null, "max_fee_rate": null },
    "selection": { "criterion": "first_come" },
    "review": { "contest_days": 7, "rules_url": null, "auto_approve": true },
    "payout": { "mode": "manual", "confirmations": null, "postage_sats": null },
    "presence": { "dwell_s": 8, "fresh_s": 20, "max_speed_mps": 95, "max_gap_s": 30 },
    "video": { "min_coverage": 0.97, "max_rate": 1.05, "beat_max_s": 15, "resume_s": 7200, "hidden_counts": false },
    "social": { "min_len": 20, "max_reports": 0 },
    "x": { "required": true, "min_age_days": 90 }
  }'::jsonb, 'migration:066',
  'onboarding (founder, 14/12): 20,000 DOG x 50 slots, X account at least 90 days old, manual payout like the Drops, automatic approval, 500 DC');
  -- o check reward_dog * max_slots <= pool_dog da 055 fecha certinho em 1.000.000 (antes 100 x 10.000)
  update public.dogcity_citizen_campaign set rules_version = v, name = 'Founding Citizens · Season 01', reward_dog = 20000, max_slots = 50, pool_dog = 1000000, updated_at = now() where id = c.id;
  -- os dois vídeos que o jogo já serve (sem vídeo configurado a missão ficava bloqueada e a campanha não abria)
  update public.dogcity_citizen_mission_def set config = jsonb_set(config, '{videos}', '[{"id": "kraken_dog_home", "version": 1, "duration_s": 52.8}]'::jsonb), version = version + 1
   where campaign_id = c.id and id = 'kraken_hq' and jsonb_array_length(coalesce(config -> 'videos', '[]'::jsonb)) = 0;
  update public.dogcity_citizen_mission_def set config = jsonb_set(config, '{videos}', '[{"id": "dog_army", "version": 1, "duration_s": 48.3}]'::jsonb), version = version + 1
   where campaign_id = c.id and id = 'sphere' and jsonb_array_length(coalesce(config -> 'videos', '[]'::jsonb)) = 0;
  -- quatro visitas novas (07/12, "visitar mais lugares"), com a mesma regra da Catedral: o ponto de visita na porta de cada
  -- lugar (vista.jogador do catalogo do jogo) e a permanencia conferida aqui, pelo rastro na zona
  insert into public.dogcity_citizen_mission_def (campaign_id, id, ord, kind, config) values
    (c.id, 'satoshi_plaza', 11, 'interact', '{"zone": {"x": 0, "z": 40, "r": 120}, "targets": ["visit_point"]}'),
    (c.id, 'ord_museum', 12, 'interact', '{"zone": {"x": 467.65, "z": -270, "r": 70}, "targets": ["visit_point"]}'),
    (c.id, 'casino_palace', 13, 'interact', '{"zone": {"x": 304.06, "z": 304.06, "r": 90}, "targets": ["visit_point"]}'),
    (c.id, 'goal_arena', 14, 'interact', '{"zone": {"x": 3067.78, "z": 822.01, "r": 150}, "targets": ["visit_point"]}')
  on conflict (campaign_id, id) do nothing;
  perform public.dogcity_citizen_log('migration:066', 'rules_set', c.id, v::text, jsonb_build_object('from_version', c.rules_version,
    'from_created_by', r.created_by, 'pending', to_jsonb(public.dogcity_citizen_rules_pending(
    (select config from public.dogcity_citizen_campaign_rule where campaign_id = c.id and version = v)))));
end
$$;

-- ── acesso: como na 055, só o servidor (service_role) ──────────────────────────────────────────────────────────
do $$
declare r record;
begin
  if exists (select 1 from pg_roles where rolname = 'anon') and exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on table public.dogcity_citizen_discord from anon, authenticated';
    execute 'revoke all on table public.dogcity_citizen_x from anon, authenticated';
    for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname like 'dogcity\_citizen\_%' loop
      execute format('revoke all on function %s from public, anon, authenticated', r.f);
      execute format('grant execute on function %s to service_role', r.f);
    end loop;
  end if;
end
$$;

commit;
