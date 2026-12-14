// Rodar: npx tsx --test lib/citizen/rules.test.ts
// As regras puras do DOG Citizen (sem banco): rodam sempre, mesmo sem o PGLITE dos testes de SQL.
import test from 'node:test'
import assert from 'node:assert/strict'
import { abreviar, coberto, creditarBatida, etapaDe, juntarRastro, lerMissoes, lerPontos, lerRegras, lerTrechos, mensagemDeProva, naJanela, normalizarEndereco, pendencias, presencaNaZona, unir, videoCompleto, type Amostra } from './rules'

const T0 = Date.parse('2026-12-01T12:00:00Z')

test('configuração: o que não foi decidido fica pendente, e valor fora da forma não vira decisão', () => {
  const vazio = lerRegras({})
  assert.equal(pendencias(vazio).length, 18)
  assert.equal(naJanela(vazio, T0), false, 'sem datas a campanha nunca está na janela')
  const r = lerRegras({
    starts_at: '2026-12-10T00:00:00Z', ends_at: '2027-01-10T00:00:00Z', terms_version: 'v1',
    holder: { required: true }, land: { accept: ['mint', 'marte'], snapshot_block: 925000 }, licence: { tiers: ['personal'], registry_version: 'r1' },
    campaign_wallet: { address: 'bc1qxyz' }, fees: { btc_reserve_sats: 1, max_fee_sats_per_batch: 1, max_fee_rate: 2.5 },
    selection: { criterion: 'x' }, review: { contest_days: 7, rules_url: 'https://x' }, payout: { confirmations: 0, postage_sats: 546 },
    video: { min_coverage: 0.1, max_rate: 9 }, x: { required: false },
  })
  // holder.required = true pede o saldo mínimo e o bloco; land.accept com valor inválido não vale; 0 confirmações não vale
  assert.deepEqual(pendencias(r), ['holder.block', 'holder.min_dog', 'land.accept', 'payout.confirmations'])
  assert.deepEqual([r.video.min_coverage, r.video.max_rate], [0.97, 1.05], 'limites fora da faixa caem no padrão')
  assert.equal(naJanela(r, T0), false)
  assert.equal(naJanela(r, Date.parse('2026-12-15T00:00:00Z')), true)
  const m = lerMissoes([{ id: 'sphere', ord: 10, kind: 'video', config: { zone: { x: 0, z: -620, r: 90 }, videos: [] } }, { id: 'bitflow', ord: 1, kind: 'link_out', config: { links: { dex: 'https://app.bitflow.finance/trade', mal: 'javascript:alert(1)', http: 'http://x.y' } } }])
  assert.deepEqual(m.map((x) => x.id), ['bitflow', 'sphere'])
  assert.deepEqual(Object.keys(m[0]!.config.links!), ['dex'], 'só https entra na lista de saída')
  assert.ok(pendencias(lerRegras({}), m).includes('mission.sphere.videos'), 'missão de vídeo sem vídeo elegível trava a abertura')
})

test('rastro: a hora é a do servidor, o passado não se inventa, e mais rápido que o teto é salto', () => {
  const r = lerRegras({}).presence
  assert.equal(lerPontos([{ x: 1, z: 2, ago: -1 }]), null)
  assert.equal(lerPontos(Array.from({ length: 13 }, () => ({ x: 0, z: 0, ago: 0 }))), null)
  let rastro: Amostra[] = []
  for (let i = 0; i < 4; i++) rastro = juntarRastro(rastro, [{ x: i * 5, z: 0, ago: 0 }], T0 + i * 1000, r).rastro
  assert.equal(rastro.length, 4)
  // um pedido que diz "isto foi há 60 s" não entra antes da última amostra já guardada
  const j = juntarRastro(rastro, [{ x: 20, z: 0, ago: 60_000 }], T0 + 4000, r)
  assert.ok(j.rastro[4]![2] > rastro[3]![2])
  // 2 km em 1 s
  const s = juntarRastro(rastro, [{ x: 2000, z: 0, ago: 0 }], T0 + 4000, r)
  assert.deepEqual([s.saltos, s.rastro.length], [1, 1])
  const zona = { x: 0, z: 0, r: 50 }
  assert.deepEqual(presencaNaZona([], zona, T0, r), { ok: false, why: 'no_trace' })
  assert.deepEqual(presencaNaZona(rastro, zona, T0 + 3000, r), { ok: false, why: 'short' })
  const longo: Amostra[] = Array.from({ length: 10 }, (_, i) => [1, 1, T0 + i * 1000] as Amostra)
  assert.equal(presencaNaZona(longo, zona, T0 + 9000, r).ok, true)
  assert.deepEqual(presencaNaZona(longo, zona, T0 + 60_000, r), { ok: false, why: 'stale' })
  assert.deepEqual(presencaNaZona([...longo, [500, 0, T0 + 10_000]], zona, T0 + 10_000, r), { ok: false, why: 'outside' })
  // um buraco maior que o teto no meio do rastro quebra a permanência
  assert.deepEqual(presencaNaZona([[1, 1, T0], [1, 1, T0 + 60_000], [1, 1, T0 + 62_000]], zona, T0 + 62_000, r), { ok: false, why: 'short' })
})

