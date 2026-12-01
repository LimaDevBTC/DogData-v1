// Rodar: npx tsx --test lib/game/jetpack/rota.test.ts
//
// O CONTRATO da rota /api/dogcity/jetpack (rota.ts) sem rede: a chave de ligar, a sessao, o freio (um SET NX EX de mentira,
// no relogio do teste), a store na memoria e o relogio entram por argumento. O que se prova aqui e o que o jogo le:
// status HTTP, corpo, Cache-Control, e que pedido recusado (desligada, sem sessao, freado, torto) NAO toca no estado.
import test from 'node:test'
import assert from 'node:assert/strict'
import type { NextRequest } from 'next/server'
import type { Fios } from './rota'

// lib/seguranca/freio.ts (lerJsonComTeto) importa o cliente do Upstash, que exige as variaveis; ninguem chama a rede aqui
process.env.UPSTASH_KV_REST_API_URL ||= 'https://upstash.test'
process.env.UPSTASH_KV_REST_API_TOKEN ||= 'test-token'

const URL_ROTA = 'http://localhost/api/dogcity/jetpack'
const J = 'bc1p' + 'a'.repeat(58)
const T = Date.UTC(2026, 10, 30, 12, 0, 0)
const P = { x: 100, y: 20, z: -50 }

async function montar(o: { ligado?: boolean; jogador?: string | null } = {}) {
  const { criarRota } = await import('./rota')
  const { StoreMemoria } = await import('./store-memory')
  const { NextRequest: Req } = await import('next/server')
  const store = new StoreMemoria()
  const c = { agora: T, sessoes: 0, freios: [] as string[], travas: new Map<string, number>(), redisFora: false }
  let seq = 0
  const fios: Fios = {
    ligado: () => o.ligado ?? true,
    jogador: async () => {
      c.sessoes++
      return o.jogador === undefined ? J : o.jogador
    },
    freio: async (chave, segundos) => {
      if (c.redisFora) throw new Error('redis fora')
      c.freios.push(chave)
      if ((c.travas.get(chave) ?? 0) > c.agora) return false
      c.travas.set(chave, c.agora + segundos * 1000)
      return true
    },
    servico: { store, novoId: () => `voo-${String(++seq).padStart(8, '0')}` },
    agora: () => c.agora,
  }
  const rota = criarRota(fios)
  const ler = async (res: Response) => ({ status: res.status, body: (await res.json()) as Record<string, unknown>, cache: res.headers.get('cache-control'), retryAfter: res.headers.get('retry-after') })
  const get = async () => ler(await rota.GET(new Req(URL_ROTA) as NextRequest))
  const post = async (corpo: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }) =>
    ler(await rota.POST(new Req(URL_ROTA, { method: 'POST', body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo), headers }) as NextRequest))
  return { c, store, get, post }
}

test('desligada (o padrao): 503 disabled em todo metodo, antes de sessao, freio e banco', async () => {
  const r = await montar({ ligado: false })
  for (const res of [await r.get(), await r.post({ op: 'start', nonce: 'aba-aaaaaaaa', pos: P }), await r.post({ op: 'end', flightId: 'x' })]) {
    assert.deepEqual([res.status, res.body, res.cache], [503, { error: 'disabled' }, 'no-store'])
  }
  assert.deepEqual([r.c.sessoes, r.c.freios.length, r.store.cargas], [0, 0, 0])
})

test('sem sessao verificada: 401 unauthenticated, sem freio e sem banco', async () => {
  const r = await montar({ jogador: null })
  for (const res of [await r.get(), await r.post({ op: 'start', nonce: 'aba-aaaaaaaa', pos: P }), await r.post({ op: 'beat', flightId: 'x', pos: P, agl: 1 }), await r.post({ op: 'end', flightId: 'x' })]) {
    assert.deepEqual([res.status, res.body, res.cache], [401, { error: 'unauthenticated' }, 'no-store'])
  }
  assert.deepEqual([r.c.freios.length, r.store.cargas], [0, 0])
})

test('GET: enabled + a Leitura, sem id de voo; POST start, beat e end com os corpos do contrato', async () => {
  const r = await montar()
  const reset = Date.UTC(2026, 11, 1)
  assert.deepEqual(await r.get(), {
    status: 200,
    body: { enabled: true, serverTime: T, dayQuotaMs: 180_000, remainingMs: 180_000, resetAt: reset, flying: false, leaseEndsAt: 0, safe: null, unlimited: false },
    cache: 'no-store',
    retryAfter: null,
  })

  const s = await r.post({ op: 'start', nonce: 'aba-aaaaaaaa', pos: P })
  assert.deepEqual([s.status, s.cache], [200, 'no-store'])
  assert.deepEqual(s.body, { ok: true, flightId: 'voo-00000001', leftMs: 180_000, grantedMs: 180_000, leaseMs: 12_000, beatMs: 4_000, serverTime: T, remainingMs: 180_000, resetAt: reset, unlimited: false })

  r.c.agora = T + 4_000
  assert.deepEqual((await r.post({ op: 'beat', flightId: 'voo-00000001', pos: P, agl: 12 })).body, { ok: true, leftMs: 176_000, land: false, remainingMs: 176_000, serverTime: T + 4_000, resetAt: reset, unlimited: false })

  const voando = await r.get()
  assert.deepEqual([voando.body.flying, voando.body.leaseEndsAt, voando.body.remainingMs], [true, T + 16_000, 176_000])
  assert.equal(JSON.stringify(voando.body).includes('voo-00000001'), false)

  r.c.agora = T + 6_000
  assert.deepEqual(await r.post({ op: 'end', flightId: 'voo-00000001' }), {
    status: 200,
    body: { ok: true, chargedMs: 6_000, remainingMs: 174_000, serverTime: T + 6_000, resetAt: reset },
    cache: 'no-store',
    retryAfter: null,
  })
  // o freio e por jogador, e o end nao passa por ele
  assert.deepEqual(r.c.freios, [`jetpack:rl:start:${J}`, `jetpack:rl:beat:${J}`])
})

