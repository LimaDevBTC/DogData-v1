/**
 * GET /api/dogcity/referral-items?address=<endereço>   (pública, sem segredo, cache curto)
 *   -> 200 { address, lotsReferred, items: ["quad" | "jet" | "m4", ...], points, next: { item, need } | null }
 * GET /api/dogcity/referral-items?handle=<@handle>   (27/11/2026: para o jogo achar o item de uma pessoa sem ligar handle a endereço)
 *   -> 200 { handle, items: [...] }   SEM o endereço, sem pontos e sem `next` (nada da carteira sai numa rota pública por handle);
 *      handle sem perfil: items [] (igual a quem não tem item); handle inválido: 400. Os itens são os da carteira do perfil
 *      (dogcity_profiles). `?address=` segue como era; com os dois, vale o address.
 * Contrato: /dogcity/docs#referrals. Os itens são destravados por AMBASSADOR POINTS (marcos 2.100 quad, 5.000 jet, 12.500 m4,
 * lib/lot-referral/rules.ts) e ficam com a carteira que os conquistou (lot_referral_items, migrações 043 e 053).
 * `points` = o contador do programa (função ambassador_points, migração 053); `next` = o próximo item e o marco em pontos
 * (`need`), ou null quando todos estão destravados. `lotsReferred` e `items` seguem como antes (o jogo antigo só os lê).
 * Endereço inválido: 400. Sem dado, ou migração ainda não aplicada: { lotsReferred: 0, items: [] }; se só a 053 faltar, a
 * resposta é a de antes (sem `points` nem `next`). Banco fora: 503.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { normalizeAddress } from '@/lib/dog/licence-btc'
import { AMBASSADOR_ITEM_MARKS, parseItemsHandle, type RefItem } from '@/lib/lot-referral/rules'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 10

const CACHE = { 'Cache-Control': 'public, s-maxage=20, stale-while-revalidate=20' }
const NO_STORE = { 'Cache-Control': 'no-store' }
const MISSING = ['42P01', '42703', '42883', 'PGRST205', 'PGRST202']

async function byHandle(handleRaw: string | null) {
  const handle = parseItemsHandle(handleRaw)
  if (!handle) return NextResponse.json({ error: 'invalid handle' }, { status: 400, headers: NO_STORE })
  const prof = await supabase.from('dogcity_profiles').select('address').eq('handle', handle).maybeSingle()
  if (prof.error) {
    if (MISSING.includes(String(prof.error.code ?? ''))) return NextResponse.json({ handle, items: [] }, { headers: CACHE })
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: NO_STORE })
  }
  const wallet = normalizeAddress((prof.data as { address?: string } | null)?.address ?? null)
  if (!wallet) return NextResponse.json({ handle, items: [] }, { headers: CACHE })
  const items = await supabase.from('lot_referral_items').select('item').eq('wallet', wallet)
  if (items.error) {
    if (MISSING.includes(String(items.error.code ?? ''))) return NextResponse.json({ handle, items: [] }, { headers: CACHE })
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: NO_STORE })
  }
  const have = new Set(((items.data ?? []) as Array<{ item: string }>).map((r) => r.item))
  // a mesma ordem da rota por endereço: quad, jet, m4
  const ordered: RefItem[] = AMBASSADOR_ITEM_MARKS.filter((t) => have.has(t.item)).map((t) => t.item)
  return NextResponse.json({ handle, items: ordered }, { headers: CACHE })
}

export async function GET(req: NextRequest) {
  if (!req.nextUrl.searchParams.has('address') && req.nextUrl.searchParams.has('handle')) return byHandle(req.nextUrl.searchParams.get('handle'))
  const address = normalizeAddress(req.nextUrl.searchParams.get('address'))
  if (!address) return NextResponse.json({ error: 'invalid Bitcoin address' }, { status: 400, headers: NO_STORE })
  const [items, count, pts] = await Promise.all([
    supabase.from('lot_referral_items').select('item').eq('wallet', address),
    supabase.from('lot_referral_rewards').select('order_id', { count: 'exact', head: true }).eq('wallet', address).eq('side', 'owner').eq('status', 'credited'),
    supabase.rpc('ambassador_points', { p_wallet: address }),
  ])
  for (const e of [items.error, count.error]) {
    if (!e) continue
    if (MISSING.includes(String(e.code ?? ''))) return NextResponse.json({ address, lotsReferred: 0, items: [] }, { headers: CACHE })
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: NO_STORE })
  }
  const have = new Set(((items.data ?? []) as Array<{ item: string }>).map((r) => r.item))
  const ordered: RefItem[] = AMBASSADOR_ITEM_MARKS.filter((t) => have.has(t.item)).map((t) => t.item)
  const base = { address, lotsReferred: count.count ?? 0, items: ordered }
  // a 053 ainda não aplicada (função inexistente): responde como antes, sem 500
  if (pts.error) {
    if (MISSING.includes(String(pts.error.code ?? ''))) return NextResponse.json(base, { headers: CACHE })
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: NO_STORE })
  }
  const n = Number(pts.data)
  const points = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
  // `next` olha os itens que a carteira já tem (um item dado à mão conta), não só os pontos
  const nextMark = AMBASSADOR_ITEM_MARKS.find((t) => !have.has(t.item))
  const next = nextMark ? { item: nextMark.item, need: nextMark.points } : null
  return NextResponse.json({ ...base, points, next }, { headers: CACHE })
}
