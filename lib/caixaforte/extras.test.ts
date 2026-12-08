// Rodar: npx tsx --test lib/caixaforte/extras.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { bloco, lerVendasMint, resumirDoacoes, resumirEmbaixadores } from './extras'

test('bloco: o que falha vira { ok: false } e não lança', async () => {
  assert.deepEqual(await bloco(async () => 1), { ok: true, dados: 1 })
  const r = await bloco(async () => { throw new Error('mint fora') })
  assert.deepEqual(r, { ok: false, erro: 'mint fora' })
})

test('vendas do mint: sem segredo nem chama o mint', async () => {
  const antes = globalThis.fetch
  let chamou = false
  globalThis.fetch = (async () => { chamou = true; return new Response('{}') }) as typeof fetch
  try {
    await assert.rejects(lerVendasMint({}), /MINT_CRON_SECRET/)
    assert.equal(chamou, false)
  } finally {
    globalThis.fetch = antes
  }
})

test('vendas do mint: manda o segredo e recusa forma estranha', async () => {
  const antes = globalThis.fetch
  let auth = ''
  let url = ''
  globalThis.fetch = (async (u: string, init: RequestInit) => {
    url = u
    auth = (init.headers as Record<string, string>).authorization
    return new Response(JSON.stringify({ escrituras: { entregues: 934 } }))
  }) as unknown as typeof fetch
  try {
    const v = (await lerVendasMint({ MINT_CRON_SECRET: ' s3 ', DOGCITY_MINT_URL: 'https://m.test/' })) as { escrituras: { entregues: number } }
    assert.equal(v.escrituras.entregues, 934)
    assert.equal(auth, 'Bearer s3')
    assert.equal(url, 'https://m.test/api/mint/cron/sales-summary')
    globalThis.fetch = (async () => new Response(JSON.stringify({ ok: 1 }))) as unknown as typeof fetch
    await assert.rejects(lerVendasMint({ MINT_CRON_SECRET: 's3' }), /inesperada/)
    globalThis.fetch = (async () => new Response('x', { status: 401 })) as unknown as typeof fetch
    await assert.rejects(lerVendasMint({ MINT_CRON_SECRET: 's3' }), /401/)
  } finally {
    globalThis.fetch = antes
  }
})

test('doações: resume o placar público', () => {
  const r = resumirDoacoes({
    goal: 10_000_000, total_received: 15_933_191.6, donor_count: 3, founders_count: 3,
    leaderboard: [
      { rank: 1, address: 'a', total: 1_000_000, txCount: 2, lastTx: '2026-12-01', license: 'patron' },
      { rank: 2, address: 'b', total: 60_000, txCount: 1, lastTx: null, license: 'commercial' },
      { rank: 3, address: 'c', total: 'x', txCount: 1, license: 'patron' },
    ],
    btc_licences: [{}, {}],
    recent: [{ a: 1 }],
  })
  assert.equal(r.totalRecebidoDog, 15_933_191.6)
  assert.equal(r.doadores, 3)
  assert.deepEqual(r.porLicenca, { patron: 2, commercial: 1 })
  assert.equal(r.licencasSoBtc, 2)
  assert.equal(r.top[2].dog, 0)
  assert.equal(r.recentes.length, 1)
})

test('embaixadores: pontos, marcos, itens, indicações e top com handle', () => {
  const r = resumirEmbaixadores({
    pontos: [
      { wallet: 'w1', pts: '2200', at: '2026-12-07T00:00:00Z' },
      { wallet: 'w2', pts: 13_000, at: null },
      { wallet: 'w3', pts: 40, at: null },
    ],
    itens: [{ wallet: 'w1', item: 'quad', unlocked_at: 'x' }, { wallet: 'w2', item: 'quad', unlocked_at: 'x' }, { wallet: 'w2', item: 'm4', unlocked_at: 'x' }],
    recompensas: [
      { side: 'owner', status: 'credited', credited: 1000, referrer_handle: 'ana', created_at: 'x' },
      { side: 'guest', status: 'rejected', credited: null, referrer_handle: null, created_at: 'x' },
    ],
    perfis: [{ address: 'w2', handle: 'ana' }],
  })
  assert.equal(r.carteiras, 3)
  assert.equal(r.pontos, 15_240)
  assert.deepEqual(r.noMarco, { quad: 2, jet: 1, m4: 1 })
  assert.deepEqual(r.itensLiberados, { quad: 2, m4: 1 })
  assert.deepEqual(r.indicacoesDeLote, { credited: { quantas: 1, pontos: 1000 }, rejected: { quantas: 1, pontos: 0 } })
  assert.deepEqual(r.top[0], { handle: 'ana', wallet: 'w2', pontos: 13_000, ultima: null })
})
