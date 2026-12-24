-- Migration 069: os STICKERS numerados do DOG (24/12/2026, pedido do Vavà). NÃO APLICADA: o fundador aplica.
--
-- 100 stickers para no máximo 50 pessoas, por edição. O COMUM (modelo 0, tiragem de 50) é o presente do Papai Noel da praça; um dos dois
-- RAROS (modelos 1 e 2, 25 de cada, sorteado entre os que têm vaga) é o prêmio de completar as missões de Natal. Uma carteira tem no
-- máximo um comum e um raro, e o raro só sai para quem já tem o comum: assim os 50 donos do comum têm um raro garantido cada um.
-- O sticker é só do jogo: não vale $DOG nem DC Points e nada aqui é on-chain. A tabela é o registro de quem tem cada número.
--
-- LIMITE CONHECIDO: as missões são marcadas no aparelho do jogador; o servidor não tem como conferir que foram feitas. O que ele garante
-- é a tiragem, o número único, um de cada tipo por carteira verificada e o comum antes do raro.
--
-- A numeração é do BANCO: a função trava a edição e dá o próximo número. As chaves recusam número repetido, fora da tiragem ou segundo raro
-- mesmo por inserção direta. Lida e escrita SÓ pelo servidor (service role). RLS ligada, ZERO políticas.
-- ORDEM SEGURA: aplicar ANTES do deploy do código. Sem ela, /api/game/stickers responde 503. Nada aqui altera o que já existe.

create table if not exists public.dogcity_stickers (
  edition text not null check (edition ~ '^[a-z0-9-]{3,40}$'),
  design smallint not null check (design between 0 and 2),
  number smallint not null,
  wallet text not null check (length(wallet) between 26 and 90),
  day date not null,
  created_at timestamptz not null default now(),
  primary key (edition, design, number),
  constraint dogcity_stickers_run check (number between 1 and case when design = 0 then 50 else 25 end)
);
-- um comum e um raro por carteira
create unique index if not exists dogcity_stickers_wallet_kind on public.dogcity_stickers (edition, wallet, (design = 0));

alter table public.dogcity_stickers enable row level security;

-- p_kind: 'gift' (o comum) | 'mission' (um raro)
-- status: 'new' (ganhou agora) | 'already' (o que já tinha desse tipo) | 'sold_out' (acabou) | 'gift_first' (pediu o raro sem ter o comum)
create or replace function public.dogcity_sticker_claim(p_edition text, p_wallet text, p_day date, p_kind text)
returns table (status text, design smallint, number smallint, day date)
language plpgsql as $$
#variable_conflict use_column
declare
  v_design smallint;
  v_number smallint;
begin
  if p_kind is null or p_kind not in ('gift', 'mission') then
    raise exception 'dogcity_sticker_claim: tipo desconhecido';
  end if;
  -- uma fila por edição: dois pedidos ao mesmo tempo nunca leem a mesma contagem
  perform pg_advisory_xact_lock(hashtextextended('dogcity_stickers:' || p_edition, 0));

  return query select 'already'::text, s.design, s.number, s.day from public.dogcity_stickers s
    where s.edition = p_edition and s.wallet = p_wallet and (s.design = 0) = (p_kind = 'gift');
  if found then return; end if;

  if p_kind = 'mission' and not exists (select 1 from public.dogcity_stickers s where s.edition = p_edition and s.wallet = p_wallet and s.design = 0) then
    return query select 'gift_first'::text, null::smallint, null::smallint, null::date;
    return;
  end if;

  select d.design, d.n + 1 into v_design, v_number
    from (
      select g::smallint as design, (select coalesce(max(s.number), 0) from public.dogcity_stickers s where s.edition = p_edition and s.design = g) as n
        from generate_series(0, 2) g
       where (g = 0) = (p_kind = 'gift')
    ) d
   where d.n < case when d.design = 0 then 50 else 25 end
   order by random() limit 1;
  if v_design is null then
    return query select 'sold_out'::text, null::smallint, null::smallint, null::date;
    return;
  end if;

  insert into public.dogcity_stickers (edition, design, number, wallet, day) values (p_edition, v_design, v_number, p_wallet, p_day);
  return query select 'new'::text, v_design, v_number, p_day;
end;
$$;

revoke all on table public.dogcity_stickers from anon, authenticated;
revoke all on function public.dogcity_sticker_claim(text, text, date, text) from public, anon, authenticated;
grant execute on function public.dogcity_sticker_claim(text, text, date, text) to service_role;
