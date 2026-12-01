// Rodar: npx tsx --test app/api/dogcity/jetpack/route.test.ts
// A rota de verdade (os fios reais: Supabase, Upstash, a sessao dg_wallet), com a rede trocada por um fetch que so' conta:
// sem DOGCITY_JETPACK=1 ela responde 503 `disabled`, e ligada sem sessao responde 401 `unauthenticated`, as duas SEM tocar
// em Redis nem em banco. O resto do contrato (corpos, erros, freios) esta' em lib/game/jetpack/rota.test.ts, sem rede.
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'http://supabase.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'
process.env.UPSTASH_KV_REST_API_URL = 'https://upstash.test'
process.env.UPSTASH_KV_REST_API_TOKEN = 'test-token'

let rede = 0
globalThis.fetch = (async () => {
  rede++
  return new Response('{}', { status: 500 })
}) as typeof fetch

const URL_ROTA = 'http://localhost/api/dogcity/jetpack'
const START = JSON.stringify({ op: 'start', nonce: 'aba-aaaaaaaa', pos: { x: 0, y: 10, z: 0 } })

async function chama(metodo: 'GET' | 'POST', corpo?: string) {
  const rota = await import('./route')
  const { NextRequest } = await import('next/server')
  const req = new NextRequest(URL_ROTA, metodo === 'POST' ? { method: 'POST', body: corpo, headers: { 'content-type': 'application/json' } } : undefined)
  const res = await (metodo === 'GET' ? rota.GET(req) : rota.POST(req))
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, cache: res.headers.get('cache-control') }
}

test('a rota e de funcao Node e nunca vai para cache', async () => {
  const rota = await import('./route')
  assert.deepEqual([rota.runtime, rota.dynamic], ['nodejs', 'force-dynamic'])
})

test('sem DOGCITY_JETPACK=1 (o padrao): 503 disabled em GET e POST, sem rede', async () => {
  for (const valor of [undefined, '', '0', 'true', 'on', ' 1']) {
    if (valor === undefined) delete process.env.DOGCITY_JETPACK
    else process.env.DOGCITY_JETPACK = valor
    for (const r of [await chama('GET'), await chama('POST', START)]) {
      assert.deepEqual([r.status, r.body, r.cache], [503, { error: 'disabled' }, 'no-store'], String(valor))
    }
  }
  assert.equal(rede, 0)
})

test('ligada, sem a sessao de carteira (cookie dg_wallet): 401 unauthenticated, sem rede', async () => {
  process.env.DOGCITY_JETPACK = '1'
  try {
    for (const r of [await chama('GET'), await chama('POST', START)]) {
      assert.deepEqual([r.status, r.body, r.cache], [401, { error: 'unauthenticated' }, 'no-store'])
    }
    assert.equal(rede, 0)
  } finally {
    delete process.env.DOGCITY_JETPACK
  }
})
