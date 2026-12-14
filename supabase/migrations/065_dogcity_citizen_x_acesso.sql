-- Migration 065: o acesso das tabelas e funções do login com o X (064), no padrão da 055.
-- A 064 criou dogcity_citizen_x_oauth, dogcity_citizen_x_link e as funções dogcity_citizen_x_* sem o bloco que a 055
-- roda no fim, e elas ficaram com o acesso padrão do Supabase para anon e authenticated. Sem exposição (RLS ligada sem
-- política; funções sem security definer), mas fora do padrão: só o servidor (service_role) lê, escreve e chama.
-- Idempotente; o bloco só age onde os papéis do Supabase existem. Cobre também qualquer dogcity_citizen_* futura.
do $$
declare r record;
begin
  if exists (select 1 from pg_roles where rolname = 'anon') and exists (select 1 from pg_roles where rolname = 'service_role') then
    for r in select c.oid::regclass as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'dogcity\_citizen\_%' loop
      execute format('revoke all on table %s from anon, authenticated', r.t);
    end loop;
    for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname like 'dogcity\_citizen\_%' loop
      execute format('revoke all on function %s from public, anon, authenticated', r.f);
      execute format('grant execute on function %s to service_role', r.f);
    end loop;
  end if;
end;
$$;
