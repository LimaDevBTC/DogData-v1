/**
 * DROPS: o pingue de quem se aproxima da caixa (a prova do caminho que o claim confere).
 *
 * POST /api/game/drop/ping { slot, x, z }   (cookie de sessão dg_wallet)
 *   -> 200 { ok, accepted }   accepted false: a amostra era impossível (> 70 m/s desde a anterior), foi descartada e a
 *   carteira ficou marcada suspeita neste slot (o claim recusa com no_trail)
 *   400 invalid_json | invalid_body | too_large 413; 401; 409 not_open; 429; 503
 * O jogo chama a cada 5 s a até 400 m da caixa. Tudo que vem do cliente é hostil: só números finitos dentro do mundo.
 */
import type { NextRequest } from 'next/server'
import { comPrazo } from '@/lib/api/prazo'
import { respostaFreio } from '@/lib/seguranca/freio'
import { pingDrop } from '@/lib/game/drop/service'
import {
  carteiraPassouDoTeto, depsDeVerdade, ipPassouDoTeto, json, rateLimited, readBody, unauthenticated, unavailable, walletOf,
} from '@/lib/game/drop/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 10

export async function POST(req: NextRequest) {
  if (await ipPassouDoTeto(req, 'ping')) return respostaFreio()
  return comPrazo(async (signal) => {
    const wallet = await walletOf(req)
    if (!wallet) return unauthenticated()
    if (await carteiraPassouDoTeto('ping', wallet)) return rateLimited()
    const body = await readBody(req)
    if (!body.ok) return body.res
    const r = await pingDrop(depsDeVerdade(signal), wallet, body.value)
    return json(r.body, r.status)
  }, { ms: 6_000, falha: unavailable })
}
