-- Migration 053: Ambassador points, o contador único do programa de embaixadores (29/11/2026). NÃO APLICADA: o fundador cola no
-- SQL Editor. Depende da 042 (livro dc_points_*), 043 (lot_referral_*), 050 (dc_points_board), 051 (bônus; lot_referral_credit) e
-- 052 (colunas note e granted_by de lot_referral_items; esta migração também as garante, com `if not exists`).
--
-- O QUE FAZ
--   1. ambassador_points_rows(período) e ambassador_points(carteira): o contador. Soma (a) o lado DONO da indicação (kind referral,
--      source referral, ref ...:owner), (b) o bônus único do operador (source bonus), (c) o check-in (earn/checkin, que já se
--      limita sozinho a 10 por dia, ou 60 no 7o dia da sequência) e (d) primeiros passos e missões (earn/tutorial e earn/missao,
--      no máximo 40 por dia de jogo por carteira). NÃO contam: mercado (venda, pesca, madeira, minério, caça, cavalo, turno),
--      pontos herdados (migration), o lado "indicado" (referral:...:guest, os 250 de boas-vindas) e gastos.
--   2. ambassador_items_sync(carteira opcional): só INCLUI em lot_referral_items (granted_by 'points') quem chegou aos marcos
--      2.100 (quad), 5.000 (jet) e 12.500 (m4), com `on conflict do nothing`. Nunca remove nem troca item; ponto não é gasto.
--      Sem argumento (ou null) varre todas as carteiras: é o que o robô /api/cron/lot-referrals chama ao fim de cada giro.
--   3. lot_referral_credit: igual à da 051, sem o ramo antigo de 3/10/25 lotes; no lugar, chama a sync da carteira do dono.
--   4. dc_points_board: o quadro 'ambassador' passa a somar o contador do programa; 'total' e 'login' ficam iguais à 050.
--   Os marcos moram aqui e em lib/lot-referral/rules.ts (AMBASSADOR_ITEM_MARKS): trocar um exige mudar os dois (o quad pode ir a 2.500).
--
-- COMO CONFERIR DEPOIS DE APLICADA (só SELECT; números do banco em 28/11/2026, sobem com o check-in):
--   select p.handle, public.ambassador_points(p.address) from public.dogcity_profiles p where p.handle in ('jdog','monktoshi','yibo');
--     -> jdog 3230 (ou pouco mais: o check-in do dia soma), monktoshi 2050, yibo 1530 (os três sem os 250 do lado indicado)
--   select public.ambassador_items_sync();   -- cria o quad só para quem passa de 2.100 e ainda não tem (o @jdog já tem o dele, 'already')
--   select * from public.lot_referral_items order by unlocked_at;   -- jdog quad (operator); monktoshi (2050) e yibo (1530) SEM quad
--   select public.dc_points_ranking('ambassador', 'all', 5, null); -- o mesmo contador, em ordem
--
-- COMO DESFAZER: recriar dc_points_board com o texto da 050 e lot_referral_credit com o texto da 051 (os dois arquivos estão no
-- repositório), e soltar as quatro funções novas (ambassador_points_rows, ambassador_points, ambassador_items_sync). Itens já
-- destravados por pontos ficam (só-inclusão); para tirá-los, o operador apaga as linhas com granted_by = 'points' na mão.

begin;

alter table public.lot_referral_items add column if not exists note text;
alter table public.lot_referral_items add column if not exists granted_by text;

-- ── o contador: uma linha por carteira, com a hora em que chegou lá (desempate do ranking) ─────────────────────
create or replace function public.ambassador_points_rows(p_period text)
returns table (wallet text, pts bigint, at timestamptz)
language sql stable as $$
  with src as (
    select l.wallet, l.game_day, l.delta, l.created_at,
           case
             when l.kind = 'referral' and l.source = 'referral' and l.ref like '%:owner' then 'owner'
             when l.kind = 'referral' and l.source = 'bonus' then 'bonus'
             when l.kind = 'earn' and l.source = 'checkin' then 'checkin'
             when l.kind = 'earn' and l.source in ('tutorial', 'missao') then 'game'
           end as grp
      from public.dc_points_ledger l
     where l.delta > 0
       and (p_period = 'all' or l.game_day >= public.dc_points_today() - 6)
  ),
  game as (  -- primeiros passos e missões: no máximo 40 por dia de jogo por carteira
    select s.wallet, least(sum(s.delta), 40)::bigint as pts, max(s.created_at) as at
      from src s where s.grp = 'game' group by s.wallet, s.game_day
  ),
  other as (
    select s.wallet, sum(s.delta)::bigint as pts, max(s.created_at) as at
      from src s where s.grp in ('owner', 'bonus', 'checkin') group by s.wallet
  )
  select u.wallet, sum(u.pts)::bigint, max(u.at)
    from (select * from game union all select * from other) u
   group by u.wallet
  having sum(u.pts) > 0
