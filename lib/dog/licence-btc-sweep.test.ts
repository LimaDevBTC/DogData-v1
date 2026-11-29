// Run: npx tsx --test lib/dog/licence-btc-sweep.test.ts
//
// A leitura da cadeia da varredura dos pagamentos em BTC (readChain), com rede SIMULADA: o explorador de reserva só entra
// quando o primeiro falha (tempo, HTTP, corpo que não é JSON), quem falhou não é chamado de novo para a cadeia na mesma
// volta, a troca pode acontecer no meio da paginação e, com os dois fora, a volta falha (sem leitura não há crédito).
// Endereços e txids inventados; nenhum pedido sai para a rede.
import test from 'node:test'
import assert from 'node:assert/strict'
import { FUND_BTC_ADDRESS } from './licence-btc'
import { EXPLORERS, readChain } from './licence-btc-sweep'
import type { FetchLike } from './price-sources'

const A = 'https://a.test/api'
const B = 'https://b.test/api'
const PAY = 'bc1q' + 'p'.repeat(38)
const txid = (n: number) => n.toString(16).padStart(64, '0')
const tx = (n: number, confirmed = true) => ({
  txid: txid(n),
  vin: [{ prevout: { scriptpubkey_address: PAY } }],
  vout: [{ scriptpubkey_address: FUND_BTC_ADDRESS, value: 10_000 + n }],
  status: confirmed ? { confirmed: true, block_height: 900_000 + n, block_time: 1_790_000_000 + n } : { confirmed: false },
})
const page = (from: number, count: number) => Array.from({ length: count }, (_, i) => tx(from - i))

