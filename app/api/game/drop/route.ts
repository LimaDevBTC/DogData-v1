/**
 * DROPS DE 10.000 $DOG: a caixa de agora e a próxima. Público.
 *
 * GET /api/game/drop -> 200 { now, current, next }
 *   current: null fora de announceAt..expiresAt (e sem DROP_SECRET no servidor: falha fechada); com ele { slot, kind, amount,
 *   announceAt, dropAt, landAt, expiresAt, x, z, claimed: null | { handle, wallet (curta), at } }. Tempos em ms (época Unix).
 *   429 do freio por IP; 503 se o prazo estoura. Cache de no máximo 2 s.
 * Contrato: FRENTE_DROPS_0312.md.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { comPrazo } from '@/lib/api/prazo'
import { respostaFreio } from '@/lib/seguranca/freio'
import { readDrop } from '@/lib/game/drop/service'
import { depsDeVerdade, ipPassouDoTeto, unavailable } from '@/lib/game/drop/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 10

export async function GET(req: NextRequest) {
  if (await ipPassouDoTeto(req, 'read')) return respostaFreio()
  return comPrazo(async (signal) => {
    const r = await readDrop(depsDeVerdade(signal))
    return NextResponse.json(r.body, { status: r.status, headers: { 'Cache-Control': 'public, max-age=2, s-maxage=2' } })
  }, { ms: 6_000, falha: unavailable })
}