$$;

create or replace function public.ambassador_points(p_wallet text)
returns bigint
language sql stable as $$
  select coalesce((select r.pts from public.ambassador_points_rows('all') r where r.wallet = public.dc_points_norm_wallet(p_wallet)), 0)::bigint
$$;

-- ── a sync de itens: só inclusão ───────────────────────────────────────────────────────────────────────────────
-- Devolve { unlocked: <quantos itens novos> }. p_wallet nulo = todas as carteiras. Carteira sem handle não destrava
-- (o mesmo critério de quem acumula ponto).
create or replace function public.ambassador_items_sync(p_wallet text default null)
returns jsonb
language plpgsql as $$
declare
  v_wallet text := case when p_wallet is null then null else public.dc_points_norm_wallet(p_wallet) end;
  v_n integer;
begin
  if p_wallet is not null and v_wallet is null then raise exception 'ambassador_items_sync: bad wallet'; end if;
  with pts as (
    select r.wallet, r.pts from public.ambassador_points_rows('all') r
     where (v_wallet is null or r.wallet = v_wallet)
  ),
  ins as (
    insert into public.lot_referral_items (wallet, item, lots_at_unlock, order_id, note, granted_by)
      select p.wallet, t.item,
             greatest(1, (select count(*)::integer from public.lot_referral_rewards w where w.wallet = p.wallet and w.side = 'owner' and w.status = 'credited')),
             null, 'Unlocked at ' || p.pts || ' Ambassador points', 'points'
        from pts p
        join (values ('quad', 2100), ('jet', 5000), ('m4', 12500)) as t(item, need) on p.pts >= t.need
       where public.dc_points_has_handle(p.wallet)
    on conflict (wallet, item) do nothing
    returning 1
  )
  select count(*)::integer into v_n from ins;
  return jsonb_build_object('unlocked', v_n);
end;
$$;

-- ── lot_referral_credit: a da 051, sem o ramo de lotes; o desbloqueio vem da sync ──────────────────────────────
create or replace function public.lot_referral_credit(
  p_order uuid,
  p_side text,
  p_wallet text,
  p_amount integer,
  p_lot text,
  p_referrer_lot text,
  p_referrer_handle text,
  p_referrer_wallet text,
  p_guest_wallet text,
  p_same_block boolean,
  p_indexed_block integer,
  p_indexed_at timestamptz,
  p_daily_cap integer default 5000
) returns jsonb
language plpgsql as $$
declare
  v_day date := public.dc_points_today();
  v_bal integer;
  v_done record;
  v_today integer;
  v_credit integer;
  v_ledger bigint;
  v_after integer;
  v_ref text;
  v_ref_handle text;
