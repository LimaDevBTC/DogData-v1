-- Migration 057: a cota diária do jetpack do jogo (30/11/2026). NÃO APLICADA.
--
-- Cada jogador voa 3 min de jetpack por dia (UTC). Quem guarda a conta é o servidor: UMA linha por jogador com o estado
-- inteiro da cota (o dia, o quanto já voou, o voo aberto se houver, o último ponto de decolagem) em jsonb. As REGRAS não
-- moram aqui: são as de lib/game/jetpack/rules.ts (cópia das do jogo, conferida por teste), rodadas pela rota
-- /api/dogcity/jetpack com o relógio do servidor. Aqui mora só o registro e a troca segura:
--
--   dogcity_jetpack         player_id (a chave do jogador: hoje a carteira da sessão, ver lib/game/jetpack/player.ts),
--                           version (sobe 1 a cada gravação), state (o EstadoCota), updated_at
--   dogcity_jetpack_guard   o gatilho da troca: a linha nasce na versão 1 e cada UPDATE anda UMA versão. A rota grava com
--                           `update ... where player_id = $1 and version = $2` (compara-e-troca): de dois pedidos ao mesmo
--                           tempo, o segundo não acha a linha na versão que leu, não grava nada, relê e refaz a conta.
--                           Assim duas abas nunca gastam a mesma cota e nenhuma cobrança se perde
--
-- Lida e escrita SÓ pela rota do servidor (service role). RLS ligada, ZERO políticas, como 033/034/036/037/044/045/046.
-- Repo público: nenhum segredo aqui, e nenhum endereço de carteira.
--
-- ORDEM SEGURA: a rota nasce desligada (DOGCITY_JETPACK diferente de '1' responde 503 `disabled` sem tocar no banco).
-- Aplicar esta migração ANTES de ligar a variável; sem a tabela, a rota ligada responde 503 `retry` e ninguém voa.
-- Nada aqui apaga ou altera o que já existe.

create table if not exists public.dogcity_jetpack (
  player_id text primary key check (length(player_id) between 1 and 128),
  version bigint not null default 1 check (version >= 1),
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  updated_at timestamptz not null default now()
);

alter table public.dogcity_jetpack enable row level security;

create or replace function public.dogcity_jetpack_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.version <> 1 then
      raise exception 'dogcity_jetpack: a row starts at version 1';
    end if;
  else
    if new.player_id <> old.player_id then
      raise exception 'dogcity_jetpack: player_id never changes';
    end if;
    if new.version <> old.version + 1 then
      raise exception 'dogcity_jetpack: version moves one step per write (compare-and-swap)';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace trigger dogcity_jetpack_guard
  before insert or update on public.dogcity_jetpack
  for each row execute function public.dogcity_jetpack_guard();

-- só o servidor (service role) enxerga a tabela; os papéis do cliente não têm nada
revoke all on table public.dogcity_jetpack from anon, authenticated;
revoke all on function public.dogcity_jetpack_guard() from public, anon, authenticated;
