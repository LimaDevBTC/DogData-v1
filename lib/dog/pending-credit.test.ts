// Rodar: npx tsx --test lib/dog/pending-credit.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  decodeBech32, isSegwitV0Mainnet, isTaprootMainnet, addressFitsChoice, escolherCredito, publicCredit,
  type PendingCredit, type PendingStore, type Choice,
} from './pending-credit'

// vetores dos BIPs 173 e 350 (endereços de teste dos próprios BIPs, não de ninguém)
const P2WPKH = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const P2WSH = 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3'
const TAPROOT = 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0'
const ID = '11111111-2222-3333-4444-555555555555'
const DONA = 'bc1pdona0000000000000000000000000000000000000000000000000000'

test('BIP-173/350: vetores válidos', () => {
  assert.equal(isSegwitV0Mainnet(P2WPKH), true)
  assert.equal(isSegwitV0Mainnet(P2WPKH.toUpperCase()), true)
  assert.equal(isSegwitV0Mainnet(P2WSH), true)
  assert.equal(isTaprootMainnet(TAPROOT), true)
  assert.equal(decodeBech32(P2WPKH)?.spec, 'bech32')
  assert.equal(decodeBech32(TAPROOT)?.spec, 'bech32m')
})

test('BIP-173/350: vetores inválidos', () => {
  assert.equal(isSegwitV0Mainnet('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5'), false) // soma errada
  assert.equal(isSegwitV0Mainnet('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kemeawh'), false) // v0 com bech32m
  assert.equal(isTaprootMainnet('bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq5zuyut'), false) // v1 com bech32
  assert.equal(isTaprootMainnet('bc1p38j9r5y49hruaue7wxjce0updqjuyyx0kh56v8s25huc6995vvpql3jow4'), false) // caractere fora do alfabeto
  assert.equal(isSegwitV0Mainnet('tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'), false) // testnet
  assert.equal(isSegwitV0Mainnet('Bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'), false) // caixa misturada
  assert.equal(isSegwitV0Mainnet('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t'), false) // truncado
  assert.equal(isSegwitV0Mainnet('1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2'), false) // legado
  assert.equal(isSegwitV0Mainnet(undefined), false)
  assert.equal(isTaprootMainnet(null), false)
})

test('endereço certo para cada escolha', () => {
  assert.equal(addressFitsChoice('btc', P2WPKH), true)
  assert.equal(addressFitsChoice('btc', TAPROOT), false)
  assert.equal(addressFitsChoice('dog_fixed', TAPROOT), true)
  assert.equal(addressFitsChoice('dog_today', TAPROOT), true)
  assert.equal(addressFitsChoice('dog_today', P2WPKH), false)
})

const credito = (o: Partial<PendingCredit> = {}): PendingCredit => ({
  id: ID, wallet: DONA, sats: 11289, dogAmount: 100, reason: 'duplicado', lotId: null,
  status: 'open', choice: null, payoutAddress: null, createdAt: null, ...o,
})
function memoria(c: PendingCredit | null) {
  const st = { c, grava: 0 }
  const store: PendingStore = {
    async get(id) { return st.c && st.c.id === id ? { ...st.c } : null },
    async choose(id, choice: Choice, payout) {
      if (!st.c || st.c.id !== id || !['open', 'chosen'].includes(st.c.status)) return null
      st.grava++
      st.c = { ...st.c, choice, payoutAddress: payout, status: 'chosen' }
      return { ...st.c }
    },
  }
  return { st, store }
}
const NOW = () => '2026-12-07T00:00:00.000Z'

test('dono escolhe e depois troca a escolha antes de pago', async () => {
  const { st, store } = memoria(credito())
  const a = await escolherCredito(store, DONA.toUpperCase(), { id: ID, choice: 'dog_fixed', payoutAddress: TAPROOT }, NOW)
  assert.equal(a.ok && a.credit.status, 'chosen')
  const b = await escolherCredito(store, DONA, { id: ID, choice: 'btc', payoutAddress: P2WPKH.toUpperCase() }, NOW)
  assert.equal(b.ok && b.credit.choice, 'btc')
  assert.equal(st.c?.payoutAddress, P2WPKH) // gravado em minúsculas
})

test('regras de dono: outra carteira e id inexistente dão not_found, sem gravar', async () => {
  const { st, store } = memoria(credito())
  assert.deepEqual(await escolherCredito(store, 'bc1poutra', { id: ID, choice: 'btc', payoutAddress: P2WPKH }), { ok: false, error: 'not_found' })
  assert.deepEqual(await escolherCredito(store, DONA, { id: '99999999-2222-3333-4444-555555555555', choice: 'btc', payoutAddress: P2WPKH }), { ok: false, error: 'not_found' })
  assert.deepEqual(await escolherCredito(store, DONA, { id: 'não-é-uuid', choice: 'btc', payoutAddress: P2WPKH }), { ok: false, error: 'not_found' })
  assert.equal(st.grava, 0)
})

test('regras de status: pago e cancelado não aceitam escolha', async () => {
  const pago = memoria(credito({ status: 'paid' }))
  assert.deepEqual(await escolherCredito(pago.store, DONA, { id: ID, choice: 'btc', payoutAddress: P2WPKH }), { ok: false, error: 'already_paid' })
  const canc = memoria(credito({ status: 'cancelled' }))
  assert.deepEqual(await escolherCredito(canc.store, DONA, { id: ID, choice: 'btc', payoutAddress: P2WPKH }), { ok: false, error: 'not_found' })
  assert.equal(pago.st.grava + canc.st.grava, 0)
})

test('pago entre a leitura e a gravação: already_paid', async () => {
  const { store } = memoria(credito())
  const corrida: PendingStore = { get: store.get, choose: async () => null }
  assert.deepEqual(await escolherCredito(corrida, DONA, { id: ID, choice: 'btc', payoutAddress: P2WPKH }), { ok: false, error: 'already_paid' })
})

test('validação: bad_choice e bad_address vêm antes de tocar no banco', async () => {
  const { st, store } = memoria(credito())
  assert.deepEqual(await escolherCredito(store, DONA, { id: ID, choice: 'pix', payoutAddress: P2WPKH }), { ok: false, error: 'bad_choice' })
  assert.deepEqual(await escolherCredito(store, DONA, { id: ID, payoutAddress: P2WPKH }), { ok: false, error: 'bad_choice' })
  assert.deepEqual(await escolherCredito(store, DONA, { id: ID, choice: 'btc', payoutAddress: TAPROOT }), { ok: false, error: 'bad_address' })
  assert.deepEqual(await escolherCredito(store, DONA, { id: ID, choice: 'dog_fixed', payoutAddress: P2WPKH }), { ok: false, error: 'bad_address' })
  assert.deepEqual(await escolherCredito(store, DONA, { id: ID, choice: 'dog_today', payoutAddress: 42 }), { ok: false, error: 'bad_address' })
  assert.equal(st.grava, 0)
})

test('forma pública não vaza a carteira', () => {
  const p = publicCredit(credito()) as Record<string, unknown>
  assert.equal('wallet' in p, false)
  assert.deepEqual(Object.keys(p).sort(), ['choice', 'createdAt', 'dogAmount', 'id', 'lotId', 'payoutAddress', 'reason', 'sats', 'status'])
})
