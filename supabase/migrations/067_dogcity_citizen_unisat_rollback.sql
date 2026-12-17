-- Rollback da 067: tira a missão unisat da founding_s01, só se a campanha nunca abriu (depois de aberta as missões são
-- congeladas e há progresso gravado contra ela).
begin;
do $$
declare c public.dogcity_citizen_campaign;
begin
  select * into c from public.dogcity_citizen_campaign where id = 'founding_s01' for update;
  if not found then return; end if;
  if c.opened_at is not null then raise exception '067 rollback: founding_s01 already opened, missions are frozen'; end if;
  delete from public.dogcity_citizen_mission_progress p using public.dogcity_citizen_enrollment e
   where p.citizen = e.id and e.campaign_id = c.id and p.mission = 'unisat';
  delete from public.dogcity_citizen_mission_def where campaign_id = c.id and id = 'unisat';
  perform public.dogcity_citizen_log('migration:067', 'mission_remove', c.id, 'unisat', '{}'::jsonb);
end
$$;
commit;
