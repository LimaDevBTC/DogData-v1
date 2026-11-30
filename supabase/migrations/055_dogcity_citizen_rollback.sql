-- Rollback da 055 (DOG Citizen). SÓ antes de a campanha abrir: depois disso estas tabelas são o registro de quem se
-- qualificou, do que foi aprovado e do que foi pago, e apagar é perder a trilha de auditoria.
-- Trava de segurança: recusa rodar se existir qualquer inscrição, alocação ou lote.
do $$
begin
  if exists (select 1 from public.dogcity_citizen_enrollment) or exists (select 1 from public.dogcity_citizen_allocation)
     or exists (select 1 from public.dogcity_citizen_payout_batch) then
    raise exception 'dogcity_citizen: ha inscricoes, alocacoes ou lotes; o rollback nao roda com dados';
  end if;
end;
$$;

do $$
declare r record;
begin
  for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'dogcity\_citizen\_%' loop
    execute format('drop function if exists %s cascade', r.f);
  end loop;
  for r in select c.oid::regclass as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'dogcity\_citizen\_%' loop
    execute format('drop table if exists %s cascade', r.t);
  end loop;
end;
$$;
