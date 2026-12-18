-- Rollback da 068: devolve a zona antiga da missão `sphere` (0, -620) r 90. Volta o bug (as poltronas da cúpula fora da
-- zona); só para desfazer a 068 se ela der problema.
begin;
do $$
begin
  update public.dogcity_citizen_mission_def
     set config = jsonb_set(config, '{zone}', '{"x": 0, "z": -620, "r": 90}'::jsonb), version = version + 1
   where campaign_id = 'founding_s01' and id = 'sphere' and config -> 'zone' = '{"x": 0, "z": -525, "r": 90}'::jsonb;
  if found then
    perform public.dogcity_citizen_log('migration:068', 'mission_zone_revert', 'founding_s01', 'sphere', '{"to": {"x": 0, "z": -620, "r": 90}}'::jsonb);
  end if;
end
$$;
commit;
