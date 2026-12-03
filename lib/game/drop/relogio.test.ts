// Rodar: node --import tsx --test lib/game/drop/relogio.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { ABERTA_MS, dropAtDe, horaReal, janela, janelaAtual, proximaJanela, slotsEm, solDeMiami } from './relogio'

const iso = (t: number) => new Date(t).toISOString()

test('horaReal: valores fixos da cópia de diretor.ts (nascer 6, pôr 18, meia-noite no meio da noite)', () => {
  const k = Math.round(Date.parse('2026-12-03T12:00:00Z') / 86400000 + 2440587.5 - 2451545 + -80.1918 / 360)
  const { nascer, por } = solDeMiami(k)
  assert.ok(Math.abs(horaReal(nascer) - 6) < 1e-6)
  assert.ok(Math.abs(horaReal(por) - 18) < 1e-6)
  assert.ok(Math.abs(horaReal((nascer + por) / 2) - 12) < 1e-6)
  // valores fixos da fórmula copiada (se alguém mexer na conta, estes quebram), e perto do almanaque (~06:55 e ~17:30 local)
  assert.equal(iso(nascer).slice(0, 16), '2026-12-03T11:51')
  assert.equal(iso(por).slice(0, 16), '2026-12-03T22:29')
  assert.ok(Math.abs(nascer - Date.parse('2026-12-03T11:55:00Z')) < 10 * 60_000, iso(nascer))
  assert.ok(Math.abs(por - Date.parse('2026-12-03T22:30:00Z')) < 10 * 60_000, iso(por))
})

test('meio-dia e meia-noite do jogo de 2026-12-03/04 caem onde a conta diz', () => {
  const noon = dropAtDe('2026-12-03-noon')!
  const mid = dropAtDe('2026-12-04-midnight')!
  // meio-dia: o ponto médio entre nascer e pôr (~17:16 UTC); meia-noite: o meio da noite (~05:16 UTC)
  assert.equal(iso(noon).slice(0, 13), '2026-12-03T17')
  assert.equal(iso(mid).slice(0, 13), '2026-12-04T05')
  assert.ok(Math.abs(horaReal(noon) - 12) < 1e-3, String(horaReal(noon)))
  const hm = horaReal(mid)
  assert.ok(hm < 1e-3 || hm > 24 - 1e-3, String(hm))
  // um segundo antes e depois: o lado certo da fronteira
  assert.ok(horaReal(noon - 1000) < 12 && horaReal(noon + 1000) > 12)
  assert.ok(horaReal(mid - 1000) > 23.99 && horaReal(mid + 1000) < 0.01)
  // a mesma conta que o jogo faz: dois instantes a 12 h um do outro (a noite de Miami é mais longa no inverno)
  const dif = mid - noon
  assert.ok(dif > 11.5 * 3_600_000 && dif < 12.5 * 3_600_000, String(dif))
})

test('o slot do dia UTC: meia-noite do dia 04 é o dia UTC 04, não o 03', () => {
  assert.equal(iso(dropAtDe('2026-12-04-midnight')!).slice(0, 10), '2026-12-04')
  assert.equal(iso(dropAtDe('2026-12-03-noon')!).slice(0, 10), '2026-12-03')
})

test('dropAt acerta horaReal em todo o ano (meio-dia 12,0 e meia-noite 0,0)', () => {
  for (let d = 0; d < 365; d += 7) {
    const dia = new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10)
    const n = dropAtDe(`${dia}-noon`)!
    const m = dropAtDe(`${dia}-midnight`)!
    assert.ok(Math.abs(horaReal(n) - 12) < 1e-3, `${dia} noon ${horaReal(n)}`)
    const h = horaReal(m)
    assert.ok(h < 1e-3 || h > 24 - 1e-3, `${dia} midnight ${h}`)
    assert.equal(iso(n).slice(0, 10), dia)
    assert.equal(iso(m).slice(0, 10), dia)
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
  }
})

test('slotsEm: ordem, janelas que não se sobrepõem; atual e próximo', () => {
  const mid = janela('2026-12-04-midnight')!
  const s = slotsEm(mid.dropAt)
  for (let i = 1; i < s.length; i++) {
    assert.ok(s[i].dropAt > s[i - 1].dropAt)
    assert.ok(s[i].announceAt > s[i - 1].expiresAt)
  }
  assert.equal(janelaAtual(mid.dropAt - 61_000), null)
  assert.equal(janelaAtual(mid.announceAt)!.slot, '2026-12-04-midnight')
  assert.equal(janelaAtual(mid.expiresAt - 1)!.slot, '2026-12-04-midnight')
  assert.equal(janelaAtual(mid.expiresAt), null)
  assert.equal(proximaJanela(mid.dropAt - 1000, janelaAtual(mid.dropAt - 1000))!.slot, '2026-12-04-noon')
  assert.equal(proximaJanela(mid.expiresAt, null)!.slot, '2026-12-04-noon')
})
