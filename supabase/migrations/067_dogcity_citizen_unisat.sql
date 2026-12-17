-- Migration 067: DOG CITIZEN ganha a 15ª missão, UNISAT HQ (abrir o telão da UniHexa). 17/12/2026. NÃO APLICADA.
-- Depende da 055 (citizen) e da 066 (onboarding, as 14 missões).
--
-- Pedido do Vava (17/12): "incluir a UniSat nas missões, ir até a UniHexa e abrir", obrigatória para virar Citizen, e
-- como a ÚLTIMA missão (ord 15, depois da goal_arena).
--
-- A missão é `interact` com o alvo `unihexa`, a mesma regra da Xverse (`panel`): o jogo avisa quando o jogador abre o
-- telão da UniHexa no andar "Runes · UniHexa" da UNISAT HQ (src/cidade/unisat/montar.ts) e o servidor confere a presença
-- pelo rastro na zona. A zona é o centro da peça UNISAT_HQ no catálogo do jogo (x -323,28, z -444,96), r 80 como a Xverse
-- (o pódio tem 84 x 44 m). Nada de conectar carteira, negociar ou sair do jogo.
--
-- Como a 055 congela as missões quando a campanha abre (dogcity_citizen_mission_set devolve rules_frozen), esta só insere
-- com a founding_s01 ainda fechada (opened_at nulo). Aberta, nada muda: a migração avisa e segue. Rodar de novo não duplica.

begin;

do $$
declare c public.dogcity_citizen_campaign;
begin
  select * into c from public.dogcity_citizen_campaign where id = 'founding_s01' for update;
  if not found then raise notice '067: founding_s01 not found, nothing seeded'; return; end if;
  if c.opened_at is not null then
    raise notice '067: founding_s01 already opened (%): missions are frozen, unisat NOT added', c.opened_at;
    return;
  end if;
  insert into public.dogcity_citizen_mission_def (campaign_id, id, ord, kind, config) values
    (c.id, 'unisat', 15, 'interact', '{"zone": {"x": -323.28, "z": -444.96, "r": 80}, "targets": ["unihexa"]}')
  on conflict (campaign_id, id) do nothing;
  if found then
    perform public.dogcity_citizen_log('migration:067', 'mission_add', c.id, 'unisat', jsonb_build_object('ord', 15, 'kind', 'interact', 'targets', jsonb_build_array('unihexa')));
  end if;
end
$$;

commit;
