import { NextResponse } from 'next/server'

// 29/11/2026: a Bitget deslistou o DOG. Esta rota não consulta mais a Bitget (cada chamada terminava em erro no
// registro, e a falha devolvia um preço fixo antigo com 503) e responde 410 Gone a quem ainda a chama, sem ir à rede.
// Saiu do painel de preços, do índice da API, das capacidades do agente, do OpenAPI, do bots.md, do llms.txt e do sitemap.
export const dynamic = 'force-static'

const BODY = {
  exchange: 'bitget',
  type: 'cex' as const,
  chain: null,
  pair: 'DOG/USDT',
  price_usd: null,
  delisted: true,
  error: 'DOG is no longer listed on Bitget. This endpoint is retired.',
  alternatives: ['/api/price/kraken', '/api/price/gateio', '/api/price/mexc'],
}

export async function GET() {
  return NextResponse.json(BODY, {
    status: 410,
    headers: { 'Cache-Control': 'public, max-age=3600, s-maxage=86400' },
  })
}