type Reply = unknown | (() => unknown)
/** rede falsa: uma resposta por (base, caminho); `fail` = erro de rede, `http:<n>` = status, `html` = 200 que não é JSON */
function net(routes: Record<string, Reply>) {
  const calls: string[] = []
  const f: FetchLike = async (url) => {
    calls.push(url)
    const hit = Object.keys(routes).find((k) => url === k || (k.endsWith('*') && url.startsWith(k.slice(0, -1))))
    const r = hit === undefined ? 'http:404' : routes[hit]
    const v = typeof r === 'function' ? (r as () => unknown)() : r
    if (v === 'fail') { const e = new Error('This operation was aborted'); e.name = 'AbortError'; throw e }
    if (typeof v === 'string' && v.startsWith('http:')) return { ok: false, status: Number(v.slice(5)), json: async () => ({}) }
    if (v === 'html') return { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <') } }
    return { ok: true, status: 200, json: async () => v }
  }
  return { f, calls, from: (base: string) => calls.filter((c) => c.startsWith(base)) }
}
const quiet = async <T>(fn: () => Promise<T>): Promise<{ value: T; warned: string[] }> => {
  const warned: string[] = []
  const w = console.warn
  console.warn = (...a: unknown[]) => { warned.push(a.join(' ')) }
  try { return { value: await fn(), warned } } finally { console.warn = w }
}
const TXS = `/address/${FUND_BTC_ADDRESS}/txs`

test('the list of explorers starts with mempool.space and has one fallback with the same API', () => {
  assert.deepEqual([...EXPLORERS], ['https://mempool.space/api', 'https://blockstream.info/api'])
})

test('first explorer answers: the fallback is never called', async () => {
  const n = net({ [`${A}/blocks/tip/height`]: 900_100, [`${A}${TXS}`]: page(60, 9) })
  const { value: chain, warned } = await quiet(() => readChain(n.f, 4, [A, B]))
  assert.equal(chain.tip, 900_100)
  assert.equal(chain.payments.length, 9)
  assert.equal(chain.explorer, A)
  assert.equal(n.from(B).length, 0)
  assert.deepEqual(warned, [])
})

test('first explorer times out on the tip: the whole chain comes from the fallback, and the first is not asked again', async () => {
  const n = net({
    [`${A}/*`]: 'fail',
    [`${B}/blocks/tip/height`]: 900_100,
    [`${B}${TXS}`]: page(60, 25),
    [`${B}${TXS}/chain/${txid(36)}`]: page(35, 9),
  })
  const { value: chain, warned } = await quiet(() => readChain(n.f, 4, [A, B]))
  assert.equal(chain.tip, 900_100)
  assert.equal(chain.payments.length, 34)
  assert.equal(chain.explorer, B)
  assert.deepEqual(n.from(A), [`${A}/blocks/tip/height`], 'one failed call, then never again in this run')
  assert.equal(warned.length, 1)
  assert.ok(warned[0].includes(A) && warned[0].includes(B) && warned[0].includes('AbortError'))
})

test('first explorer fails in the middle of the pages: the fallback continues from the same cursor, nothing is lost or doubled', async () => {
  const n = net({
    [`${A}/blocks/tip/height`]: 900_100,
    [`${A}${TXS}`]: page(60, 50), // 50 por página, como o mempool.space
    [`${A}${TXS}/chain/${txid(11)}`]: 'fail',
    [`${B}${TXS}/chain/${txid(11)}`]: page(10, 9),
  })
  const { value: chain } = await quiet(() => readChain(n.f, 4, [A, B]))
  assert.equal(chain.payments.length, 59)
  assert.equal(new Set(chain.payments.map((p) => p.txid)).size, 59)
  assert.equal(chain.explorer, B)
})

test('an HTTP error and a 200 that is not JSON also fall to the fallback', async () => {
  for (const bad of ['http:429', 'http:503', 'html']) {
    const n = net({ [`${A}/*`]: bad, [`${B}/blocks/tip/height`]: 900_100, [`${B}${TXS}`]: page(60, 3) })
    const { value: chain } = await quiet(() => readChain(n.f, 4, [A, B]))
    assert.equal(chain.payments.length, 3, bad)
    assert.equal(chain.explorer, B, bad)
  }
})

test('both explorers out: the read throws, so the sweep does not run on a partial chain', async () => {
  const n = net({ [`${A}/*`]: 'fail', [`${B}/*`]: 'fail' })
  await assert.rejects(quiet(() => readChain(n.f, 4, [A, B])), { name: 'AbortError' })
  const m = net({ [`${A}/blocks/tip/height`]: 900_100, [`${A}${TXS}`]: 'fail', [`${B}/*`]: 'http:500' })
  await assert.rejects(quiet(() => readChain(m.f, 4, [A, B])))
})

test('a bad tip is refused, and a cursor that is not a txid stops the paging instead of going into a URL', async () => {
  for (const tip of [0, -5, 'abc', null, 1.5]) {
    const n = net({ [`${A}/blocks/tip/height`]: tip, [`${A}${TXS}`]: page(60, 3) })
    await assert.rejects(quiet(() => readChain(n.f, 4, [A, B])), /bad tip height/)
  }
  const evil = page(60, 25)
  ;(evil[24] as { txid: string }).txid = '../../v1/evil?x='
  const n = net({ [`${A}/blocks/tip/height`]: 900_100, [`${A}${TXS}`]: evil })
  const { value: chain } = await quiet(() => readChain(n.f, 4, [A, B]))
  assert.equal(chain.payments.length, 24)
  assert.equal(n.calls.length, 2, 'tip and the first page only')
})

test('first seen of an unconfirmed payment still comes from mempool.space; without an answer the map stays empty', async () => {
  const M = 'https://mempool.space/api'
  const pend = tx(70, false)
  const ok = net({
    [`${M}/blocks/tip/height`]: 900_100,
    [`${M}${TXS}`]: [pend, ...page(60, 3)],
    [`${M}/v1/transaction-times*`]: [1_790_000_500],
  })
  const { value: c1 } = await quiet(() => readChain(ok.f))
  assert.equal(c1.firstSeenMs.get(pend.txid), 1_790_000_500_000)
  assert.equal(c1.payments.length, 4)

  // o mempool.space fora: a cadeia vem da reserva e a primeira vista fica sem resposta (vale a nossa, em sweepOnce)
  const down = net({
    [`${M}/*`]: 'fail',
    ['https://blockstream.info/api/blocks/tip/height']: 900_100,
    [`https://blockstream.info/api${TXS}`]: [pend, ...page(60, 3)],
  })
  const { value: c2 } = await quiet(() => readChain(down.f))
  assert.equal(c2.explorer, 'https://blockstream.info/api')
  assert.equal(c2.payments.length, 4)
  assert.equal(c2.firstSeenMs.size, 0)
})
