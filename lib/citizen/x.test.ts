// Rodar: npx tsx --test lib/citizen/x.test.ts
// O login com o X, as partes puras (sem banco e sem rede).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { contaXElegivel, desafioPkce, hashEstado, lerContaX, lerRetorno, urlAutorizar, X_ESCOPOS, type ContaX } from './x'
import { lerRegras } from './rules'

test('PKCE S256: o exemplo da RFC 7636 e a URL de autorização', () => {
  assert.equal(desafioPkce('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  assert.equal(hashEstado('a'), createHash('sha256').update('a').digest('hex'))
  const u = new URL(urlAutorizar({ clientId: 'cid', redirect: 'https://play.dogcity.space/api/dogcity/citizen/x/callback', estado: 'e'.repeat(64), verificador: 'v'.repeat(64) }))
  assert.equal(u.origin + u.pathname, 'https://x.com/i/oauth2/authorize')
  assert.equal(u.searchParams.get('response_type'), 'code')
  assert.equal(u.searchParams.get('scope'), X_ESCOPOS)
  assert.equal(u.searchParams.get('code_challenge'), desafioPkce('v'.repeat(64)))
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(u.searchParams.get('state'), 'e'.repeat(64))
})

test('retorno: cancelado, state ou código fora da forma', () => {
  const st = 'a'.repeat(64)
  assert.deepEqual(lerRetorno({ error: 'access_denied', state: st }), { ok: false, why: 'x_denied' })
  assert.deepEqual(lerRetorno({ code: 'abcdefghijkl', state: 'A'.repeat(64) }), { ok: false, why: 'invalid' })
  assert.deepEqual(lerRetorno({ code: 'abc', state: st }), { ok: false, why: 'invalid' })
  assert.deepEqual(lerRetorno({ code: 'abc def ghij k', state: st }), { ok: false, why: 'invalid' })
  assert.deepEqual(lerRetorno({ code: null, state: st }), { ok: false, why: 'invalid' })
  assert.deepEqual(lerRetorno({ code: 'abcdefghijkl', state: st }), { ok: true, codigo: 'abcdefghijkl', estado: st })
})

test('a conta do X é dado hostil', () => {
  const bom = { data: { id: '123456', username: 'dog_holder', created_at: '2020-05-01T10:00:00.000Z', public_metrics: { followers_count: 10, tweet_count: 99 } } }
  assert.deepEqual(lerContaX(bom), { id: '123456', username: 'dog_holder', criadaEm: '2020-05-01T10:00:00.000Z', seguidores: 10, posts: 99 })
  const com = (d: Record<string, unknown>, m: Record<string, unknown> = {}) => ({ data: { ...bom.data, ...d, public_metrics: { ...bom.data.public_metrics, ...m } } })
  for (const ruim of [
    null, 'x', [], {}, { data: [] },
    com({ id: 123456 }), com({ id: '12a' }), com({ id: '' }),
    com({ username: 'tem espaço' }), com({ username: 'a'.repeat(16) }), com({ username: '<b>' }),
    com({ created_at: 'ontem' }), com({ created_at: 5 }),
    com({}, { followers_count: -1 }), com({}, { followers_count: 1.5 }), com({}, { tweet_count: '9' }), com({}, { tweet_count: 1e12 }),
  ]) assert.equal(lerContaX(ruim), null, JSON.stringify(ruim))
})

test('elegibilidade: sem o X exigido passa; limite não decidido nunca aprova; data, seguidores e posts', () => {
  const c: ContaX = { id: '1', username: 'a', criadaEm: '2024-01-01T00:00:00.000Z', seguidores: 50, posts: 100 }
  assert.deepEqual(contaXElegivel(c, lerRegras({}).x), { ok: true })
  assert.deepEqual(contaXElegivel(c, lerRegras({ x: { required: false } }).x), { ok: true })
  assert.deepEqual(contaXElegivel(c, lerRegras({ x: { required: true, min_followers: 1, min_posts: 1 } }).x), { ok: false, why: 'not_open' })
  const r = lerRegras({ x: { required: true, created_before: '2025-01-01T00:00:00Z', min_followers: 50, min_posts: 100 } }).x
  assert.deepEqual(contaXElegivel(c, r), { ok: true }, 'no limite exato passa')
  assert.deepEqual(contaXElegivel({ ...c, criadaEm: '2025-01-01T00:00:00.000Z' }, r), { ok: false, why: 'x_too_new' })
  assert.deepEqual(contaXElegivel({ ...c, seguidores: 49 }, r), { ok: false, why: 'x_few_followers' })
  assert.deepEqual(contaXElegivel({ ...c, posts: 99 }, r), { ok: false, why: 'x_few_posts' })
  assert.equal(lerRegras({ x: { required: 'sim', min_followers: -3 } }).x.required, null, 'valor fora da forma não vira decisão')
})
