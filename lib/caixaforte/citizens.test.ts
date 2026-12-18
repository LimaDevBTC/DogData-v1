// Rodar: npx tsx --test lib/caixaforte/citizens.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { resumirCitizens, type LinhasCitizens } from './citizens'

const AGORA = Date.parse('2026-12-17T18:00:00Z')
const TX = 'a'.repeat(64)

const base = (): LinhasCitizens => ({
  missoes: [
    { id: 'bitflow', ord: 1, kind: 'link_out', required: true, enabled: true },
    { id: 'land', ord: 2, kind: 'asset_land', required: true, enabled: true },
    { id: 'velha', ord: 3, kind: 'interact', required: true, enabled: false },
    { id: 'extra', ord: 4, kind: 'interact', required: false, enabled: true },
  ],
  inscricoes: [
    // e1: no meio, fez 1 das 2 obrigatórias
    { id: 'e1', account: 'a1', login_address: 'w1', payout_address: null, state: 'enrolled', seq: null, submitted_at: null, created_at: '2026-12-17T10:00:00Z', updated_at: '2026-12-17T10:00:00Z' },
    // e2: deu claim, alocação reservada
    { id: 'e2', account: 'a2', login_address: 'w2', payout_address: 'bc1p2', state: 'submitted', seq: '1', submitted_at: '2026-12-17T12:00:00Z', created_at: '2026-12-17T09:00:00Z', updated_at: '2026-12-17T12:00:00Z' },
    // e3: pago
    { id: 'e3', account: 'a3', login_address: 'w3', payout_address: 'bc1p3', state: 'submitted', seq: 2, submitted_at: '2026-12-17T11:00:00Z', created_at: '2026-12-17T08:00:00Z', updated_at: '2026-12-17T11:00:00Z' },
  ],
  progresso: [
    { citizen: 'e1', mission: 'bitflow', state: 'done', done_at: '2026-12-17T10:05:00Z' },
    { citizen: 'e1', mission: 'land', state: 'revoked', done_at: '2026-12-17T10:06:00Z' },
    { citizen: 'e1', mission: 'velha', state: 'done', done_at: '2026-12-17T10:07:00Z' },
    { citizen: 'e2', mission: 'bitflow', state: 'done', done_at: '2026-12-17T09:10:00Z' },
    { citizen: 'e2', mission: 'land', state: 'done', done_at: '2026-12-17T11:50:00Z' },
    { citizen: 'e3', mission: 'bitflow', state: 'done', done_at: '2026-12-17T08:10:00Z' },
    { citizen: 'e3', mission: 'land', state: 'done', done_at: '2026-12-17T08:20:00Z' },
  ],
  contas: [{ id: 'a1', address: 'w1' }, { id: 'a2', address: 'w2' }, { id: 'a3', address: 'w3' }],
  perfis: [{ address: 'w1', handle: 'ana' }, { address: 'w2', handle: 'bia' }],
  xs: [
    { account: 'a1', x_handle: 'ana_x', x_created_at: '2026-12-01T00:00:00Z', followers: 3, linked_at: '2026-12-17T10:01:00Z' },
    { account: 'a2', x_handle: 'bia_x', x_created_at: '2020-01-01T00:00:00Z', followers: 900, linked_at: '2026-12-17T09:01:00Z' },
  ],
  discords: [{ account: 'a2', discord_id: '123456789012345678', discord_name: 'bia#dc', role_state: 'granted', linked_at: '2026-12-17T09:30:00Z' }],
  alocacoes: [
    { citizen: 'e2', slot: 1, state: 'reserved', amount_dog: '20000', address: 'bc1p2', approved_at: null, paid_txid: null, paid_at: null },
    { citizen: 'e3', slot: 2, state: 'approved', amount_dog: 20000, address: 'bc1p3', approved_at: '2026-12-17T11:01:00Z', paid_txid: TX, paid_at: '2026-12-17T13:00:00Z' },
  ],
  xIdadeMinDias: 90,
})

test('funil conta cada etapa e o X pela idade mínima', () => {
  const r = resumirCitizens(base(), AGORA)
  assert.deepEqual(r.funil, { inscritos: 3, xOk: 1, discord: 1, missoesCompletas: 2, claim: 1, aprovados: 0, pagos: 1, espera: 0, recusados: 0 })
})

test('missões: só as ligadas, na ordem; revogada e desligada não contam como feitas', () => {
  const r = resumirCitizens(base(), AGORA)
  assert.deepEqual(r.missoes.map((m) => m.id), ['bitflow', 'land', 'extra'])
  const ana = r.pessoas.find((p) => p.handle === 'ana')!
  assert.deepEqual(Object.keys(ana.feitas), ['bitflow'])
  assert.deepEqual(ana.faltam, ['land'])
  assert.equal(ana.etapa, 'inscrito')
  assert.deepEqual(ana.x, { handle: 'ana_x', idadeDias: 16, seguidores: 3, ok: false })
  assert.deepEqual(r.porMissao, { bitflow: 3, land: 2, extra: 0 })
})

test('quem deu claim vem primeiro; pago por último; dados da alocação', () => {
  const r = resumirCitizens(base(), AGORA)
  assert.deepEqual(r.pessoas.map((p) => p.etapa), ['claim', 'inscrito', 'pago'])
  const bia = r.pessoas[0]
  assert.equal(bia.handle, 'bia')
  assert.equal(bia.ordem, 1)
  assert.equal(bia.valor, 20000)
  assert.equal(bia.recebe, 'bc1p2')
  assert.equal(bia.ultimaMissao?.id, 'land')
  const pago = r.pessoas[2]
  assert.equal(pago.handle, null)
  assert.equal(pago.x, null)
  assert.equal(pago.txid, TX)
})

test('aprovado sem txid; espera e recusado', () => {
  const l = base()
  l.alocacoes[0].state = 'approved'
  l.inscricoes[0].state = 'waitlisted'
  const r = resumirCitizens(l, AGORA)
  assert.equal(r.funil.aprovados, 1)
  assert.equal(r.funil.espera, 1)
  l.alocacoes[0].state = 'rejected'
  assert.equal(resumirCitizens(l, AGORA).funil.recusados, 1)
})

test('sem idade mínima, qualquer X vale; campanha vazia não quebra', () => {
  const l = base()
  l.xIdadeMinDias = null
  assert.equal(resumirCitizens(l, AGORA).funil.xOk, 2)
  const vazio = resumirCitizens({ ...base(), inscricoes: [], progresso: [], alocacoes: [], xs: [] }, AGORA)
  assert.equal(vazio.funil.inscritos, 0)
  assert.deepEqual(vazio.pessoas, [])
})

test('discord: nome, id e cargo de quem vinculou; null de quem não vinculou', () => {
  const r = resumirCitizens(base(), AGORA)
  assert.deepEqual(r.pessoas.find((p) => p.handle === 'bia')!.discord, { nome: 'bia#dc', id: '123456789012345678', cargo: 'granted', em: '2026-12-17T09:30:00Z' })
  assert.equal(r.pessoas.find((p) => p.handle === 'ana')!.discord, null)
  const { discords: _sem, ...semDiscord } = base()
  assert.equal(resumirCitizens(semDiscord, AGORA).funil.discord, 0)
})
