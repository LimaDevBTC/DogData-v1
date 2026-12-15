// O RESUMO DA OPERAÇÃO DO JOGO para a caixaforte (07/12/2026).
//
// Os números do negócio que moram nas tabelas da DogCity e que nenhum painel
// mostrava: jogadores, licenças (em $DOG e em BTC), drops, créditos pendentes e
// propriedades. Só leitura, só agregado, exceto as duas listas do que falta
// PAGAR (drops e créditos), que são a fila de trabalho dos sócios.
//
// A conta é pura (`resumirOperacao`) e testada; `lerOperacao` só busca as linhas.
// As tabelas são pequenas (centenas de linhas): busca com teto e soma aqui.

import type { SupabaseClient } from '@supabase/supabase-js'

const TETO = 10_000
const DIA_MS = 24 * 60 * 60 * 1000

export interface LinhasOperacao {
  perfis: { address: string; handle: string | null; created_at: string }[]
  checkins: { wallet: string; day: string }[]
  licencas: { lot_id: string; total_dog: number | string | null; tier: string | null }[]
  atribuicoes: { amount_dog: number | string | null; source: string | null; created_at: string }[]
  pagamentosBtc: { sats: number | string | null; status: string | null; first_seen_at: string | null }[]
  drops: { slot: string; kind: string; wallet: string; lot: string | null; amount: number | string | null; claimed_at: string; paid_txid: string | null }[]
  creditos: { id: string; wallet: string; sats: number | string | null; dog_amount: number | string | null; reason: string | null; lot_id: string | null; status: string; choice: string | null; payout_address: string | null; created_at: string; paid_txid: string | null }[]
  propriedades: { state: string | null; lots: string[] | null }[]
}

const n = (v: unknown): number => {
  const x = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(x) ? x : 0
}
const recente = (iso: string | null | undefined, agora: number, dias: number): boolean => {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) && agora - t <= dias * DIA_MS
}
const somaPor = <T>(linhas: T[], chave: (l: T) => string, valor: (l: T) => number) => {
  const out: Record<string, { quantos: number; soma: number }> = {}
  for (const l of linhas) {
    const k = chave(l)
    const o = (out[k] ??= { quantos: 0, soma: 0 })
    o.quantos += 1
    o.soma += valor(l)
  }
  return out
}

