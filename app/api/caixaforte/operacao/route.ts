/**
 * GET /api/caixaforte/operacao -> o resumo da operação do jogo (lib/caixaforte/operacao.ts).
 *
 * Lê quem pode ler relatórios: a caixaforte pela chave (lib/admin/caixaforte.ts) ou o admin de
 * carteira provada. O resto vê 404. Sem cache: a resposta tem carteiras da fila do que falta pagar.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { podeLerRelatorios } from '@/lib/admin/caixaforte'
import { lerOperacao } from '@/lib/caixaforte/operacao'
import { supabase } from '@/lib/supabase'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 15

const NO_STORE = { 'Cache-Control': 'private, no-store' }

export async function GET(req: NextRequest) {
  if (!(await podeLerRelatorios(req))) return new NextResponse(null, { status: 404, headers: NO_STORE })
  try {
    return NextResponse.json(await lerOperacao(supabase), { headers: NO_STORE })
  } catch {
    return NextResponse.json({ error: 'db_unavailable' }, { status: 503, headers: NO_STORE })
  }
}
