// Rodar: node --import tsx --test lib/game/drop/relogio.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { ABERTA_MS, dropAtDe, janela, janelaAtual, proximaJanela, slotAnterior, slotsEm } from './relogio'

const iso = (t: number) => new Date(t).toISOString()

test('12:00 ET = 17:00 UTC no inverno e 16:00 UTC no verão; 00:00 ET = 05:00 / 04:00 UTC', () => {
  assert.equal(iso(dropAtDe('2026-12-04-noon')!), '2026-12-04T17:00:00.000Z')
  assert.equal(iso(dropAtDe('2026-12-04-midnight')!), '2026-12-04T05:00:00.000Z')
  assert.equal(iso(dropAtDe('2026-07-15-noon')!), '2026-07-15T16:00:00.000Z')
  assert.equal(iso(dropAtDe('2026-07-15-midnight')!), '2026-07-15T04:00:00.000Z')
})

test('o próximo drop: 2026-12-04 00:00 ET = 2026-12-04T05:00:00Z (02:00 de Brasília)', () => {
  const j = janela('2026-12-04-midnight')!
  assert.equal(iso(j.dropAt), '2026-12-04T05:00:00.000Z')
  assert.equal(iso(j.announceAt), '2026-12-04T04:59:00.000Z')
  assert.equal(iso(j.landAt), '2026-12-04T05:03:30.000Z')
})

test('a troca de março: 08/03/2026 (02:00 ET vira 03:00); 00:00 ET ainda é UTC-5 e 12:00 ET já é UTC-4', () => {
  assert.equal(iso(dropAtDe('2026-03-08-midnight')!), '2026-03-08T05:00:00.000Z')
  assert.equal(iso(dropAtDe('2026-03-08-noon')!), '2026-03-08T16:00:00.000Z')
  assert.equal(iso(dropAtDe('2026-03-07-noon')!), '2026-03-07T17:00:00.000Z')
  assert.equal(iso(dropAtDe('2026-03-09-midnight')!), '2026-03-09T04:00:00.000Z')
  // do meio-dia de 07 à meia-noite de 08 e desta ao meio-dia: 12 h de relógio de parede (11 h reais depois da troca)
  assert.equal(dropAtDe('2026-03-08-noon')! - dropAtDe('2026-03-08-midnight')!, 11 * 3_600_000)
})

test('a troca de novembro: 01/11/2026 (02:00 ET volta a 01:00); 00:00 ET ainda UTC-4 e 12:00 ET já UTC-5', () => {
  assert.equal(iso(dropAtDe('2026-11-01-midnight')!), '2026-11-01T04:00:00.000Z')
  assert.equal(iso(dropAtDe('2026-11-01-noon')!), '2026-11-01T17:00:00.000Z')
  assert.equal(iso(dropAtDe('2026-10-31-noon')!), '2026-10-31T16:00:00.000Z')
  assert.equal(iso(dropAtDe('2026-11-02-midnight')!), '2026-11-02T05:00:00.000Z')
  assert.equal(dropAtDe('2026-11-01-noon')! - dropAtDe('2026-11-01-midnight')!, 13 * 3_600_000)
})

test('o slot leva a data de ET e o drop cai no mesmo dia UTC dela, o ano todo; sempre 12:00/00:00 em ponto em ET', () => {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit', day: '2-digit' })
  for (let d = 0; d < 366; d++) {
    const dia = new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10)
    for (const [kind, h] of [['noon', '12'], ['midnight', '00']] as const) {
      const t = dropAtDe(`${dia}-${kind}`)!
      assert.equal(iso(t).slice(0, 10), dia, `${dia}-${kind}`)
      const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]))
      assert.deepEqual([p.hour, p.minute, p.second, p.day], [h, '00', '00', dia.slice(8)], `${dia}-${kind}`)
    }
  }
})

test('janela: a linha do tempo do contrato', () => {
  const j = janela('2026-12-04-midnight')!
  assert.equal(j.kind, 'midnight')
  assert.equal(j.announceAt, j.dropAt - 60_000)
  assert.equal(j.landAt, j.dropAt + 210_000)
  assert.equal(j.expiresAt, j.landAt + 30 * 60_000)
  assert.equal(ABERTA_MS, 1_800_000)
  assert.equal(janela('2026-12-04-noon')!.kind, 'noon')
})

test('slot inválido: null', () => {
  for (const s of ['', 'x', '2026-12-04', '2026-12-04-dawn', '2026-02-30-noon', '2026-13-01-noon', '2026-12-04-noon ', "2026-12-04-noon'; drop"]) {
    assert.equal(dropAtDe(s), null, s)
    assert.equal(janela(s), null, s)
    assert.equal(slotAnterior(s), null, s)
  }
})

test('slotAnterior: o meio-dia vem depois da meia-noite do mesmo dia; a meia-noite, depois do meio-dia de ontem', () => {
  assert.equal(slotAnterior('2026-12-04-noon'), '2026-12-04-midnight')
  assert.equal(slotAnterior('2026-12-04-midnight'), '2026-12-03-noon')
  assert.equal(slotAnterior('2026-03-01-midnight'), '2026-02-28-noon')
  assert.equal(slotAnterior('2027-01-01-midnight'), '2026-12-31-noon')
  for (const s of ['2026-12-04-noon', '2026-12-04-midnight', '2026-03-09-midnight', '2026-11-01-noon']) {
    assert.ok(dropAtDe(slotAnterior(s)!)! < dropAtDe(s)!, s)
  }
})

test('slotsEm: ordem, janelas que não se sobrepõem, também nas trocas de horário; atual e próximo', () => {
  for (const base of ['2026-12-04-midnight', '2026-03-08-noon', '2026-11-01-midnight']) {
    const mid = janela(base)!
    const s = slotsEm(mid.dropAt)
    for (let i = 1; i < s.length; i++) {
      assert.ok(s[i].dropAt > s[i - 1].dropAt)
      assert.ok(s[i].announceAt > s[i - 1].expiresAt)
    }
  }
  const mid = janela('2026-12-04-midnight')!
  assert.equal(janelaAtual(mid.dropAt - 61_000), null)
  assert.equal(janelaAtual(mid.announceAt)!.slot, '2026-12-04-midnight')
  assert.equal(janelaAtual(mid.expiresAt - 1)!.slot, '2026-12-04-midnight')
  assert.equal(janelaAtual(mid.expiresAt), null)
  assert.equal(proximaJanela(mid.dropAt - 1000, janelaAtual(mid.dropAt - 1000))!.slot, '2026-12-04-noon')
  assert.equal(proximaJanela(mid.expiresAt, null)!.slot, '2026-12-04-noon')
})