test('vídeo: união sem dobrar, teto pelo relógio do servidor, e o que não conta', () => {
  const r = lerRegras({}).video
  assert.deepEqual(unir([[0, 10], [20, 30]], [[5, 22], [40, 41]]), [[0, 30], [40, 41]])
  assert.equal(coberto([[0, 30], [40, 41]]), 31)
  assert.equal(lerTrechos([[0, 10_000], [9_000, 5_000]], 60_000), null)
  assert.equal(lerTrechos([[0, 70_000]], 60_000), null)
  assert.deepEqual(lerTrechos([[59_000, 60_300]], 60_000), [[59_000, 60_000]], 'o fim do vídeo tolera o arredondamento do player')
  const b = (trechos: Array<[number, number]>, extra = {}) => ({ trechos, rate: 1, hidden: false, ...extra })
  assert.deepEqual(creditarBatida([], b([[0, 5000]]), 5000, true, r), { assistido: [[0, 5000]], creditadoMs: 5000, sinal: null })
  // 60 s declarados em 5 s de relógio: entra só o que o tempo permite
  const pulo = creditarBatida([], b([[0, 60_000]]), 5000, true, r)
  assert.deepEqual([pulo.creditadoMs, pulo.sinal], [6000, 'overclaim'])
  // uma batida nunca credita mais que beat_max_s, por mais que demore a chegar
  assert.equal(creditarBatida([], b([[0, 60_000]]), 600_000, true, r).creditadoMs, 15_000)
  for (const [extra, zona, sinal] of [[{ hidden: true }, true, 'hidden'], [{ rate: 1.5 }, true, 'rate'], [{ rate: 0 }, true, 'rate'], [{}, false, 'out_of_zone']] as const) {
    assert.deepEqual(creditarBatida([[0, 100]], b([[100, 5000]], extra), 5000, zona, r), { assistido: [[0, 100]], creditadoMs: 0, sinal })
  }
  assert.equal(videoCompleto(58_200, 60_000, r), true)
  assert.equal(videoCompleto(58_100, 60_000, r), false)
})

test('a mensagem assinada diz o domínio, a finalidade, o nonce e a validade; o endereço não aparece inteiro na tela', () => {
  const m = mensagemDeProva({ dominio: 'play.dogcity.space', endereco: 'bc1qabc', cidadao: 'c-1', campanha: 'founding_s01', rune: 'DOG•GO•TO•THE•MOON', nonce: 'ab'.repeat(16), emitidaEm: 'a', expiraEm: 'b' })
  for (const parte of ['URI: https://play.dogcity.space', 'Purpose: runes-receive-address', 'Address: bc1qabc', `Nonce: ${'ab'.repeat(16)}`, 'Expires: b', 'moves no coins', 'seed phrase']) assert.ok(m.includes(parte), parte)
  assert.equal(normalizarEndereco('BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4'), 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4')
  assert.equal(normalizarEndereco('tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'), null, 'testnet não é destino')
  assert.equal(normalizarEndereco(' 1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2 '), '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2')
  assert.equal(abreviar('bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0'), 'bc1p0xlx…zk5jj0')
})

test('etapas da tela: "recebido" só com a alocação confirmada; enviado e aprovado têm rótulo próprio', () => {
  const e = (state: string, a: string | null) => etapaDe({ state, allocation: a ? { state: a } : null }, true)
  assert.equal(etapaDe(null, false), 'not_enrolled')
  assert.equal(etapaDe({ state: 'enrolled', allocation: null }, false), 'in_progress')
  assert.deepEqual(
    [e('enrolled', null), e('submitted', 'reserved'), e('submitted', 'reviewed'), e('submitted', 'approved'), e('submitted', 'built'), e('submitted', 'awaiting_signature'), e('submitted', 'signed'), e('submitted', 'broadcast_pending'), e('submitted', 'broadcast'), e('submitted', 'confirmed'), e('submitted', 'manual_review'), e('waitlisted', null), e('rejected', 'rejected')],
    ['ready', 'in_review', 'in_review', 'awaiting_distribution', 'awaiting_distribution', 'awaiting_distribution', 'awaiting_distribution', 'awaiting_distribution', 'sent', 'received', 'manual_review', 'waitlist', 'rejected'],
  )
})
