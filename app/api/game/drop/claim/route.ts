/**
 * DROPS: abrir a caixa. Só REGISTRA o ganhador "a pagar": nada on-chain, nenhuma chave aqui.
 *
 * POST /api/game/drop/claim { slot, x, z }   (cookie de sessão dg_wallet)
 *   -> 200 { ok, amount, slot }
 *   As conferências, nesta ordem: 409 not_open | 409 already_claimed (caixa ja' aberta) | 422 too_far (> 2 m) | 422 no_trail | 403 not_owner (o mint não acha lote
 *   na carteira) ou 503 not_ready (o mint não respondeu: falha fechada) | 409 daily_limit | 409 already_claimed.
 *   400 invalid_json | invalid_body; 401; 413; 429 (10 por minuto por carteira)
 */
import type { NextRequest } from 'next/server'
import { comPrazo } from '@/lib/api/prazo'
import { respostaFreio } from '@/lib/seguranca/freio'
import { carteiraCurta, claimDrop } from '@/lib/game/drop/service'
import {
  carteiraPassouDoTeto, depsDeVerdade, ipPassouDoTeto, json, rateLimited, readBody, unauthenticated, unavailable, walletOf,
} from '@/lib/game/drop/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 10

export async function POST(req: NextRequest) {
  if (await ipPassouDoTeto(req, 'claim')) return respostaFreio()
  return comPrazo(async (signal) => {
    const wallet = await walletOf(req)
    if (!wallet) return unauthenticated()
    if (await carteiraPassouDoTeto('claim', wallet)) return rateLimited()
    const body = await readBody(req)
    if (!body.ok) return body.res
    const r = await claimDrop(depsDeVerdade(signal), wallet, body.value)
    // 23/12/2026: as recusas nao deixavam rastro (o drop do meio-dia teve dois jogadores na caixa e so' o ganhador no banco).
    // Uma linha por tentativa nos logs da Vercel: o slot, a carteira curta e o desfecho. Sem posicao e sem a carteira inteira.
    const slot = typeof (body.value as { slot?: unknown })?.slot === 'string' ? String((body.value as { slot: string }).slot).slice(0, 24) : '?'
    console.info(`[drop/claim] ${slot} ${carteiraCurta(wallet)} ${r.status} ${String((r.body as { error?: unknown }).error ?? 'ok')}`)
    return json(r.body, r.status)
  }, { ms: 8_000, falha: unavailable })
}