export function resumirOperacao(l: LinhasOperacao, agora: number) {
  const handle = new Map(l.perfis.map((p) => [p.address, p.handle]))
  const hoje = new Date(agora).toISOString().slice(0, 10)
  const carteirasNoPeriodo = (dias: number) =>
    new Set(l.checkins.filter((c) => recente(`${c.day}T12:00:00Z`, agora, dias)).map((c) => c.wallet)).size

  const dropsAPagar = l.drops.filter((d) => !d.paid_txid)
  const creditosAbertos = l.creditos.filter((c) => c.status === 'open' || c.status === 'chosen')

  return {
    geradoEm: new Date(agora).toISOString(),
    jogadores: {
      perfis: l.perfis.length,
      perfisNovos7d: l.perfis.filter((p) => recente(p.created_at, agora, 7)).length,
      checkinHoje: new Set(l.checkins.filter((c) => c.day === hoje).map((c) => c.wallet)).size,
      checkin7d: carteirasNoPeriodo(7),
      checkin30d: carteirasNoPeriodo(30),
    },
    licencas: {
      lotes: l.licencas.length,
      porTier: somaPor(l.licencas, (x) => x.tier ?? 'sem_tier', (x) => n(x.total_dog)),
      dogTotal: l.licencas.reduce((s, x) => s + n(x.total_dog), 0),
      atribuicoesPorOrigem: somaPor(l.atribuicoes, (x) => x.source ?? 'sem_origem', (x) => n(x.amount_dog)),
      atribuicoes7d: l.atribuicoes.filter((x) => recente(x.created_at, agora, 7)).length,
      pagamentosBtcPorStatus: somaPor(l.pagamentosBtc, (x) => x.status ?? 'sem_status', (x) => n(x.sats)),
      pagamentosBtc7d: l.pagamentosBtc.filter((x) => recente(x.first_seen_at, agora, 7)).length,
    },
    drops: {
      total: l.drops.length,
      pagos: l.drops.length - dropsAPagar.length,
      dogEntregue: l.drops.filter((d) => d.paid_txid).reduce((s, d) => s + n(d.amount), 0),
      // o mais antigo primeiro, com o prazo das 24 h do cartão do drop: o topo da caixaforte (fundador, 14/12).
      // Pagar: POST /api/caixaforte/drops/pago com o slot e o txid (lib/game/drop/pago.ts).
      aPagar: [...dropsAPagar].sort((a, b) => Date.parse(a.claimed_at) - Date.parse(b.claimed_at)).map((d) => {
        const prazo = Date.parse(d.claimed_at) + DIA_MS
        return {
          slot: d.slot, kind: d.kind, handle: handle.get(d.wallet) ?? null, wallet: d.wallet, lot: d.lot, amount: n(d.amount), claimedAt: d.claimed_at,
          prazo: Number.isFinite(prazo) ? new Date(prazo).toISOString() : null, atrasado: Number.isFinite(prazo) && agora > prazo,
        }
      }),
    },
    creditosPendentes: {
      pagos: l.creditos.filter((c) => c.status === 'paid').length,
      abertos: creditosAbertos.map((c) => ({
        id: c.id, handle: handle.get(c.wallet) ?? null, wallet: c.wallet, sats: n(c.sats), dog: n(c.dog_amount), reason: c.reason, lotId: c.lot_id,
        status: c.status, choice: c.choice, payoutAddress: c.payout_address, createdAt: c.created_at,
      })),
    },
    propriedades: {
      ativas: l.propriedades.filter((p) => p.state === 'active').length,
      lotesUnidos: l.propriedades.filter((p) => p.state === 'active').reduce((s, p) => s + (p.lots?.length ?? 0), 0),
    },
  }
}

export type ResumoOperacao = ReturnType<typeof resumirOperacao>

async function linhas<T>(q: PromiseLike<{ data: T[] | null; error: { message: string } | null }>, nome: string): Promise<T[]> {
  const { data, error } = await q
  if (error) throw new Error(`${nome}: ${error.message}`)
  return data ?? []
}

export async function lerOperacao(db: SupabaseClient, agora = Date.now()): Promise<ResumoOperacao> {
  const desde30 = new Date(agora - 31 * DIA_MS).toISOString().slice(0, 10)
  const [perfis, checkins, licencas, atribuicoes, pagamentosBtc, drops, creditos, propriedades] = await Promise.all([
    linhas(db.from('dogcity_profiles').select('address, handle, created_at').limit(TETO), 'perfis'),
    linhas(db.from('dogcity_game_checkins').select('wallet, day').gte('day', desde30).limit(TETO), 'checkins'),
    linhas(db.from('dogcity_lot_licence').select('lot_id, total_dog, tier').limit(TETO), 'licencas'),
    linhas(db.from('dogcity_licence_assignment').select('amount_dog, source, created_at').limit(TETO), 'atribuicoes'),
    linhas(db.from('dogcity_btc_payments').select('sats, status, first_seen_at').limit(TETO), 'pagamentos_btc'),
    linhas(db.from('dogcity_drop_claim').select('slot, kind, wallet, lot, amount, claimed_at, paid_txid').limit(TETO), 'drops'),
    linhas(
      db.from('dogcity_pending_credit').select('id, wallet, sats, dog_amount, reason, lot_id, status, choice, payout_address, created_at, paid_txid').limit(TETO),
      'creditos',
    ),
    linhas(db.from('dogcity_property').select('state, lots').limit(TETO), 'propriedades'),
  ])
  return resumirOperacao(
    { perfis, checkins, licencas, atribuicoes, pagamentosBtc, drops, creditos, propriedades } as LinhasOperacao,
    agora,
  )
}
