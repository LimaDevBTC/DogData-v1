// Rodar: npx tsx --test lib/admin/caixaforte-chave.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { confereChaveCaixaforte, CAIXAFORTE_CHAVE_MIN } from './caixaforte-chave'

const CHAVE = 'k'.repeat(CAIXAFORTE_CHAVE_MIN) + '-teste-0123456789'

test('a chave certa abre', () => {
  assert.equal(confereChaveCaixaforte(`Bearer ${CHAVE}`, CHAVE), true)
  assert.equal(confereChaveCaixaforte(`  Bearer ${CHAVE}  `, CHAVE), true)
})

test('sem env, ou env curta, ninguém entra (nem quem manda a mesma string)', () => {
  assert.equal(confereChaveCaixaforte('Bearer ', undefined), false)
  assert.equal(confereChaveCaixaforte('Bearer undefined', undefined), false)
  assert.equal(confereChaveCaixaforte('Bearer ', ''), false)
  const curta = 'x'.repeat(CAIXAFORTE_CHAVE_MIN - 1)
  assert.equal(confereChaveCaixaforte(`Bearer ${curta}`, curta), false)
})

test('chave errada, prefixo, sufixo e formato errado não abrem', () => {
  assert.equal(confereChaveCaixaforte(`Bearer ${CHAVE}x`, CHAVE), false)
  assert.equal(confereChaveCaixaforte(`Bearer ${CHAVE.slice(0, -1)}`, CHAVE), false)
  assert.equal(confereChaveCaixaforte(CHAVE, CHAVE), false)
  assert.equal(confereChaveCaixaforte(`Basic ${CHAVE}`, CHAVE), false)
  assert.equal(confereChaveCaixaforte(`Bearer ${CHAVE} ${CHAVE}`, CHAVE), false)
  assert.equal(confereChaveCaixaforte(null, CHAVE), false)
  assert.equal(confereChaveCaixaforte(undefined, CHAVE), false)
})
