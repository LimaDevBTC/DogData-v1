-- Migration 056: quadro "DogCity funnel" do painel de analytics (por aparelho, 7 e 14 dias).
--
-- Aplicada em 01/12/2026 pelo conector, com o ok do fundador (renumerada de 055 para 056: o 055 e do DOG Citizen). Escrita pela frente de conversao; quem aplicaria era o fundador
-- (painel do Supabase). So LEITURA: cria uma funcao STABLE, nenhuma tabela nova,
-- nenhuma linha escrita. Enquanto nao for aplicada, a rota
-- /api/analytics/dogcity-funnel responde "unavailable" e o quadro mostra isso.
--
-- O QUE CONTA: aparelhos distintos (`visitor_id`, nao sessao) que fizeram cada passo
-- na janela. Cada passo e contado por si, nao e um funil estrito: quem chegou por um
-- link direto pode ter um passo sem ter o anterior, por isso o painel mostra o numero
-- de cada passo e a razao sobre o primeiro, nao uma "queda" entre vizinhos.
--
-- CUSTO: duas consultas com a forma das do painel. Eventos: faixa de created_at +
-- event_name in (...) (idx_page_events_name). Visitas ao mint: pageview de
-- page = '/mint' na faixa de created_at (idx_page_events_human). Janela travada em
-- 1 a 30 dias; a rota guarda o resultado em memoria por 10 minutos e so roda quando
-- a aba de conversao abre.
create or replace function public.analytics_dogcity_funnel(p_days int default 7)
returns jsonb language plpgsql stable security definer set search_path = public as $fn$
declare
  d int := least(greatest(coalesce(p_days, 7), 1), 30);
  v_ini timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 30));
  r jsonb;
begin
  with ev as (
    select visitor_id,
           case event_name
             when 'mint_wallet_connected' then 'connected'
             when 'mint_lot_confirm'      then 'lot_confirmed'
             when 'mint_order_created'    then 'order_created'
             when 'mint_cart_order'       then 'order_created'
             when 'mint_pay_tap'          then 'pay_tap'
             when 'mint_cart_pay_tap'     then 'pay_tap'
             when 'mint_back_to_game'     then 'back_to_game'
             when 'licence_cta_click'     then 'licence_click'
             when 'licence_pay_quote'     then 'licence_quote'
             when 'licence_pay_sent'      then 'licence_paid'
           end as passo
      from public.page_events
     where created_at >= v_ini and is_bot = false and visitor_id is not null
       and event_type = 'event'
       and event_name in ('mint_wallet_connected','mint_lot_confirm','mint_order_created','mint_cart_order',
                          'mint_pay_tap','mint_cart_pay_tap','mint_back_to_game',
                          'licence_cta_click','licence_pay_quote','licence_pay_sent')
  ), visitas as (
    select 'reached_mint'::text as passo, count(distinct visitor_id)::int as n
      from public.page_events
     where created_at >= v_ini and is_bot = false and visitor_id is not null
       and event_type = 'pageview' and page = '/mint'
  ), passos as (
    select passo, count(distinct visitor_id)::int as n from ev group by passo
    union all select passo, n from visitas
  )
  select jsonb_build_object('dias', d, 'passos', coalesce(jsonb_object_agg(passo, n), '{}'::jsonb))
    into r from passos;
  return r;
end;
$fn$;

revoke all on function public.analytics_dogcity_funnel(int) from public, anon, authenticated;

comment on function public.analytics_dogcity_funnel is
  'Aparelhos distintos por passo do funil da DogCity (mint, pagamento, volta ao jogo, licenca) numa janela de 1 a 30 dias. So leitura.';
