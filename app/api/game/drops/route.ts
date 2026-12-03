/**
 * DROPS: o histórico. Público.
 *
 * GET /api/game/drops -> 200 { drops: [{ slot, kind, amount, wallet (curta), handle, at, paidTxid }] }  os últimos 60 com ganhador
 * Serve a página de drops e o post do X. paidTxid é null até o fundador pagar.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { comPrazo } from '@/lib/api/prazo'
import { respostaFreio } from '@/lib/seguranca/freio'
import { readHistory } from '@/lib/game/drop/service'
import { depsDeVerdade, ipPassouDoTeto, unavailable } from '@/lib/game/drop/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 10

export async function GET(req: NextRequest) {
  if (await ipPassouDoTeto(req, 'history')) return respostaFreio()
  return comPrazo(async (signal) => {
    const r = await readHistory(depsDeVerdade(signal))
    return NextResponse.json(r.body, { status: r.status, headers: { 'Cache-Control': 'public, max-age=15, s-maxage=15' } })
  }, { ms: 6_000, falha: unavailable })
}
