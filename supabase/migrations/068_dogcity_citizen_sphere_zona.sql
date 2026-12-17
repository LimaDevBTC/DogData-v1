-- Migration 068: DOG CITIZEN, a zona da missão `sphere` passa para dentro da cúpula. 17/12/2026. NÃO APLICADA.
-- Depende da 055 (citizen) e da 066 (vídeo dog_army na missão).
--
-- O bug (relato de jogador no X, 17/12: "assisti aos 9 vídeos duas vezes e a missão da Sphere não conclui"):
-- a 055 pôs a zona em (0, -620) r 90, o centro do PRÉDIO no catálogo do jogo. O auditório onde a tela toca fica 95 m
-- mais perto da praça: o quadro V do interior tem origem em (0, -525) (jogo: src/cidade/sphere_interior/medidas.ts
-- V_Z = 95; src/tour_carro/cenas/sphere.ts). Quase todas as poltronas e o ponto de chegada lá dentro ficam a mais de
-- 90 m de (0, -620): o vídeo toca, cada batida volta `out_of_zone` (0 s creditados) ou a sessão nem abre
-- (`presence_outside`). Só quem ficava de pé no piso perto do palco conseguia, e foi ali que a prova de 30/11 parou.
--
-- A correção: centro (0, -525), r 90. A tela é uma esfera de raio 80 nesse centro, então a cúpula inteira (os três
-- níveis de poltronas, o piso e o palco) cabe com folga; o portal na praça (0, -427) fica de fora.
--
-- A 055 congela as missões quando a campanha abre (só a RPC dogcity_citizen_mission_set recusa, não há gatilho na
-- tabela). Esta muda só a zona, de propósito mesmo com a campanha aberta, porque é um erro de posição e não uma regra
-- nova: os vídeos, a cobertura e o resto ficam iguais. A mudança vai para a auditoria. Rodar de novo não muda nada.

begin;

do $$
declare
  c public.dogcity_citizen_campaign;
  antes jsonb;
begin
  select * into c from public.dogcity_citizen_campaign where id = 'founding_s01' for update;
  if not found then raise notice '068: founding_s01 not found, nothing changed'; return; end if;
  select config -> 'zone' into antes from public.dogcity_citizen_mission_def where campaign_id = c.id and id = 'sphere' for update;
  if not found then raise notice '068: sphere mission not found, nothing changed'; return; end if;
  if antes = '{"x": 0, "z": -525, "r": 90}'::jsonb then raise notice '068: sphere zone already fixed'; return; end if;
  update public.dogcity_citizen_mission_def
     set config = jsonb_set(config, '{zone}', '{"x": 0, "z": -525, "r": 90}'::jsonb), version = version + 1
   where campaign_id = c.id and id = 'sphere';
  perform public.dogcity_citizen_log('migration:068', 'mission_zone_fix', c.id, 'sphere',
    jsonb_build_object('from', antes, 'to', '{"x": 0, "z": -525, "r": 90}'::jsonb, 'reason', 'zone was the building center, the dome auditorium is at (0, -525)'));
end
$$;

commit;
