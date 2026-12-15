-- Rollback da 064 (o login com o X do DOG Citizen): volta a lista de pendências e a submissão da 055 e apaga as tabelas do X.
-- SÓ antes de a campanha abrir: depois disso o vínculo do X é parte da trilha de quem se qualificou.
-- Depois da 066 este rollback NÃO roda: a 066 já tirou as tabelas e as funções da 064 (o X passou para dogcity_citizen_x) e
-- redefiniu a lista de pendências e a submissão; voltar as da 055 por cima delas quebraria o onboarding.
do $$
begin
  if to_regclass('public.dogcity_citizen_x') is not null then
    raise exception 'dogcity_citizen_x: a 066 ja substituiu a 064; este rollback nao roda depois dela';
  end if;
  if exists (select 1 from public.dogcity_citizen_x_link) then
    raise exception 'dogcity_citizen_x: ha contas do X vinculadas; o rollback nao roda com dados';
  end if;
end;
$$;

drop function if exists public.dogcity_citizen_x_oauth_issue(uuid, text, text, int, int);
drop function if exists public.dogcity_citizen_x_oauth_consume(uuid, text);
drop function if exists public.dogcity_citizen_x_link_set(text, uuid, text, text, timestamptz, int, int);
drop function if exists public.dogcity_citizen_x_of(uuid);
drop table if exists public.dogcity_citizen_x_link;
drop table if exists public.dogcity_citizen_x_oauth;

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
