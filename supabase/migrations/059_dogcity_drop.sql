-- Migration 059: os drops de 10.000 $DOG do jogo (03/12/2026). NÃO APLICADA: o coordenador aplica.
--
-- Dois drops por dia (meio-dia e meia-noite do relógio do jogo). Só dono de lote abre a caixa, uma carteira ganha no
-- máximo um drop por dia UTC. NADA on-chain: o servidor só registra o ganhador "a pagar" (paid_txid nulo); o fundador
-- paga depois e marca paid_txid e paid_at no SQL Editor. As regras (relógio, lugar, as conferências) moram em
-- lib/game/drop/; aqui mora o registro e a gravação atômica:
--
--   dogcity_drop_claim   uma linha por slot GANHO. slot = chave primária ('AAAA-MM-DD-noon|midnight'): o segundo que tenta o
--                        mesmo slot bate na chave. Índice único (carteira, dia UTC de claimed_at): o limite diário vem do banco.
--   dogcity_drop_ping    as últimas amostras de posição por carteira e slot (a prova do caminho), no máximo 120 por par; suspect
--                        marca a amostra impossível (> 70 m/s) e vale para o slot inteiro.
--   dogcity_drop_claim_apply(...)  a gravação do ganhador: trava por carteira, confere o dia, insere; devolve
--                        'ok' | 'already_claimed' | 'daily_limit'.
--   dogcity_drop_ping_add(...)     grava o ping e poda para os últimos 120.
--
-- Lidas e escritas SÓ pelo servidor (service role). RLS ligada, ZERO políticas. Repo público: nenhum segredo aqui.
-- ORDEM SEGURA: aplicar ANTES do deploy do código. Sem ela, claim e ping respondem 503 (e GET /api/game/drop segue, sem
-- `claimed`). Nada aqui apaga ou altera o que já existe.

create table if not exists public.dogcity_drop_claim (
  slot text primary key check (slot ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}-(noon|midnight)$'),
  kind text not null check (kind in ('noon', 'midnight')),
  wallet text not null check (length(wallet) between 26 and 90),
  lot text,
  amount integer not null default 10000 check (amount > 0),
  x real not null,
  z real not null,
  claimed_at timestamptz not null default now(),
  paid_txid text,
  paid_at timestamptz
);

-- um prêmio por carteira por dia UTC (timestamptz at time zone 'utc' é imutável: serve de índice)
create unique index if not exists dogcity_drop_claim_wallet_day
  on public.dogcity_drop_claim (wallet, ((claimed_at at time zone 'utc')::date));

create index if not exists dogcity_drop_claim_at on public.dogcity_drop_claim (claimed_at desc);
create index if not exists dogcity_drop_claim_unpaid on public.dogcity_drop_claim (claimed_at) where paid_txid is null;

alter table public.dogcity_drop_claim enable row level security;

create table if not exists public.dogcity_drop_ping (
  id bigint generated always as identity primary key,
  wallet text not null check (length(wallet) between 26 and 90),
  slot text not null check (slot ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}-(noon|midnight)$'),
  x real not null,
  z real not null,
  at timestamptz not null default now(),
  suspect boolean not null default false
);

create index if not exists dogcity_drop_ping_slot_wallet_at on public.dogcity_drop_ping (slot, wallet, at);

alter table public.dogcity_drop_ping enable row level security;

-- A gravação do ganhador. Trava a carteira (duas abas da mesma carteira esperam uma à outra), confere o dia UTC, insere.
-- O slot e o dia são também restrições do banco: se duas carteiras disputam o mesmo slot, uma bate na chave primária.
create or replace function public.dogcity_drop_claim_apply(
  p_slot text, p_kind text, p_wallet text, p_lot text, p_amount integer, p_x real, p_z real, p_at timestamptz
) returns text
language plpgsql as $$
declare
  v_dia date := (p_at at time zone 'utc')::date;
  v_constraint text;
begin
  perform pg_advisory_xact_lock(hashtextextended('dogcity_drop:' || p_wallet, 0));
  if exists (
    select 1 from public.dogcity_drop_claim
     where wallet = p_wallet and (claimed_at at time zone 'utc')::date = v_dia
  ) then
    return 'daily_limit';
  end if;
  begin
    insert into public.dogcity_drop_claim (slot, kind, wallet, lot, amount, x, z, claimed_at)
    values (p_slot, p_kind, p_wallet, p_lot, p_amount, p_x, p_z, p_at);
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'dogcity_drop_claim_wallet_day' then
      return 'daily_limit';
    end if;
    return 'already_claimed';
  end;
  return 'ok';
end;
$$;

-- O ping, com a poda: no máximo 120 linhas por carteira e slot (as mais novas ficam).
create or replace function public.dogcity_drop_ping_add(
  p_wallet text, p_slot text, p_x real, p_z real, p_at timestamptz, p_suspect boolean
) returns void
language plpgsql as $$
begin
  insert into public.dogcity_drop_ping (wallet, slot, x, z, at, suspect) values (p_wallet, p_slot, p_x, p_z, p_at, p_suspect);
  delete from public.dogcity_drop_ping
   where wallet = p_wallet and slot = p_slot
     and id not in (
       select id from public.dogcity_drop_ping where wallet = p_wallet and slot = p_slot order by at desc, id desc limit 120
     );
end;
$$;

-- só o servidor (service role) enxerga as tabelas e roda as funções; os papéis do cliente não têm nada
revoke all on table public.dogcity_drop_claim from anon, authenticated;
revoke all on table public.dogcity_drop_ping from anon, authenticated;
revoke all on function public.dogcity_drop_claim_apply(text, text, text, text, integer, real, real, timestamptz) from public, anon, authenticated;
revoke all on function public.dogcity_drop_ping_add(text, text, real, real, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.dogcity_drop_claim_apply(text, text, text, text, integer, real, real, timestamptz) to service_role;
grant execute on function public.dogcity_drop_ping_add(text, text, real, real, timestamptz, boolean) to service_role;
