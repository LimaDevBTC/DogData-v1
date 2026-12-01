// Rodar: npx tsx --test app/api/dogcity/referral-items/route.test.ts
// O CONTRATO da rota GET /api/dogcity/referral-items com o PostgREST de mentira (fetch trocado): `points` e `next` novos, os campos
// antigos intactos, 400 em endereço inválido, 503 com banco fora e a resposta de antes enquanto a migração 053 não existe.
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'http://supabase.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'

const ADDR = 'bc1p' + 'a'.repeat(58)
type Cenario = { perfil?: string; items?: string[]; owners?: number; rpc?: { status: number; body: unknown }; tabelas?: { status: number; body: unknown } }
let cenario: Cenario = {}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(typeof input === 'string' || input instanceof URL ? input : input.url)
  if (cenario.tabelas) return json(cenario.tabelas.status, cenario.tabelas.body)
  if (url.includes('/rpc/ambassador_points')) return json(cenario.rpc?.status ?? 200, cenario.rpc?.body ?? 0)
  if (url.includes('/dogcity_profiles')) return json(200, cenario.perfil === undefined ? [] : [{ address: cenario.perfil }])
  if (url.includes('/lot_referral_items')) return json(200, (cenario.items ?? []).map((item) => ({ item })))
  if (url.includes('/lot_referral_rewards')) {
    const n = cenario.owners ?? 0
    return init?.method === 'HEAD' ? new Response(null, { status: 200, headers: { 'content-range': `*/${n}` } }) : json(200, [], { 'content-range': `*/${n}` })
  }
  return json(404, {})
}) as typeof fetch

async function chama(address: string | null) {
  const { GET } = await import('./route')
  const { NextRequest } = await import('next/server')
  const q = address === null ? '' : `?address=${address}`
  const res = await GET(new NextRequest(`http://localhost/api/dogcity/referral-items${q}`))
  return { status: res.status, body: await res.json() as Record<string, unknown> }
}

test('devolve points e next, mantendo lotsReferred e items', async () => {
  cenario = { items: ['quad'], owners: 2, rpc: { status: 200, body: 3230 } }
  const r = await chama(ADDR)
  assert.equal(r.status, 200)
  assert.deepEqual(r.body, { address: ADDR, lotsReferred: 2, items: ['quad'], points: 3230, next: { item: 'jet', need: 5000 } })
})

test('sem item: o próximo é o quad no marco de 2.100', async () => {
  cenario = { items: [], owners: 0, rpc: { status: 200, body: 2050 } }
  const r = await chama(ADDR)
  assert.deepEqual([r.body.points, r.body.next, r.body.items], [2050, { item: 'quad', need: 2100 }, []])
})

test('todos os itens: next é null; points inválido vira 0', async () => {
  cenario = { items: ['m4', 'quad', 'jet'], owners: 0, rpc: { status: 200, body: 13000 } }
  const r = await chama(ADDR)
  assert.deepEqual([r.body.items, r.body.next], [['quad', 'jet', 'm4'], null])
  cenario = { items: [], rpc: { status: 200, body: null } }
  assert.equal((await chama(ADDR)).body.points, 0)
})

test('endereço inválido ou ausente: 400', async () => {
  for (const a of ['x', null, 'bc1' + 'z'.repeat(5)]) assert.equal((await chama(a)).status, 400, String(a))
})

test('migração 053 ainda não aplicada (função inexistente): responde como antes, sem 500', async () => {
  cenario = { items: ['quad'], owners: 3, rpc: { status: 404, body: { code: 'PGRST202', message: 'function not found' } } }
  const r = await chama(ADDR)
  assert.equal(r.status, 200)
  assert.deepEqual(r.body, { address: ADDR, lotsReferred: 3, items: ['quad'] })
})

test('banco fora: 503; tabela da 043 ausente: lista vazia como antes', async () => {
  cenario = { tabelas: { status: 500, body: { code: 'XX000', message: 'boom' } } }
  assert.equal((await chama(ADDR)).status, 503)
  cenario = { tabelas: { status: 404, body: { code: '42P01', message: 'missing' } } }
  const r = await chama(ADDR)
  assert.deepEqual([r.status, r.body], [200, { address: ADDR, lotsReferred: 0, items: [] }])
})

// 27/11 e 01/12/2026: a busca por @handle, para o jogo saber o item de uma pessoa sem receber o endereço dela
async function chamaHandle(handle: string) {
  const { GET } = await import('./route')
  const { NextRequest } = await import('next/server')
  const res = await GET(new NextRequest(`http://localhost/api/dogcity/referral-items?handle=${encodeURIComponent(handle)}`))
  return { status: res.status, body: await res.json() as Record<string, unknown> }
}

test('por handle: devolve só handle e items, na ordem dos marcos, sem endereço, pontos nem next', async () => {
  cenario = { perfil: ADDR, items: ['jet', 'quad'], owners: 9, rpc: { status: 200, body: 9999 } }
  const r = await chamaHandle('@JDog')
  assert.equal(r.status, 200)
  assert.deepEqual(r.body, { handle: 'jdog', items: ['quad', 'jet'] })
})

test('por handle: sem perfil devolve items vazio; handle inválido é 400', async () => {
  cenario = { items: ['quad'] }
  assert.deepEqual((await chamaHandle('ninguem')).body, { handle: 'ninguem', items: [] })
  assert.equal((await chamaHandle('a b')).status, 400)
})
