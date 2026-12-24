// Um banco de MENTIRA que imita a migração 059, para os testes: o slot é chave única, a carteira tem no máximo um
// prêmio por dia UTC (a checagem e a escrita acontecem no mesmo passo síncrono, como a função atômica do banco), os pings
// são podados em 120 por carteira e slot.
import type { ClaimInput, ClaimResult, ClaimRow, DropStore, PingRow } from './store'

const dia = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export class MemoryDropStore implements DropStore {
  claims = new Map<string, ClaimRow>()
  pings = new Map<string, PingRow[]>()
  handles = new Map<string, string>()

  private k = (w: string, s: string) => `${w}|${s}`

  async lastPing(w: string, s: string) {
    const l = (this.pings.get(this.k(w, s)) ?? []).filter((p) => !p.suspect)
    return l.length ? l[l.length - 1] : null
  }
  async addPing(w: string, s: string, p: PingRow) {
    const l = this.pings.get(this.k(w, s)) ?? []
    l.push({ ...p })
    while (l.length > 120) l.shift()
    this.pings.set(this.k(w, s), l)
  }
  async pingsSince(w: string, s: string, since: number) {
    return (this.pings.get(this.k(w, s)) ?? []).filter((p) => !p.suspect && p.at >= since).sort((a, b) => a.at - b.at)
  }
  async isSuspect(w: string, s: string, since?: number) {
    return (this.pings.get(this.k(w, s)) ?? []).some((p) => p.suspect && (since === undefined || p.at >= since))
  }
  async claimedBetween(wallet: string, from: number, to: number) {
    return [...this.claims.values()].some((c) => c.wallet === wallet && c.at >= from && c.at < to)
  }
  async claim(c: ClaimInput): Promise<ClaimResult> {
    if ([...this.claims.values()].some((x) => x.wallet === c.wallet && dia(x.at) === dia(c.at))) return 'daily_limit'
    if (this.claims.has(c.slot)) return 'already_claimed'
    this.claims.set(c.slot, { slot: c.slot, kind: c.kind, wallet: c.wallet, lot: c.lot, amount: c.amount, x: c.x, z: c.z, at: c.at, paidTxid: null })
    return 'ok'
  }
  async claimOf(slot: string) {
    return this.claims.get(slot) ?? null
  }
  async history(limit: number) {
    return [...this.claims.values()].sort((a, b) => b.at - a.at).slice(0, limit)
  }
  /** quando foi marcado (o paid_at), para o teste conferir */
  pagoEm = new Map<string, number>()
  async markPaid(slot: string, txid: string, paidAt: number) {
    const c = this.claims.get(slot)
    if (!c || c.paidTxid) return false
    this.claims.set(slot, { ...c, paidTxid: txid })
    this.pagoEm.set(slot, paidAt)
    return true
  }
  async handlesOf(wallets: string[]) {
    const out = new Map<string, string>()
    for (const w of wallets) { const h = this.handles.get(w); if (h) out.set(w, h) }
    return out
  }
}
