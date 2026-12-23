// ═══════════════════════════════════════════════════════════════════════════
// O BANCO DOS DROPS (migração 059): os fios entre o serviço e dogcity_drop_claim / dogcity_drop_ping. O serviço só
// conhece a interface DropStore; o teste usa store-memory.ts. A gravação do ganhador é UMA função atômica do banco
// (dogcity_drop_claim_apply): o slot é chave primária e o dia UTC da carteira é índice único, então duas corridas
// nunca dão dois ganhadores nem dois prêmios no mesmo dia. Toda resposta do banco é lida com desconfiança: forma
// inesperada LANÇA (a rota responde 503).
// ═══════════════════════════════════════════════════════════════════════════
import type { SupabaseClient } from '@supabase/supabase-js'

export interface PingRow { x: number; z: number; at: number; suspect: boolean }

export interface ClaimRow {
  slot: string
  kind: 'noon' | 'midnight'
  wallet: string
  lot: string | null
  amount: number
  x: number
  z: number
  at: number
  paidTxid: string | null
}

export interface ClaimInput { slot: string; kind: 'noon' | 'midnight'; wallet: string; lot: string; amount: number; x: number; z: number; at: number }
export type ClaimResult = 'ok' | 'already_claimed' | 'daily_limit'

export interface DropStore {
  /** o último ping bom (não suspeito) da carteira no slot */
  lastPing(wallet: string, slot: string): Promise<PingRow | null>
  /** grava o ping (suspeito ou não) e poda para os últimos 120 da carteira no slot */
  addPing(wallet: string, slot: string, p: PingRow): Promise<void>
  /** os pings bons da carteira no slot desde `since` (ms), em ordem de tempo */
  pingsSince(wallet: string, slot: string, since: number): Promise<PingRow[]>
  /** a carteira já foi marcada suspeita neste slot? */
  /** alguma amostra impossivel no slot; com `since`, so' as de `since` em diante (a janela do rastro do claim) */
  isSuspect(wallet: string, slot: string, since?: number): Promise<boolean>
  /** a carteira ganhou algum drop entre [from, to) (ms)? */
  claimedBetween(wallet: string, from: number, to: number): Promise<boolean>
  /** grava o ganhador, atômico */
  claim(c: ClaimInput): Promise<ClaimResult>
  claimOf(slot: string): Promise<ClaimRow | null>
  history(limit: number): Promise<ClaimRow[]>
  /** os @handles das carteiras (dogcity_profiles); carteira sem handle não entra no mapa */
  handlesOf(wallets: string[]): Promise<Map<string, string>>
  /** marca o drop como pago (pago.ts), só se ainda não estava pago: true = esta chamada marcou */
  markPaid(slot: string, txid: string, paidAt: number): Promise<boolean>
}

const bad = (fn: string): never => { throw new Error(`${fn}: unexpected answer`) }

const num = (v: unknown, fn: string): number => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : bad(fn)
}

export function parseClaimResult(v: unknown): ClaimResult {
  return v === 'ok' || v === 'already_claimed' || v === 'daily_limit' ? v : bad('dogcity_drop_claim_apply')
}

export function claimRowDe(r: any): ClaimRow {
  const fn = 'dogcity_drop_claim'
  if (!r || typeof r !== 'object') return bad(fn)
  if (typeof r.slot !== 'string' || typeof r.wallet !== 'string') return bad(fn)
  if (r.kind !== 'noon' && r.kind !== 'midnight') return bad(fn)
  const at = Date.parse(String(r.claimed_at))
  if (!Number.isFinite(at)) return bad(fn)
  return {
    slot: r.slot, kind: r.kind, wallet: r.wallet, lot: typeof r.lot === 'string' ? r.lot : null,
    amount: num(r.amount, fn), x: num(r.x, fn), z: num(r.z, fn), at,
    paidTxid: typeof r.paid_txid === 'string' ? r.paid_txid : null,
  }
}

const COLS = 'slot, kind, wallet, lot, amount, x, z, claimed_at, paid_txid'

