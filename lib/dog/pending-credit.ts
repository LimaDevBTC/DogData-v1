// Crédito pendente por carteira: validação de endereço de pagamento e a regra da escolha (rota /api/dogcity/pending-credit).
//
// A regra mora aqui, sem banco e sem rede: o `store` é injetado (a rota usa o Supabase, o teste usa memória).

export type Choice = 'btc' | 'dog_fixed' | 'dog_today'
export const CHOICES: readonly Choice[] = ['btc', 'dog_fixed', 'dog_today']

export interface PendingCredit {
  id: string
  wallet: string
  sats: number
  dogAmount: number
  reason: string
  lotId: string | null
  status: 'open' | 'chosen' | 'paid' | 'cancelled'
  choice: Choice | null
  payoutAddress: string | null
  createdAt: string | null
}

// --- bech32 (BIP-173) e bech32m (BIP-350), só mainnet ---------------------------------------------------------------------
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
const CONST_BECH32 = 1
const CONST_BECH32M = 0x2bc830a3

function polymod(values: number[]): number {
  let chk = 1
  for (const v of values) {
    const top = chk >>> 25
    chk = ((chk & 0x1ffffff) << 5) ^ v
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i]
  }
  return chk >>> 0
}
const hrpExpand = (hrp: string) => [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)]

/** Decodifica uma string bech32/bech32m: { hrp, data (5 bits, sem a soma), spec } ou null se o formato ou a soma não bate. */
export function decodeBech32(str: string): { hrp: string; data: number[]; spec: 'bech32' | 'bech32m' } | null {
  if (typeof str !== 'string' || str.length < 8 || str.length > 90) return null
  if (str !== str.toLowerCase() && str !== str.toUpperCase()) return null // caixa misturada é inválida
  const s = str.toLowerCase()
  const pos = s.lastIndexOf('1')
  if (pos < 1 || pos + 7 > s.length) return null
  const hrp = s.slice(0, pos)
  const data: number[] = []
  for (const c of s.slice(pos + 1)) {
    const i = CHARSET.indexOf(c)
    if (i < 0) return null
    data.push(i)
  }
  const m = polymod([...hrpExpand(hrp), ...data])
  const spec = m === CONST_BECH32 ? 'bech32' : m === CONST_BECH32M ? 'bech32m' : null
  if (!spec) return null
  return { hrp, data: data.slice(0, -6), spec }
}

/** SegWit v0 mainnet (P2WPKH 42 chars ou P2WSH 62): bc1q..., bech32 com soma válida e programa de 20 ou 32 bytes. */
export function isSegwitV0Mainnet(addr: unknown): boolean {
  if (typeof addr !== 'string' || (addr.length !== 42 && addr.length !== 62)) return false
  const d = decodeBech32(addr)
  if (!d || d.hrp !== 'bc' || d.spec !== 'bech32' || d.data[0] !== 0) return false
  return programBytes(d.data.slice(1)) === (addr.length === 42 ? 20 : 32)
}

/** Taproot mainnet (v1): bc1p..., bech32m com soma válida e programa de 32 bytes (62 chars). */
export function isTaprootMainnet(addr: unknown): boolean {
  if (typeof addr !== 'string' || addr.length !== 62) return false
  const d = decodeBech32(addr)
  if (!d || d.hrp !== 'bc' || d.spec !== 'bech32m' || d.data[0] !== 1) return false
  return programBytes(d.data.slice(1)) === 32
}

// quantos bytes cabem nos grupos de 5 bits (conversão 5 -> 8 sem sobra de bits não nulos); -1 se o preenchimento é inválido
function programBytes(groups: number[]): number {
  let acc = 0, bits = 0, n = 0
  for (const g of groups) {
    acc = (acc << 5) | g
    bits += 5
    while (bits >= 8) { bits -= 8; n++; acc &= (1 << bits) - 1 }
  }
  return bits >= 5 || acc !== 0 ? -1 : n
}

/** O endereço certo para cada escolha: btc recebe em SegWit v0, os dois modos em $DOG recebem em Taproot. */
export function addressFitsChoice(choice: Choice, addr: unknown): boolean {
  return choice === 'btc' ? isSegwitV0Mainnet(addr) : isTaprootMainnet(addr)
}

// --- a escolha ---------------------------------------------------------------------------------------------------------------
export interface PendingStore {
  /** o crédito pelo id (qualquer status) ou null */
  get(id: string): Promise<PendingCredit | null>
  /** grava a escolha SÓ se o crédito ainda estiver 'open' ou 'chosen' (troca condicional); devolve a linha nova ou null */
  choose(id: string, choice: Choice, payoutAddress: string, at: string): Promise<PendingCredit | null>
}

export type ChooseResult =
  | { ok: true; credit: PendingCredit }
  | { ok: false; error: 'bad_choice' | 'bad_address' | 'not_found' | 'already_paid' }

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export async function escolherCredito(
  store: PendingStore,
  address: string,
  body: { id?: unknown; choice?: unknown; payoutAddress?: unknown },
  now: () => string = () => new Date().toISOString(),
): Promise<ChooseResult> {
  const choice = typeof body.choice === 'string' && (CHOICES as readonly string[]).includes(body.choice) ? (body.choice as Choice) : null
  if (!choice) return { ok: false, error: 'bad_choice' }
  const payout = typeof body.payoutAddress === 'string' ? body.payoutAddress.trim() : ''
  if (!addressFitsChoice(choice, payout)) return { ok: false, error: 'bad_address' }
  const id = typeof body.id === 'string' ? body.id.trim() : ''
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return { ok: false, error: 'not_found' }
  const c = await store.get(id)
  // crédito de outra carteira e crédito cancelado respondem igual a "não existe": não revela o que a carteira não vê
  if (!c || !same(c.wallet, address) || c.status === 'cancelled') return { ok: false, error: 'not_found' }
  if (c.status === 'paid') return { ok: false, error: 'already_paid' }
  const novo = await store.choose(id, choice, payout.toLowerCase(), now()) // bech32 é canonicamente minúsculo
  if (!novo) return { ok: false, error: 'already_paid' } // foi pago entre a leitura e a gravação
  return { ok: true, credit: novo }
}

/** A forma pública do crédito (sem a carteira). */
export function publicCredit(c: PendingCredit) {
  return {
    id: c.id, sats: c.sats, dogAmount: c.dogAmount, reason: c.reason, lotId: c.lotId,
    status: c.status, choice: c.choice, payoutAddress: c.payoutAddress, createdAt: c.createdAt,
  }
}