test('o end chega pelo navigator.sendBeacon (texto JSON com text/plain) e repetido nao cobra', async () => {
  const r = await montar()
  const s = await r.post({ op: 'start', nonce: 'aba-aaaaaaaa', pos: P })
  r.c.agora = T + 2_500
  const beacon = { 'content-type': 'text/plain;charset=UTF-8', 'sec-fetch-site': 'same-origin' }
  const fim = await r.post(JSON.stringify({ op: 'end', flightId: s.body.flightId }), beacon)
  assert.deepEqual([fim.status, fim.body.ok, fim.body.chargedMs, fim.body.remainingMs], [200, true, 2_500, 177_500])
  const de_novo = await r.post(JSON.stringify({ op: 'end', flightId: s.body.flightId }), beacon)
  assert.deepEqual([de_novo.status, de_novo.body.chargedMs, de_novo.body.remainingMs], [200, 0, 177_500])
})

test('o freio: batida a menos de 1 s e start a menos de 2 s respondem 429 e NAO tocam no estado', async () => {
  const r = await montar()
  const s = await r.post({ op: 'start', nonce: 'aba-aaaaaaaa', pos: P })
  r.c.agora = T + 4_000
  assert.equal((await r.post({ op: 'beat', flightId: s.body.flightId, pos: P, agl: 5 })).status, 200)

  const guardado = r.store.linhas.get(J)
  const [cargas, gravacoes] = [r.store.cargas, r.store.gravacoes]
  r.c.agora = T + 4_900
  const freada = await r.post({ op: 'beat', flightId: s.body.flightId, pos: P, agl: 5 })
  assert.deepEqual([freada.status, freada.body, freada.retryAfter, freada.cache], [429, { error: 'rate_limited' }, '1', 'no-store'])
  assert.deepEqual([r.store.cargas, r.store.gravacoes], [cargas, gravacoes])
  assert.deepEqual(r.store.linhas.get(J), guardado)

  // 1 s depois da ultima aceita, passa
  r.c.agora = T + 5_000
  assert.equal((await r.post({ op: 'beat', flightId: s.body.flightId, pos: P, agl: 5 })).body.leftMs, 175_000)

  // start: outro a menos de 2 s do primeiro e freado antes de ler o banco
  const b = await montar()
  assert.equal((await b.post({ op: 'start', nonce: 'aba-aaaaaaaa', pos: P })).status, 200)
  b.c.agora = T + 1_999
  const cargasB = b.store.cargas
  const outro = await b.post({ op: 'start', nonce: 'aba-bbbbbbbb', pos: P })
  assert.deepEqual([outro.status, outro.body, outro.retryAfter], [429, { error: 'rate_limited' }, '2'])
  assert.equal(b.store.cargas, cargasB)
  // passado o freio, a outra aba recebe busy (o voo da primeira esta vivo)
  b.c.agora = T + 2_000
  assert.deepEqual(await b.post({ op: 'start', nonce: 'aba-bbbbbbbb', pos: P }), { status: 409, body: { error: 'busy', retryInMs: 10_000 }, cache: 'no-store', retryAfter: null })
})

test('pedido torto: corpo grande 413, corpo que nao e JSON de objeto e op desconhecida 400, outro site 403; nada toca no estado', async () => {
  const r = await montar()
  assert.deepEqual([(await r.post({ op: 'end', flightId: 'x', lixo: 'a'.repeat(1100) })).status, (await r.post({ op: 'end', flightId: 'x', lixo: 'a'.repeat(1100) })).body], [413, { error: 'too_large' }])
  for (const corpo of ['{nao e json', '', '[]', '"start"', 'null', '7', {}, { op: 'voar' }, { op: 'START' }, { op: ['start'] }]) {
    const res = await r.post(corpo)
    assert.deepEqual([res.status, res.body], [400, { error: 'invalid' }], JSON.stringify(corpo))
  }
  const fora = await r.post({ op: 'start', nonce: 'aba-aaaaaaaa', pos: P }, { 'content-type': 'text/plain', 'sec-fetch-site': 'cross-site' })
  assert.deepEqual([fora.status, fora.body], [403, { error: 'forbidden' }])
  assert.deepEqual([r.store.cargas, r.c.freios.length], [0, 0])
})

test('Redis ou banco fora: 503 retry (o freio falha fechado), sem voo', async () => {
  const r = await montar()
  r.c.redisFora = true
  const semRedis = await r.post({ op: 'start', nonce: 'aba-aaaaaaaa', pos: P })
  assert.deepEqual([semRedis.status, semRedis.body, semRedis.cache], [503, { error: 'retry' }, 'no-store'])
  assert.equal(r.store.cargas, 0)

  const b = await montar()
  b.store.load = async () => {
    throw new Error('banco fora')
  }
  for (const res of [await b.get(), await b.post({ op: 'start', nonce: 'aba-aaaaaaaa', pos: P }), await b.post({ op: 'end', flightId: 'x' })]) {
    assert.deepEqual([res.status, res.body], [503, { error: 'retry' }])
  }

  // estado guardado invalido: a rota tambem responde 503 retry (nunca a cota cheia)
  const c = await montar()
  c.store.por(J, { dia: 'ontem', usoMs: 0, voo: null, seguro: null })
  assert.deepEqual([(await c.get()).status, (await c.get()).body], [503, { error: 'retry' }])
})
