// Rodar: node --import tsx --test lib/game/founders-draw/*.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { founders, sortear } from './sorteio'
import { sortearStandalone } from '../../../scripts/founders_draw.mjs'

const HASH = '0'.repeat(64)
const VETOR = [
  { round: 1, prize: 'dog_motors_supercar', n: 102, address: 'bc1p65087q0z3724aw7rrzx3z3astrf30l9yglk8vguuruejsswy4n6qz04ndy' },
  { round: 2, prize: 'custom_building', n: 1, address: 'bc1qj7dam98j6ktjcp320qu77y2vrylv49c2k2hkmu' },
  { round: 3, prize: 'black_cyber_dog', n: 109, address: 'bc1p3ejs9r5x32569apcem9p9n3rdzemvxjdrm9dd6v3pmxm6l7xwe2smuxurr' },
  { round: 4, prize: 'runestone', n: 61, address: 'bc1pfxddpf4nkq5nzucmrxhyentmvlh0dgppuzzdj4vwuqqu8zc7zqms6psrcp' },
]

test('é determinístico e não depende da ordem recebida dos Founders', () => {
  assert.deepEqual(sortear(HASH), sortear(HASH))
  assert.deepEqual(sortear(HASH, founders.slice().reverse()), sortear(HASH))
  assert.deepEqual(sortear(HASH.toUpperCase()), sortear(HASH))
})

test('as quatro rodadas têm quatro carteiras distintas', () => {
  const winners = sortear('1234567890abcdef'.repeat(4))
  assert.equal(winners.length, 4)
  assert.equal(new Set(winners.map((winner) => winner.address.toLowerCase())).size, 4)
  assert.deepEqual(winners.map((winner) => winner.round), [1, 2, 3, 4])
})

test('recusa hash inválido e falha fechada', () => {
  for (const hash of ['', '0'.repeat(63), '0'.repeat(65), 'g'.repeat(64), ` ${HASH}`, `${HASH}\n`]) {
    assert.throws(() => sortear(hash), /invalid block hash/)
  }
})

test('vetor fixo público', () => {
  assert.deepEqual(sortear(HASH), VETOR)
})

test('o script standalone produz exatamente o mesmo resultado que o módulo', async () => {
  assert.deepEqual(await sortearStandalone(HASH), sortear(HASH))
})
