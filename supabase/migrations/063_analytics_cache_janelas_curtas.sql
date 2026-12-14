-- ═══════════════════════════════════════════════════════════════════════════
-- 063: 7, 14 e 30 dias também vêm do resultado guardado (08/12/2026).
--
-- O PROBLEMA: a 053 guardou só 60, 90 e 180 dias. Com page_events em 1,46
-- milhão de linhas (1,5 GB), o tráfego de 30 dias medido em 08/12 levou até
-- 27 s, contra o statement_timeout de 8 s do authenticator. O painel do
-- /admin e a caixaforte (via /api/analytics/report) ficaram sem a audiência
-- do site desde 02/12.
--
-- A SOLUÇÃO: a mesma da 053, para as janelas curtas. As funções públicas usam
-- o guardado a partir de 7 dias, e o pg_cron (a cada 3 horas, sem limite de
-- tempo) passa a recalcular 7, 14, 30, 60, 90 e 180. 24 h segue ao vivo. O
-- bloco "agora" do tráfego continua ao vivo em qualquer janela. Se o guardado
-- tiver mais de 12 h ou não existir, a função calcula na hora, como antes.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.analytics_traffic(p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days int := greatest(1, least(coalesce(p_days, 30), 365));
  v jsonb;
  v_agora jsonb;
begin
  if v_days >= 7 then
    v := public.analytics_cache_get('analytics_traffic', v_days);
    if v is not null then
      select coalesce(jsonb_agg(x order by x.minutos_atras desc), '[]'::jsonb) into v_agora from (
        select b * 5 as minutos_atras, count(pe.id) as views, count(distinct pe.session_id) as visitantes
        from generate_series(0, 5) b
        left join public.page_events pe on pe.event_type = 'pageview' and pe.is_bot = false
          and pe.created_at >= now() - make_interval(mins => (b + 1) * 5)
          and pe.created_at <  now() - make_interval(mins => b * 5)
        group by b) x;
      return jsonb_set(v, '{agora}', v_agora);
    end if;
  end if;
  return public.analytics_traffic_calc(v_days);
end $$;

create or replace function public.analytics_behavior(p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_days int := greatest(1, least(coalesce(p_days, 30), 365)); v jsonb;
begin
  if v_days >= 7 then v := public.analytics_cache_get('analytics_behavior', v_days); end if;
  return coalesce(v, public.analytics_behavior_calc(v_days));
end $$;

create or replace function public.analytics_vitals(p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_days int := greatest(1, least(coalesce(p_days, 30), 365)); v jsonb;
begin
  if v_days >= 7 then v := public.analytics_cache_get('analytics_vitals', v_days); end if;
  return coalesce(v, public.analytics_vitals_calc(v_days));
end $$;

create or replace function public.analytics_funnel(p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_days int := greatest(1, least(coalesce(p_days, 30), 365)); v jsonb;
begin
  if v_days >= 7 then v := public.analytics_cache_get('analytics_funnel', v_days); end if;
  return coalesce(v, public.analytics_funnel_calc(v_days));
end $$;

create or replace function public.analytics_direto(p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_days int := greatest(1, least(coalesce(p_days, 30), 365)); v jsonb;
begin
  if v_days >= 7 then v := public.analytics_cache_get('analytics_direto', v_days); end if;
  return coalesce(v, public.analytics_direto_calc(v_days));
end $$;

create or replace function public.analytics_report_refresh()
returns void language plpgsql security definer set search_path = public as $$
declare f text; d int; v jsonb;
begin
  foreach d in array array[7, 14, 30, 60, 90, 180] loop
    foreach f in array array['analytics_traffic','analytics_behavior','analytics_vitals',
                             'analytics_funnel','analytics_direto'] loop
      begin
        execute format('select public.%I(%s)', f || '_calc', d) into v;
        insert into public.analytics_report_cache (fn, dias, payload, calculado_em)
        values (f, d, v, now())
        on conflict (fn, dias) do update set payload = excluded.payload, calculado_em = excluded.calculado_em;
      exception when others then
        raise warning 'analytics_report_refresh %(%): %', f, d, sqlerrm;
      end;
    end loop;
  end loop;
end $$;
