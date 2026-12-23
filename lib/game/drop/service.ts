// ═══════════════════════════════════════════════════════════════════════════
// OS DROPS DE 10.000 $DOG NO SERVIDOR: as regras, sem Next e sem rede (as rotas em app/api/game/drop* só põem a sessão,
// o freio e o corpo lido). O contrato exato (campos, ordem das conferências, códigos de recusa) é o de
// FRENTE_DROPS_0312.md. A carteira que chega aqui JÁ É a da sessão verificada, normalizada: nenhum endereço do corpo é lido.
//
// Nada on-chain: o claim só REGISTRA o ganhador "a pagar" (paid_txid nulo). O fundador paga depois, fora daqui.
// Tudo que vem do cliente é hostil: slot só na forma AAAA-MM-DD-noon|midnight e só o atual, x e z só números finitos
// dentro do mundo. FALHA FECHADA: sem DROP_SECRET não há lugar (current = null); sem resposta do mint não há prêmio (503).
// ═══════════════════════════════════════════════════════════════════════════
import { heldLotsOf, type MintHolder } from '@/lib/dog/licence-lot'
import { janela, janelaAtual, proximaJanela, type Janela } from './relogio'
import { pontoDoSlot, zonaDoSlot, type Ponto } from './lugar'
import { caixaEm, solturaDoSlot } from './deriva'
import type { ClaimRow, DropStore } from './store'

export interface Reply { status: number; body: Record<string, unknown> }
const reply = (status: number, body: Record<string, unknown>): Reply => ({ status, body })

export const PREMIO_DOG = 10_000
/** a caixa só abre a até isto do ponto (centro da caixa; ela tem 1,3 m de largura). 20/12: era 6 m, o fundador pediu colado na caixa */
export const RAIO_ABRIR_M = 2
/** o último ping do rastro tem de estar a até isto do ponto */
export const RAIO_RASTRO_M = 15
/** velocidade máxima plausível entre duas amostras (m/s) */
export const VEL_MAX = 70
/** quantos pings bons, e em que janela, provam o caminho */
export const PINGS_MIN = 3
export const JANELA_RASTRO_MS = 60_000
/** o mundo: |x| e |z| até isto */
export const MUNDO_MAX = 12_000
const DIA_MS = 86_400_000
export const HISTORICO = 60
/**
 * A SOLTURA sai junto com o cargueiro, que aparece 35 s antes da soltura e precisa dela para a rota. O POUSO (x, z, water) só sai
 * no landAt: na queda a API entrega só onde a caixa está agora (`box`), e o vento a leva (deriva.ts). Até 20/12 o pouso saía aqui.
 */
export const REVELA_ANTES_MS = 40_000

export interface DropDeps {
  store: DropStore
  now: () => number
  /** DROP_SECRET (null = sem lugar, current = null) */
  segredo: string | null
  /** os lotes que a carteira guarda agora, pelo mint; null = o mint não respondeu */
  holder: (wallet: string) => Promise<MintHolder | null>
  pontos?: readonly Ponto[]
}

/** carteira curta: bc1p…abcd */
export function carteiraCurta(w: string): string {
  return w.length > 10 ? `${w.slice(0, 4)}…${w.slice(-4)}` : w
}

const comArroba = (h: string | undefined): string | null => (h ? (h.startsWith('@') ? h : `@${h}`) : null)

const SLOT_FORMA = /^[0-9]{4}-[0-9]{2}-[0-9]{2}-(noon|midnight)$/

export type Acao = { ok: true; slot: string; x: number; z: number } | { ok: false }

/** o corpo de ping e claim: { slot, x, z }; qualquer coisa fora da forma é recusada */
export function parseAcao(body: unknown): Acao {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false }
  const b = body as Record<string, unknown>
  const { slot, x, z } = b
  if (typeof slot !== 'string' || slot.length > 32 || !SLOT_FORMA.test(slot) || !janela(slot)) return { ok: false }
  if (typeof x !== 'number' || typeof z !== 'number' || !Number.isFinite(x) || !Number.isFinite(z)) return { ok: false }
  if (Math.abs(x) > MUNDO_MAX || Math.abs(z) > MUNDO_MAX) return { ok: false }
  return { ok: true, slot, x, z }
}