export function dropStore(db: SupabaseClient, signal?: AbortSignal): DropStore {
  // o supabase-js tipa abortSignal de formas diferentes por construtor de consulta; o resultado é lido e conferido adiante
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sig = (q: any): any => (signal ? q.abortSignal(signal) : q)
  const iso = (ms: number) => new Date(ms).toISOString()
  const pingDe = (r: any): PingRow => ({ x: num(r?.x, 'dogcity_drop_ping'), z: num(r?.z, 'dogcity_drop_ping'), at: Date.parse(String(r?.at)), suspect: r?.suspect === true })
  return {
    async lastPing(wallet, slot) {
      const { data, error } = await sig(db.from('dogcity_drop_ping').select('x, z, at, suspect')
        .eq('wallet', wallet).eq('slot', slot).eq('suspect', false).order('at', { ascending: false }).limit(1))
      if (error) throw new Error(`dogcity_drop_ping: ${error.message || 'database error'}`)
      if (!Array.isArray(data)) return bad('dogcity_drop_ping')
      return data.length ? pingDe(data[0]) : null
    },
    async addPing(wallet, slot, p) {
      let q = db.rpc('dogcity_drop_ping_add', { p_wallet: wallet, p_slot: slot, p_x: p.x, p_z: p.z, p_at: iso(p.at), p_suspect: p.suspect })
      if (signal) q = q.abortSignal(signal)
      const { error } = await q
      if (error) throw new Error(`dogcity_drop_ping_add: ${error.message || 'database error'}`)
    },
    async pingsSince(wallet, slot, since) {
      const { data, error } = await sig(db.from('dogcity_drop_ping').select('x, z, at, suspect')
        .eq('wallet', wallet).eq('slot', slot).eq('suspect', false).gte('at', iso(since)).order('at', { ascending: true }).limit(120))
      if (error) throw new Error(`dogcity_drop_ping: ${error.message || 'database error'}`)
      if (!Array.isArray(data)) return bad('dogcity_drop_ping')
      return data.map(pingDe)
    },
    async isSuspect(wallet, slot, since) {
      let q = db.from('dogcity_drop_ping').select('at', { count: 'exact', head: true })
        .eq('wallet', wallet).eq('slot', slot).eq('suspect', true)
      if (since !== undefined) q = q.gte('at', iso(since))
      const { count, error } = await sig(q)
      if (error) throw new Error(`dogcity_drop_ping: ${error.message || 'database error'}`)
      return (count ?? 0) > 0
    },
    async claimedBetween(wallet, from, to) {
      const { count, error } = await sig(db.from('dogcity_drop_claim').select('slot', { count: 'exact', head: true })
        .eq('wallet', wallet).gte('claimed_at', iso(from)).lt('claimed_at', iso(to)))
      if (error) throw new Error(`dogcity_drop_claim: ${error.message || 'database error'}`)
      return (count ?? 0) > 0
    },
    async claim(c) {
      let q = db.rpc('dogcity_drop_claim_apply', {
        p_slot: c.slot, p_kind: c.kind, p_wallet: c.wallet, p_lot: c.lot, p_amount: c.amount, p_x: c.x, p_z: c.z, p_at: iso(c.at),
      })
      if (signal) q = q.abortSignal(signal)
      const { data, error } = await q
      if (error) throw new Error(`dogcity_drop_claim_apply: ${error.message || 'database error'}`)
      return parseClaimResult(data)
    },
    async claimOf(slot) {
      const { data, error } = await sig(db.from('dogcity_drop_claim').select(COLS).eq('slot', slot).maybeSingle())
      if (error) throw new Error(`dogcity_drop_claim: ${error.message || 'database error'}`)
      return data ? claimRowDe(data) : null
    },
    async history(limit) {
      const { data, error } = await sig(db.from('dogcity_drop_claim').select(COLS).order('claimed_at', { ascending: false }).limit(limit))
      if (error) throw new Error(`dogcity_drop_claim: ${error.message || 'database error'}`)
      if (!Array.isArray(data)) return bad('dogcity_drop_claim')
      return data.map(claimRowDe)
    },
    async handlesOf(wallets) {
      const out = new Map<string, string>()
      const unicas = [...new Set(wallets)]
      if (unicas.length === 0) return out
      const { data, error } = await sig(db.from('dogcity_profiles').select('address, handle').in('address', unicas.map((w) => w.toLowerCase())))
      if (error) throw new Error(`dogcity_profiles: ${error.message || 'database error'}`)
      if (!Array.isArray(data)) return bad('dogcity_profiles')
      const porEndereco = new Map<string, string>()
      for (const r of data as Array<{ address?: unknown; handle?: unknown }>) {
        if (typeof r.address === 'string' && typeof r.handle === 'string' && r.handle.trim()) porEndereco.set(r.address, r.handle.trim())
      }
      for (const w of unicas) { const h = porEndereco.get(w.toLowerCase()); if (h) out.set(w, h) }
      return out
    },
    async markPaid(slot, txid, paidAt) {
      // `paid_txid is null` na mesma escrita: dois cliques (ou dois sócios) nunca sobrescrevem um pagamento
      const { data, error } = await sig(db.from('dogcity_drop_claim').update({ paid_txid: txid, paid_at: iso(paidAt) })
        .eq('slot', slot).is('paid_txid', null).select('slot'))
      if (error) throw new Error(`dogcity_drop_claim: ${error.message || 'database error'}`)
      if (!Array.isArray(data)) return bad('dogcity_drop_claim')
      return data.length === 1
    },
  }
}
