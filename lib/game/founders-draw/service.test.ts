import test from 'node:test'
import assert from 'node:assert/strict'
import { foundersDraw, seedHashAt, type FetchLike } from './service'

const HASH = 'ab'.repeat(32)

function fakeFetch(values: Record<string, { ok?: boolean; body: string }>): FetchLike {
  return async (url) => {
    const source = url.startsWith('https://mempool.space/') ? 'mempool' : 'blockstream'
    const value = values[source]
    return { ok: value?.ok !== false, text: async () => value?.body ?? '' }
  }
}

test('a semente só existe quando as duas fontes públicas concordam', async () => {
  assert.equal(await seedHashAt(999, fakeFetch({ mempool: { body: HASH }, blockstream: { body: HASH.toUpperCase() } })), HASH)
  assert.equal(await seedHashAt(999, fakeFetch({ mempool: { body: HASH }, blockstream: { body: 'cd'.repeat(32) } })), null)
  assert.equal(await seedHashAt(999, fakeFetch({ mempool: { body: HASH }, blockstream: { body: 'not-a-hash' } })), null)
  assert.equal(await seedHashAt(999, fakeFetch({ mempool: { body: HASH }, blockstream: { ok: false, body: HASH } })), null)
})

test('a resposta usa fetch injetado, apura vencedores e anexa @handle quando existe', async () => {
  const called: string[] = []
  const fetchImpl: FetchLike = async (url) => {
    called.push(url)
    return { ok: true, text: async () => ` ${HASH}\n` }
  }
  const body = await foundersDraw({
    seedHeight: 972_999,
    fetchImpl,
    now: () => new Date('2026-12-08T03:00:01Z'),
    handles: async (addresses) => new Map([[addresses[0], 'alice']]),
  })

  assert.equal(called.length, 2)
  assert.ok(called.every((url) => url.endsWith('/972999')))
  assert.equal(body.seedHash, HASH)
  assert.equal(body.founders, 138)
  assert.equal(body.winners?.length, 4)
  assert.equal(body.winners?.[0].handle, '@alice')
  assert.equal(body.winners?.[1].handle, null)
  assert.equal(body.now, '2026-12-08T03:00:01.000Z')
})

test('sem altura anunciada não consulta fonte e mantém hash e vencedores nulos', async () => {
  let calls = 0
  const body = await foundersDraw({
    seedHeight: null,
    fetchImpl: async () => { calls++; throw new Error('não deveria chamar') },
  })
  assert.equal(calls, 0)
  assert.equal(body.seedHeight, null)
  assert.equal(body.seedHash, null)
  assert.equal(body.winners, null)
})
