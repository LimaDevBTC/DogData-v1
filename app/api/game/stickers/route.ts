/**
 * OS STICKERS NUMERADOS DO DOG (migração 069): o presente do Papai Noel da praça (o comum, 50) e o prêmio das missões de Natal (um dos
 * dois raros, 25 de cada). Só do jogo: nada on-chain, sem $DOG e sem DC Points.
 *
 * GET  /api/game/stickers -> 200 { edition, open, runs, stickers: [{ design, number, day }] }   (os da carteira da sessão)
 * POST /api/game/stickers { kind: 'gift' | 'mission' }
 *   -> 200 { status: 'new' | 'already' | 'sold_out' | 'gift_first', sticker: { design, number, day } | null }
 *   400 sem kind; 401 sem sessão; 409 { error: 'closed' } fora da edição; 429 (IP); 503 sem o banco ou sem a migração. O dia, o modelo e
 *   o número são do servidor. As missões são marcadas no aparelho: o servidor confia no pedido, mas só dá um raro a quem tem o comum.
 */
import type { NextRequest } from 'next/server'
import { comPrazo } from '@/lib/api/prazo'
import { supabase } from '@/lib/supabase'
import { passouDoTeto, respostaFreio } from '@/lib/seguranca/freio'
import { json, unauthenticated, unavailable, walletOf } from '@/lib/game/points/http'
import { gameDay } from '@/lib/game/checkin'
import { EDITION, editionOpen, readClaim, readKind, readSticker } from '@/lib/game/stickers/regras'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 10

export async function GET(req: NextRequest) {
  if (await passouDoTeto(req, 'stickers:read', 120)) return respostaFreio()
  return comPrazo(async (signal) => {
    const wallet = await walletOf(req)
    if (!wallet) return unauthenticated()
    const { data, error } = await supabase.from('dogcity_stickers').select('design, number, day')
      .eq('edition', EDITION.id).eq('wallet', wallet).order('day').limit(EDITION.runs.length).abortSignal(signal)
    if (error) throw error
    const stickers = (data ?? []).map(readSticker).filter((s) => s !== null)
    return json({ edition: EDITION.id, open: editionOpen(gameDay()), runs: EDITION.runs, stickers }, 200)
  }, { ms: 8_000, falha: unavailable })
}

export async function POST(req: NextRequest) {
  if (await passouDoTeto(req, 'stickers:claim', 30)) return respostaFreio()
  return comPrazo(async (signal) => {
    const wallet = await walletOf(req)
    if (!wallet) return unauthenticated()
    const kind = readKind(await req.json().catch(() => null))
    if (!kind) return json({ error: 'invalid' }, 400)
    const day = gameDay()
    if (!editionOpen(day)) return json({ error: 'closed' }, 409)
    const { data, error } = await supabase.rpc('dogcity_sticker_claim', { p_edition: EDITION.id, p_wallet: wallet, p_day: day, p_kind: kind }).abortSignal(signal)
    if (error) throw error
    const r = readClaim(data)
    return r ? json(r, 200) : unavailable()
  }, { ms: 8_000, falha: unavailable })
}
