// OS TRÊS BLOCOS QUE FALTAVAM NA CAIXAFORTE (08/12/2026): vendas do mint, doações e embaixadores.
//
// Cada bloco é lido à parte e falha sozinho: se o mint ou o banco não responder, o bloco vem
// `{ ok: false, erro }` e o resto do resumo segue. As contas são puras e testadas; os leitores
// só buscam.
//
// - Vendas do mint: o mint guarda os pedidos no projeto Supabase dele. Ele expõe o resumo AGREGADO
//   em GET /api/mint/cron/sales-summary, com o mesmo segredo do feed da indicação (MINT_CRON_SECRET aqui).
// - Doações: a conta é a do placar público (/api/donate/leaderboard, livro do fundo + BTC creditado).
//   Não reescrevemos a conta: lemos a rota e resumimos.
// - Embaixadores: Ambassador points (migração 053, `ambassador_points_rows`), itens destravados e
//   indicações por lote creditadas.

import type { SupabaseClient } from '@supabase/supabase-js'

const HTTP_MS = 8_000
/** os marcos dos itens por Ambassador points (migração 053) */
export const MARCOS_EMBAIXADOR = { quad: 2_100, jet: 5_000, m4: 12_500 } as const
const TOP = 20

export type Bloco<T> = { ok: true; dados: T } | { ok: false; erro: string }

export async function bloco<T>(f: () => Promise<T>): Promise<Bloco<T>> {
  try {
    return { ok: true, dados: await f() }
  } catch (e) {
    return { ok: false, erro: (e as Error)?.message?.slice(0, 200) || 'falhou' }
  }
}

const n = (v: unknown): number => {
  const x = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(x) ? x : 0
}

async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(HTTP_MS), headers: { accept: 'application/json', ...headers } })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.json()
}

// ── vendas do mint ──────────────────────────────────────────────────────────

export async function lerVendasMint(env: Record<string, string | undefined> = process.env): Promise<unknown> {
  const segredo = env.MINT_CRON_SECRET?.trim()
  if (!segredo) throw new Error('MINT_CRON_SECRET não configurado')
  const origem = (env.DOGCITY_MINT_URL || 'https://mint.dogcity.space').replace(/\/+$/, '')
  const v = await getJson(`${origem}/api/mint/cron/sales-summary`, { authorization: `Bearer ${segredo}` })
  // o mint responde o resumo pronto; só confere a forma antes de repassar
  const o = v as { escrituras?: { entregues?: unknown } } | null
  if (!o || typeof o.escrituras?.entregues !== 'number') throw new Error('resposta inesperada do mint')
  return v
}

// ── doações ────────────────────────────────────────────────────────────────

interface PlacarDoacoes {
  goal?: unknown; total_received?: unknown; donor_count?: unknown; founders_count?: unknown
  leaderboard?: Array<{ rank?: unknown; address?: unknown; total?: unknown; txCount?: unknown; lastTx?: unknown; license?: unknown }>
  btc_licences?: unknown[]
  recent?: unknown[]
}

export function resumirDoacoes(p: PlacarDoacoes) {
  const lista = Array.isArray(p.leaderboard) ? p.leaderboard : []
  const porLicenca: Record<string, number> = {}
  for (const d of lista) {
    const k = typeof d.license === 'string' ? d.license : 'sem_licenca'
    porLicenca[k] = (porLicenca[k] ?? 0) + 1
  }
  return {
    meta: n(p.goal),
    totalRecebidoDog: n(p.total_received),
    doadores: n(p.donor_count) || lista.length,
    fundadores: n(p.founders_count),
    porLicenca,
    licencasSoBtc: Array.isArray(p.btc_licences) ? p.btc_licences.length : 0,
    top: lista.slice(0, TOP).map((d) => ({
      rank: n(d.rank), address: typeof d.address === 'string' ? d.address : null, dog: n(d.total), txs: n(d.txCount),
      ultima: typeof d.lastTx === 'string' ? d.lastTx : null, licenca: typeof d.license === 'string' ? d.license : null,
    })),
    recentes: Array.isArray(p.recent) ? p.recent.slice(0, TOP) : [],
  }
}

export async function lerDoacoes(origem: string): Promise<ReturnType<typeof resumirDoacoes>> {
  const v = (await getJson(`${origem.replace(/\/+$/, '')}/api/donate/leaderboard`)) as PlacarDoacoes | null
  if (!v || typeof v.total_received !== 'number') throw new Error('resposta inesperada do placar')
  return resumirDoacoes(v)
}

// ── embaixadores ───────────────────────────────────────────────────────────

export interface LinhasEmbaixadores {
  pontos: { wallet: string; pts: number | string | null; at: string | null }[]
  itens: { wallet: string; item: string; unlocked_at: string }[]
  recompensas: { side: string; status: string; credited: number | string | null; referrer_handle: string | null; created_at: string }[]
  perfis: { address: string; handle: string | null }[]
}

export function resumirEmbaixadores(l: LinhasEmbaixadores) {
  const handle = new Map(l.perfis.map((p) => [p.address, p.handle]))
  const ordenados = [...l.pontos].map((p) => ({ ...p, pts: n(p.pts) })).sort((a, b) => b.pts - a.pts)
  const itensPorTipo: Record<string, number> = {}
  for (const i of l.itens) itensPorTipo[i.item] = (itensPorTipo[i.item] ?? 0) + 1
  const recompensasPorStatus: Record<string, { quantas: number; pontos: number }> = {}
  for (const r of l.recompensas) {
    const o = (recompensasPorStatus[r.status] ??= { quantas: 0, pontos: 0 })
    o.quantas += 1
    o.pontos += n(r.credited)
  }
  return {
    carteiras: ordenados.length,
    pontos: ordenados.reduce((s, p) => s + p.pts, 0),
    noMarco: Object.fromEntries(
      Object.entries(MARCOS_EMBAIXADOR).map(([k, v]) => [k, ordenados.filter((p) => p.pts >= v).length]),
    ),
    itensLiberados: itensPorTipo,
    indicacoesDeLote: recompensasPorStatus,
    top: ordenados.slice(0, TOP).map((p) => ({ handle: handle.get(p.wallet) ?? null, wallet: p.wallet, pontos: p.pts, ultima: p.at })),
  }
}

async function linhas<T>(q: PromiseLike<{ data: T[] | null; error: { message: string } | null }>, nome: string): Promise<T[]> {
  const { data, error } = await q
  if (error) throw new Error(`${nome}: ${error.message}`)
  return data ?? []
}

export async function lerEmbaixadores(db: SupabaseClient): Promise<ReturnType<typeof resumirEmbaixadores>> {
  const [pontos, itens, recompensas, perfis] = await Promise.all([
    linhas(db.rpc('ambassador_points_rows', { p_period: 'all' }) as unknown as PromiseLike<{ data: LinhasEmbaixadores['pontos'] | null; error: { message: string } | null }>, 'ambassador_points_rows'),
    linhas(db.from('lot_referral_items').select('wallet, item, unlocked_at').limit(10_000), 'lot_referral_items'),
    linhas(db.from('lot_referral_rewards').select('side, status, credited, referrer_handle, created_at').limit(10_000), 'lot_referral_rewards'),
    linhas(db.from('dogcity_profiles').select('address, handle').limit(10_000), 'perfis'),
  ])
  return resumirEmbaixadores({ pontos, itens, recompensas, perfis } as LinhasEmbaixadores)
}