const dist = (a: Ponto, b: Ponto) => Math.hypot(a.x - b.x, a.z - b.z)
/** velocidade (m/s) entre dois pings; o intervalo mínimo é 1 s, para dois pings colados não darem velocidade infinita */
const velocidade = (a: { x: number; z: number; at: number }, b: { x: number; z: number; at: number }) =>
  dist(a, b) / (Math.max(b.at - a.at, 1000) / 1000)

async function claimado(deps: DropDeps, slot: string): Promise<ClaimRow | null> {
  try { return await deps.store.claimOf(slot) } catch { return null }
}

/**
 * GET /api/game/drop -> 200 { now, current, next }
 * `current` só existe de announceAt a expiresAt e só com DROP_SECRET (x e z não saem antes do aviso); `claimed` traz
 * quem abriu até a caixa expirar.
 */
export async function readDrop(deps: DropDeps): Promise<Reply> {
  const now = deps.now()
  const atual = janelaAtual(now)
  const proxima = proximaJanela(now, atual)
  const ponto = atual ? pontoDoSlot(atual.slot, deps.segredo, deps.pontos) : null
  let current: Record<string, unknown> | null = null
  if (atual && ponto) {
    const soltura = now >= atual.dropAt - REVELA_ANTES_MS
    const pousou = now >= atual.landAt
    const caindo = now >= atual.dropAt && !pousou
    const s = soltura && deps.segredo ? solturaDoSlot(atual.slot, deps.segredo, ponto) : null
    const b = caindo && deps.segredo ? caixaEm(atual.slot, deps.segredo, ponto, atual.dropAt, atual.landAt, now) : null
    const r1 = (v: number) => Math.round(v * 10) / 10
    const c = await claimado(deps, atual.slot)
    let handle: string | null = null
    if (c) {
      try { handle = comArroba((await deps.store.handlesOf([c.wallet])).get(c.wallet)) } catch { handle = null }
    }
    current = {
      slot: atual.slot, kind: atual.kind, amount: PREMIO_DOG,
      announceAt: atual.announceAt, dropAt: atual.dropAt, landAt: atual.landAt, expiresAt: atual.expiresAt,
      zone: zonaDoSlot(atual.slot, deps.segredo, ponto),
      release: s ? { x: r1(s.x), z: r1(s.z) } : null,
      box: b ? { x: r1(b.x), z: r1(b.z), vx: Math.round(b.vx * 100) / 100, vz: Math.round(b.vz * 100) / 100 } : null,
      x: pousou ? ponto.x : null, z: pousou ? ponto.z : null,
      water: pousou ? ponto.agua === true : null,
      claimed: c ? { handle, wallet: carteiraCurta(c.wallet), at: c.at } : null,
    }
  }
  return reply(200, {
    now,
    current,
    next: proxima ? { slot: proxima.slot, kind: proxima.kind, announceAt: proxima.announceAt, dropAt: proxima.dropAt } : null,
  })
}

/**
 * POST /api/game/drop/ping { slot, x, z }
 * 200 { ok, accepted }   accepted false = amostra impossível (velocidade), descartada; a carteira fica suspeita no slot
 * 400 invalid_body; 409 not_open (o slot não é o atual)
 */
export async function pingDrop(deps: DropDeps, wallet: string, body: unknown): Promise<Reply> {
  const p = parseAcao(body)
  if (!p.ok) return reply(400, { error: 'invalid_body' })
  const now = deps.now()
  const atual = janelaAtual(now)
  if (!atual || atual.slot !== p.slot) return reply(409, { error: 'not_open' })
  const antes = await deps.store.lastPing(wallet, p.slot)
  const amostra = { x: p.x, z: p.z, at: now }
  if (antes && velocidade(antes, amostra) > VEL_MAX) {
    await deps.store.addPing(wallet, p.slot, { ...amostra, suspect: true })
    return reply(200, { ok: true, accepted: false })
  }
  await deps.store.addPing(wallet, p.slot, { ...amostra, suspect: false })
  return reply(200, { ok: true, accepted: true })
}

