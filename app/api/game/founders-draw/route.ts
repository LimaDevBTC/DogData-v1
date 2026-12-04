/**
 * GET /api/game/founders-draw: estado e prova pública do sorteio dos Founders.
 * A semente só é publicada quando mempool.space e blockstream.info concordam.
 */
import { NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { foundersDraw } from '@/lib/game/founders-draw/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 10

const CORS = {
  'Access-Control-Allow-Origin': 'https://play.dogcity.space',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
} as const

async function handlesOf(addresses: string[]): Promise<Map<string, string>> {
  const keys = [...new Set(addresses.map((address) => address.toLowerCase()))]
  const { data, error } = await supabase.from('dogcity_profiles').select('address, handle').in('address', keys)
  if (error) throw new Error(`dogcity_profiles: ${error.message || 'database error'}`)

  const result = new Map<string, string>()
  for (const row of data ?? []) {
    if (typeof row.address !== 'string' || typeof row.handle !== 'string' || !row.handle.trim()) continue
    const requested = addresses.find((address) => address.toLowerCase() === row.address.toLowerCase())
    if (requested) result.set(requested, row.handle.trim())
  }
  return result
}

export async function GET() {
  const body = await foundersDraw({ handles: handlesOf })
  const seconds = body.seedHash ? 3600 : 15
  return NextResponse.json(body, {
    headers: { ...CORS, 'Cache-Control': `public, max-age=0, s-maxage=${seconds}` },
  })
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: { ...CORS, 'Access-Control-Max-Age': '86400' } })
}