begin
  if p_side not in ('owner', 'guest') then raise exception 'lot_referral_credit: bad side'; end if;
  if p_referrer_lot is null and p_referrer_handle is null then raise exception 'lot_referral_credit: no referrer'; end if;
  if p_amount is null or p_amount < 1 or p_amount > 1000 then raise exception 'lot_referral_credit: bad amount'; end if;
  if p_daily_cap is null or p_daily_cap < 1 or p_daily_cap > 5000 then raise exception 'lot_referral_credit: bad cap'; end if;
  v_bal := public.dc_points_open(p_wallet);  -- trava a carteira e garante a linha dela
  select * into v_done from public.lot_referral_rewards where order_id = p_order and side = p_side;
  if found then
    return jsonb_build_object('status', 'duplicate', 'credited', v_done.credited, 'balance', v_bal);
  end if;
  if p_side = 'guest' and exists (select 1 from public.lot_referral_rewards where wallet = p_wallet and side = 'guest' and status = 'credited') then
    insert into public.lot_referral_rewards (order_id, side, status, lot_id, referrer_lot, referrer_handle, wallet, guest_wallet, same_block, amount, indexed_block, indexed_at, game_day, reason)
      values (p_order, p_side, 'guest_taken', p_lot, p_referrer_lot, p_referrer_handle, p_wallet, p_guest_wallet, p_same_block, p_amount, p_indexed_block, p_indexed_at, v_day, 'welcome already paid');
    return jsonb_build_object('status', 'guest_taken', 'credited', 0, 'balance', v_bal);
  end if;
  if not public.dc_points_has_handle(p_wallet) then
    return jsonb_build_object('status', 'no_handle');
  end if;
  select coalesce(sum(delta), 0)::integer into v_today from public.dc_points_ledger
   where wallet = p_wallet and kind = 'referral' and source <> 'bonus' and game_day = v_day;
  if v_today + p_amount > p_daily_cap then
    insert into public.lot_referral_rewards (order_id, side, status, lot_id, referrer_lot, referrer_handle, wallet, guest_wallet, same_block, amount, indexed_block, indexed_at, game_day, reason)
      values (p_order, p_side, 'review', p_lot, p_referrer_lot, p_referrer_handle, p_wallet, p_guest_wallet, p_same_block, p_amount, p_indexed_block, p_indexed_at, v_day, 'daily ceiling');
    return jsonb_build_object('status', 'review', 'credited', 0, 'balance', v_bal);
  end if;
  v_credit := least(p_amount, greatest(0, 1000000 - v_bal));
  v_ref := 'referral:' || replace(p_order::text, '-', '') || ':' || p_side;
  perform set_config('dogcity.dc_points', 'on', true);
  insert into public.dc_points_ledger (wallet, kind, source, ref, requested, delta, game_day)
    values (p_wallet, 'referral', 'referral', v_ref, p_amount, v_credit, v_day)
    returning id, balance_after into v_ledger, v_after;
  perform set_config('dogcity.dc_points', 'off', true);
  insert into public.lot_referral_rewards (order_id, side, status, lot_id, referrer_lot, referrer_handle, wallet, guest_wallet, same_block, amount, credited, indexed_block, indexed_at, ledger_id, game_day)
    values (p_order, p_side, 'credited', p_lot, p_referrer_lot, p_referrer_handle, p_wallet, p_guest_wallet, p_same_block, p_amount, v_credit, p_indexed_block, p_indexed_at, v_ledger, v_day);
  -- o vínculo do indicado ao indicador (a mesma tabela do programa do perfil, 035): um indicador por carteira, o primeiro vence
  select handle into v_ref_handle from public.dogcity_profiles where address = lower(p_referrer_wallet);
  if v_ref_handle is not null and lower(p_guest_wallet) <> lower(p_referrer_wallet) then
    insert into public.referral_links (referred_address, referrer_address, referrer_handle)
      values (p_guest_wallet, p_referrer_wallet, v_ref_handle)
    on conflict (referred_address) do nothing;
  end if;
  -- o desbloqueio de itens agora é por Ambassador points (marcos 2.100, 5.000 e 12.500), só inclusão
  if p_side = 'owner' then
    perform public.ambassador_items_sync(p_wallet);
  end if;
  return jsonb_build_object('status', 'ok', 'credited', v_credit, 'balance', v_after);
end;
$$;

-- ── o quadro 'ambassador' do ranking soma o contador do programa (a 050, com um ramo novo) ────────────────────
create or replace function public.dc_points_board(p_board text, p_period text)
returns table (wallet text, pts bigint, at timestamptz)
language sql stable as $$
  with earned as (
    select l.wallet, sum(l.delta)::bigint as pts, max(l.created_at) as at
      from public.dc_points_ledger l
     where l.delta > 0
       and (
            (p_board = 'total' and (l.kind in ('earn', 'referral') or (l.kind = 'migration' and p_period = 'all')))
         or (p_board = 'login' and l.kind = 'earn' and l.source = 'checkin')
       )
       and (p_period = 'all' or l.game_day >= public.dc_points_today() - 6)
     group by l.wallet
  ),
  program as (
    select a.wallet, a.pts, a.at from public.ambassador_points_rows(p_period) a where p_board = 'ambassador'
  ),
  legacy as (
    select g.wallet, g.amount::bigint as pts, g.captured_at as at
      from public.dc_points_legacy g
     where p_board = 'total' and p_period = 'all' and g.amount > 0
       and not exists (select 1 from public.dc_points_wallets w where w.wallet = g.wallet and w.migrated_at is not null)
       and public.dc_points_has_handle(g.wallet)
  )
  select u.wallet, sum(u.pts)::bigint, max(u.at)
    from (select * from earned union all select * from program union all select * from legacy) u
   group by u.wallet
  having sum(u.pts) > 0
$$;

-- ── permissões: o mesmo fecho das outras dc_points_* ──────────────────────────────────────────────────────────
revoke all on function public.ambassador_points_rows(text) from public, anon, authenticated;
revoke all on function public.ambassador_points(text) from public, anon, authenticated;
revoke all on function public.ambassador_items_sync(text) from public, anon, authenticated;
revoke all on function public.lot_referral_credit(uuid, text, text, integer, text, text, text, text, text, boolean, integer, timestamptz, integer) from public, anon, authenticated;
revoke all on function public.dc_points_board(text, text) from public, anon, authenticated;
grant execute on function public.ambassador_points_rows(text) to service_role;
grant execute on function public.ambassador_points(text) to service_role;
grant execute on function public.ambassador_items_sync(text) to service_role;
grant execute on function public.lot_referral_credit(uuid, text, text, integer, text, text, text, text, text, boolean, integer, timestamptz, integer) to service_role;
grant execute on function public.dc_points_board(text, text) to service_role;

commit;