/**
 * POST /api/game/drop/claim { slot, x, z }, as conferências NESTA ordem:
 *   1 not_open 409 | 1b already_claimed 409 (a caixa ja' foi aberta) | 2 too_far 422 | 3 no_trail 422
 *   | 4 not_owner 403 (mint mudo: 503 not_ready) | 5 daily_limit 409 | 6 grava atômico: already_claimed 409 | sucesso 200
 *
 * 23/12/2026 (drop do meio-dia): quem chegou 8 s depois do ganhador ouviu "chegue andando ate' a caixa", porque a suspeita
 * vinha antes de saber que a caixa ja' tinha dono. Agora a caixa aberta responde primeiro. E a suspeita so' vale dentro da
 * janela do rastro (60 s): duas amostras 25 ms e 113 m afastadas logo ao chegar (duas abas na mesma carteira) bloqueavam a
 * carteira pelo slot inteiro, mesmo andando 2 minutos depois. O salto em si continua descartado (o rastro nao o usa).
 */
export async function claimDrop(deps: DropDeps, wallet: string, body: unknown): Promise<Reply> {
  const p = parseAcao(body)
  if (!p.ok) return reply(400, { error: 'invalid_body' })
  const now = deps.now()

  // 1. o slot é o atual e a caixa já tocou o chão (e ainda não expirou)
  const atual = janelaAtual(now)
  const ponto = atual ? pontoDoSlot(atual.slot, deps.segredo, deps.pontos) : null
  if (!atual || !ponto || atual.slot !== p.slot || now < atual.landAt || now >= atual.expiresAt) return reply(409, { error: 'not_open' })

  // 1b. a caixa ja' foi aberta: quem chega depois ouve isso, e nao uma recusa de caminho (a gravacao em 6 segue atomica)
  if (await claimado(deps, atual.slot)) return reply(409, { error: 'already_claimed' })

  // 2. a posição está a até RAIO_ABRIR_M (2 m) do ponto
  if (dist(p, ponto) > RAIO_ABRIR_M) return reply(422, { error: 'too_far' })

  // 3. o caminho: >= 3 pings bons nos últimos 60 s, cada passo <= 70 m/s, o último a até 15 m do ponto, sem salto nesses 60 s
  if (await deps.store.isSuspect(wallet, p.slot, now - JANELA_RASTRO_MS)) return reply(422, { error: 'no_trail' })
  const rastro = await deps.store.pingsSince(wallet, p.slot, now - JANELA_RASTRO_MS)
  if (rastro.length < PINGS_MIN) return reply(422, { error: 'no_trail' })
  for (let i = 1; i < rastro.length; i++) if (velocidade(rastro[i - 1], rastro[i]) > VEL_MAX) return reply(422, { error: 'no_trail' })
  if (dist(rastro[rastro.length - 1], ponto) > RAIO_RASTRO_M) return reply(422, { error: 'no_trail' })

  // 4. dono de lote agora, pelo mint; sem resposta dele, recusa (falha fechada)
  const h = await deps.holder(wallet)
  if (!h) return reply(503, { error: 'not_ready' })
  const lotes = heldLotsOf(h)
  if (lotes.length === 0) return reply(403, { error: 'not_owner' })

  // 5. um drop por dia UTC
  const dia0 = Math.floor(now / DIA_MS) * DIA_MS
  if (await deps.store.claimedBetween(wallet, dia0, dia0 + DIA_MS)) return reply(409, { error: 'daily_limit' })

  // 6. grava, atômico
  const r = await deps.store.claim({ slot: atual.slot, kind: atual.kind, wallet, lot: lotes[0], amount: PREMIO_DOG, x: ponto.x, z: ponto.z, at: now })
  if (r === 'already_claimed') return reply(409, { error: 'already_claimed' })
  if (r === 'daily_limit') return reply(409, { error: 'daily_limit' })
  return reply(200, { ok: true, amount: PREMIO_DOG, slot: atual.slot })
}

/** GET /api/game/drops -> 200 { drops: [{ slot, kind, amount, wallet, handle, at, paidTxid }] } os últimos 60 */
export async function readHistory(deps: Pick<DropDeps, 'store'>): Promise<Reply> {
  const linhas = await deps.store.history(HISTORICO)
  let handles = new Map<string, string>()
  try { handles = await deps.store.handlesOf(linhas.map((l) => l.wallet)) } catch { /* sem handle, a carteira curta basta */ }
  return reply(200, {
    drops: linhas.map((l) => ({
      slot: l.slot, kind: l.kind, amount: l.amount, wallet: carteiraCurta(l.wallet), handle: comArroba(handles.get(l.wallet)), at: l.at, paidTxid: l.paidTxid,
    })),
  })
}

export type { Janela }
