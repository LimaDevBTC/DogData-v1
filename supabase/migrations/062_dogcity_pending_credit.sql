-- Migration 062: crédito pendente por carteira (07/12/2026). NÃO APLICADA: o fundador aplica.
--
-- Pagamento da licença que caiu sem cotação (dogcity_btc_payments.status = 'unmatched') ou em dobro: o fundador lança o
-- crédito à mão (INSERT no SQL Editor) e o jogador escolhe no jogo como receber: 'btc' (SegWit bc1q), 'dog_fixed' ou
-- 'dog_today' (Taproot bc1p). O servidor só grava a escolha e o endereço; o pagamento é feito e marcado (paid_txid,
-- paid_at, status 'paid') pelo fundador. NADA on-chain aqui.
--
-- Lida e escrita SÓ pelo servidor (service role). RLS ligada, ZERO políticas. Repo público: nenhum endereço real aqui.
-- ORDEM SEGURA: aplicar ANTES do deploy do código. Sem ela, GET/POST /api/dogcity/pending-credit respondem 503.
-- Nada aqui apaga ou altera o que já existe.

create table if not exists public.dogcity_pending_credit (
  id uuid primary key default gen_random_uuid(),
  wallet text not null,
  ref text not null unique,
  sats bigint not null check (sats > 0),
  dog_amount numeric not null check (dog_amount > 0),
  reason text not null,
  lot_id text,
  status text not null default 'open' check (status in ('open', 'chosen', 'paid', 'cancelled')),
  choice text check (choice in ('btc', 'dog_fixed', 'dog_today')),
  payout_address text,
  chosen_at timestamptz,
  paid_txid text,
  paid_at timestamptz,
  created_at timestamptz default now()
);

create index if not exists dogcity_pending_credit_wallet on public.dogcity_pending_credit (lower(wallet));

alter table public.dogcity_pending_credit enable row level security;
