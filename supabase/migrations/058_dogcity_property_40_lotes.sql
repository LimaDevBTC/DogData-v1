-- 058: a propriedade unida aceita até 40 lotes (era 12). Decisão do fundador de 03/12/2026, sobre o quarteirão inteiro de lotes pequenos
-- do Arroyo (S04-Q18-B1919, 40 lotes, ~8.500 m2): "40, vamos testar". O mesmo teto do código (MAX_LOTES em lib/dog/property-merge.ts) e do
-- jogo (MAX_LOTES_PROPRIEDADE em dogcity-mundo src/catalogo/propriedade_casa.ts e MAX_LOTES_PROP em scripts/casas/pendentes.py).
--
-- ORDEM SEGURA: aplicar ANTES do deploy do código. Sem ela, o código novo deixa passar 13 a 40 lotes e o banco recusa a linha
-- (a consolidação falha com erro, nada é gravado); as propriedades de 2 a 12 lotes seguem como sempre. Só troca o CHECK: nenhuma linha muda.

alter table public.dogcity_property drop constraint if exists dogcity_property_lots_check;
alter table public.dogcity_property add constraint dogcity_property_lots_check check (cardinality(lots) between 2 and 40);
