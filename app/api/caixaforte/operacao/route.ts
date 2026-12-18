/**
 * GET /api/caixaforte/operacao -> o resumo da operação do jogo (lib/caixaforte/operacao.ts).
 *
 * Lê quem pode ler relatórios: a caixaforte pela chave (lib/admin/caixaforte.ts) ou o admin de
 * carteira provada. O resto vê 404. Sem cache: a resposta tem carteiras da fila do que falta pagar.
 *
 * Junto vêm os três blocos de lib/caixaforte/extras.ts (vendas do mint, doações e embaixadores) e a jornada
 * de cada Citizen (lib/caixaforte/citizens.ts), cada um `{ ok, dados }` ou `{ ok: false, erro }`: um bloco que
 * falha não derruba os outros.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { podeLerRelatorios } from '@/lib/admin/caixaforte'
import { lerOperacao } from '@/lib/caixaforte/operacao'
import { bloco, lerDoacoes, lerEmbaixadores, lerVendasMint } from '@/lib/caixaforte/extras'
import { lerCitizens } from '@/lib/caixaforte/citizens'
import { supabase } from '@/lib/supabase'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 30

const NO_STORE = { 'Cache-Control': 'private, no-store' }

export async function GET(req: NextRequest) {
  if (!(await podeLerRelatorios(req))) return new NextResponse(null, { status: 404, headers: NO_STORE })
  try {
    const [operacao, vendasMint, doacoes, embaixadores, citizens] = await Promise.all([
      lerOperacao(supabase),
      bloco(() => lerVendasMint()),
      bloco(() => lerDoacoes(new URL(req.url).origin)),
      bloco(() => lerEmbaixadores(supabase)),
      bloco(() => lerCitizens(supabase)),
    ])
    return NextResponse.json({ ...operacao, vendasMint, doacoes, embaixadores, citizens }, { headers: NO_STORE })
  } catch {
    return NextResponse.json({ error: 'db_unavailable' }, { status: 503, headers: NO_STORE })
  }
}
