import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { podeLerRelatorios } from '@/lib/admin/caixaforte'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// Quadro "DogCity funnel" do painel: aparelhos distintos por passo, 7 ou 14 dias.
// A tabela de eventos e grande, entao: (1) so admin; (2) so 7 ou 14 dias; (3) uma funcao do banco que filtra por
// data e por nome de evento (migracao 056, so leitura); (4) o resultado fica 10 minutos em memoria, por janela,
// e quem chega com o cache quente nao toca o banco; (5) prazo de 12 s, como o /api/analytics/report.

const PRAZO_MS = 12_000
const TTL_MS = 10 * 60_000

type Passos = Record<string, number>
const cache = new Map<number, { em: number; dados: { dias: number; passos: Passos } }>()

export async function GET(req: NextRequest) {
  if (!(await podeLerRelatorios(req))) return new NextResponse(null, { status: 404 })

  const pedido = parseInt(new URL(req.url).searchParams.get('days') ?? '7', 10)
  const dias = pedido === 14 ? 14 : 7

  const quente = cache.get(dias)
  if (quente && Date.now() - quente.em < TTL_MS) {
    return NextResponse.json({ ...quente.dados, cache: true }, { headers: { 'Cache-Control': 'no-store' } })
  }

  const prazo = new Promise<null>((res) => setTimeout(() => res(null), PRAZO_MS))
  const leitura = Promise.resolve(supabase.rpc('analytics_dogcity_funnel', { p_days: dias })).then(({ data, error }) => {
    if (error || !data) {
      console.error('[analytics/dogcity-funnel]', error?.message ?? 'sem dados')
      return null
    }
    return data as { dias: number; passos: Passos }
  }).catch(() => null)

  const dados = await Promise.race([leitura, prazo])
  if (!dados) {
    // sem cache velho para devolver: o quadro mostra "unavailable" e tenta de novo na próxima abertura
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
  cache.set(dias, { em: Date.now(), dados })
  return NextResponse.json({ ...dados, cache: false }, { headers: { 'Cache-Control': 'no-store' } })
}
