// Rodar: npx tsx --test lib/caixaforte/operacao.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { resumirOperacao, type LinhasOperacao } from './operacao'

const AGORA = Date.parse('2026-12-07T18:00:00Z')

const base = (): LinhasOperacao => ({
  perfis: [
    { address: 'w1', handle: 'ana', created_at: '2026-12-05T00:00:00Z' },
    { address: 'w2', handle: null, created_at: '2026-10-01T00:00:00Z' },
  ],
  checkins: [
    { wallet: 'w1', day: '2026-12-07' },
    { wallet: 'w2', day: '2026-12-03' },
    { wallet: 'w2', day: '2026-11-20' },
    { wallet: 'w1', day: '2026-12-06' },
  ],
  licencas: [
    { lot_id: 'A', total_dog: '100.5', tier: 'personal' },
    { lot_id: 'B', total_dog: 200, tier: 'patron' },
    { lot_id: 'C', total_dog: null, tier: null },
  ],
  atribuicoes: [
    { amount_dog: '50', source: 'btc', created_at: '2026-12-06T00:00:00Z' },
    { amount_dog: 'abc', source: 'dog', created_at: '2026-11-01T00:00:00Z' },
  ],
  pagamentosBtc: [
    { sats: '1000', status: 'credited', first_seen_at: '2026-12-06T00:00:00Z' },
    { sats: 500, status: 'unmatched', first_seen_at: '2026-11-01T00:00:00Z' },
  ],
  drops: [
    { slot: 's1', kind: 'noon', wallet: 'w1', lot: 'A', amount: 10000, claimed_at: '2026-12-07T17:00:00Z', paid_txid: null },
    { slot: 's0', kind: 'midnight', wallet: 'w2', lot: 'B', amount: '10000', claimed_at: '2026-12-07T05:00:00Z', paid_txid: 'tx' },
  ],
  creditos: [
    { id: 'c1', wallet: 'w2', sats: 11289, dog_amount: '10000', reason: 'double_payment', lot_id: 'B', status: 'chosen', choice: 'btc', payout_address: 'bc1q', created_at: '2026-12-07T04:00:00Z', paid_txid: null },
    { id: 'c2', wallet: 'w1', sats: 1, dog_amount: 1, reason: 'x', lot_id: null, status: 'paid', choice: 'btc', payout_address: 'bc1q', created_at: '2026-12-01T00:00:00Z', paid_txid: 'tx' },
  ],
  propriedades: [
    { state: 'active', lots: ['A', 'B'] },
    { state: 'ended', lots: ['C'] },
  ],
})

test('jogadores: perfis novos e carteiras distintas por período', () => {
  const r = resumirOperacao(base(), AGORA)
  assert.deepEqual(r.jogadores, { perfis: 2, perfisNovos7d: 1, checkinHoje: 1, checkin7d: 2, checkin30d: 2 })
})

test('licenças somam texto e número, e lixo vira 0', () => {
  const r = resumirOperacao(base(), AGORA)
  assert.equal(r.licencas.lotes, 3)
  assert.equal(r.licencas.dogTotal, 300.5)
  assert.deepEqual(r.licencas.porTier.sem_tier, { quantos: 1, soma: 0 })
  assert.deepEqual(r.licencas.atribuicoesPorOrigem.dog, { quantos: 1, soma: 0 })
  assert.equal(r.licencas.atribuicoes7d, 1)
  assert.deepEqual(r.licencas.pagamentosBtcPorStatus.credited, { quantos: 1, soma: 1000 })
  assert.equal(r.licencas.pagamentosBtc7d, 1)
})

test('drops: só o sem txid entra na fila, com o handle', () => {
  const r = resumirOperacao(base(), AGORA)
  assert.equal(r.drops.total, 2)
  assert.equal(r.drops.pagos, 1)
  assert.equal(r.drops.dogEntregue, 10000)
  assert.equal(r.drops.aPagar.length, 1)
  assert.equal(r.drops.aPagar[0].slot, 's1')
  assert.equal(r.drops.aPagar[0].handle, 'ana')
})

test('drops: a fila vem do mais antigo para o mais novo, com o prazo das 24 h e o atraso', () => {
  const b = base()
  b.drops = [
    { slot: 'novo', kind: 'noon', wallet: 'w1', lot: 'A', amount: 10000, claimed_at: new Date(AGORA - 2 * 3600_000).toISOString(), paid_txid: null },
    { slot: 'velho', kind: 'midnight', wallet: 'w2', lot: 'B', amount: 10000, claimed_at: new Date(AGORA - 30 * 3600_000).toISOString(), paid_txid: null },
  ]
  const r = resumirOperacao(b, AGORA)
  assert.deepEqual(r.drops.aPagar.map((d) => [d.slot, d.atrasado]), [['velho', true], ['novo', false]])
  assert.equal(r.drops.aPagar[1].prazo, new Date(AGORA + 22 * 3600_000).toISOString())
})

test('créditos: pago sai da fila; propriedades contam só as ativas', () => {
  const r = resumirOperacao(base(), AGORA)
  assert.equal(r.creditosPendentes.pagos, 1)
  assert.deepEqual(r.creditosPendentes.abertos.map((c) => c.id), ['c1'])
  assert.equal(r.creditosPendentes.abertos[0].handle, null)
  assert.deepEqual(r.propriedades, { ativas: 1, lotesUnidos: 2 })
})
