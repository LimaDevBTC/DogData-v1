/**
 * DROPS: abrir a caixa. Só REGISTRA o ganhador "a pagar": nada on-chain, nenhuma chave aqui.
 *
 * POST /api/game/drop/claim { slot, x, z }   (cookie de sessão dg_wallet)
 *   -> 200 { ok, amount, slot }
 *   As conferências, nesta ordem: 409 not_open | 422 too_far (> 6 m) | 422 no_trail | 403 not_owner (o mint não acha lote
 *   na carteira) ou 503 not_ready (o mint não respondeu: falha fechada) | 409 daily_limit | 409 already_claimed.
 *   400 invalid_json | invalid_body; 401; 413; 429 (10 por minuto por carteira)
 */
import type { NextRequest } from 'next/server'
import { comPrazo } from '@/lib/api/prazo'
import { respostaFreio } from '@/lib/seguranca/freio'
import { claimDrop } from '@/lib/game/drop/service'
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
    return json(r.body, r.status)
  }, { ms: 8_000, falha: unavailable })
}
