// Rodar: npx tsx --test lib/game/jetpack/service.test.ts
//
// O servico da cota do jetpack (status, start, beat, end) com a store na memoria (store-memory.ts, a mesma regra de
// compara-e-troca da tabela dogcity_jetpack) e o relogio do servidor por argumento. As regras em si sao provadas no jogo
// (testes/jetpack/cota_regras.test.ts); aqui o que se prova e' o ciclo de gravacao: dois pedidos ao mesmo tempo nunca
// abrem dois voos, nunca perdem uma cobranca e nunca cobram duas vezes; estado estragado no banco nunca vira cota cheia.
import test from 'node:test'
import assert from 'node:assert/strict'
import { COTA, diaUtc, estadoInicial, proximoReset, type EstadoCota } from './rules'
import { TENTATIVAS, beat, end, start, status, type Deps, type Resposta } from './service'
import { StoreMemoria } from './store-memory'

// 2026-11-30 12:00:00 UTC
const T = Date.UTC(2026, 10, 30, 12, 0, 0)
const J = 'bc1p' + 'a'.repeat(58)
const P = { x: 100, y: 20, z: -50 }
const ABA_A = 'aba-aaaaaaaa'
const ABA_B = 'aba-bbbbbbbb'

/** um banco novo, com os ids de voo contados do 1 (dois cenarios iguais dao estados iguais) */
function novo(): { d: Deps; store: StoreMemoria } {
  const store = new StoreMemoria()
  let seq = 0
  return { d: { store, novoId: () => `voo-${String(++seq).padStart(8, '0')}` }, store }
}

/** abre um voo e devolve o id (o do servidor) */
async function abrir(d: Deps, agora: number, nonce = ABA_A): Promise<string> {
  const r = await start(d, J, { op: 'start', nonce, pos: P }, agora)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body.flightId as string
}

const bate = (d: Deps, flightId: unknown, agora: number, pos: unknown = P): Promise<Resposta> => beat(d, J, { op: 'beat', flightId, pos, agl: 10 }, agora)

/** roda `outro` UMA vez, entre a proxima leitura e a gravacao de quem chamar a store em seguida */
function entreLerEGravar(store: StoreMemoria, outro: () => Promise<unknown>): void {
  store.depoisDeLer = async () => {
    store.depoisDeLer = null
    await outro()
  }
}

test('quem nunca voou: a leitura e a cota cheia, e ler nao cria linha', async () => {
  const { d, store } = novo()
  const r = await status(d, J, T)
  assert.deepEqual(r, {
    status: 200,
    body: { serverTime: T, dayQuotaMs: 180_000, remainingMs: 180_000, resetAt: proximoReset(T), flying: false, leaseEndsAt: 0, safe: null, unlimited: false },
  })
  assert.equal(store.linhas.size, 0)
  assert.equal(store.gravacoes, 0)
})

test('o voo inteiro: o id e do servidor, o tempo cobrado e o do relogio do servidor, o pouso repetido nao cobra', async () => {
  const { d, store } = novo()
  // o corpo tenta escolher o id do voo: nao entra
  const s = await start(d, J, { op: 'start', nonce: ABA_A, pos: P, id: 'cliente-escolheu', flightId: 'cliente-escolheu' }, T)
  assert.equal(s.status, 200)
  const id = s.body.flightId as string
  assert.match(id, /^voo-\d{8}$/)
  assert.deepEqual(s.body, { ok: true, flightId: id, leftMs: 180_000, grantedMs: 180_000, leaseMs: 12_000, beatMs: 4_000, serverTime: T, remainingMs: 180_000, resetAt: proximoReset(T), unlimited: false })

  assert.deepEqual((await bate(d, id, T + 4_000)).body, { ok: true, leftMs: 176_000, land: false, remainingMs: 176_000, serverTime: T + 4_000, resetAt: proximoReset(T), unlimited: false })
  assert.equal((await bate(d, id, T + 8_000)).body.leftMs, 172_000)

  // a leitura no meio do voo: voando, com o arrendamento da ultima batida, e SEM o id do voo
  const l = await status(d, J, T + 9_000)
  assert.deepEqual(Object.keys(l.body).sort(), ['dayQuotaMs', 'flying', 'leaseEndsAt', 'remainingMs', 'resetAt', 'safe', 'serverTime', 'unlimited'])
  assert.deepEqual([l.body.flying, l.body.leaseEndsAt, l.body.remainingMs, l.body.safe], [true, T + 20_000, 172_000, P])
  assert.equal(JSON.stringify(l.body).includes(id), false)

  const f = await end(d, J, { op: 'end', flightId: id }, T + 9_500)
  assert.deepEqual(f, { status: 200, body: { ok: true, chargedMs: 9_500, remainingMs: 170_500, serverTime: T + 9_500, resetAt: proximoReset(T) } })
  assert.deepEqual(store.estado(J), { dia: '2026-11-30', usoMs: 9_500, voo: null, seguro: P })

  // de novo (o sendBeacon e o pedido normal chegaram os dois): ok, nada cobrado, nada gravado
  const antes = store.gravacoes
  assert.deepEqual((await end(d, J, { op: 'end', flightId: id }, T + 11_000)).body, { ok: true, chargedMs: 0, remainingMs: 170_500, serverTime: T + 11_000, resetAt: proximoReset(T) })
  assert.equal((await status(d, J, T + 11_000)).body.remainingMs, 170_500)
  assert.equal(store.gravacoes, antes)
})

test('dois starts intercalados (duas abas): um voo abre, o outro recebe busy pela troca', async () => {
  const { d, store } = novo()
  // a aba A leu "sem linha"; antes de ela gravar, a aba B faz o start inteiro
  let rB: Resposta | null = null
  entreLerEGravar(store, async () => {
    rB = await start(d, J, { op: 'start', nonce: ABA_B, pos: P }, T + 1)
  })
  const rA = await start(d, J, { op: 'start', nonce: ABA_A, pos: P }, T)
  assert.equal(rB!.status, 200)
  assert.deepEqual(rA, { status: 409, body: { error: 'busy', retryInMs: 12_001 } })
  assert.equal(store.conflitos, 1)
  const e = store.estado(J)!
  assert.equal(e.voo!.id, rB!.body.flightId)
  assert.equal(e.voo!.nonce, ABA_B)
  assert.equal(e.usoMs, 0)
})

test('cinco starts ao mesmo tempo, cada um de uma aba: exatamente um voo', async () => {
  const { d, store } = novo()
  const rs = await Promise.all([0, 1, 2, 3, 4].map((i) => start(d, J, { op: 'start', nonce: `aba-0000000${i}`, pos: P }, T + i)))
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409, 409, 409])
  const aberto = rs.find((r) => r.status === 200)!
  assert.equal(store.estado(J)!.voo!.id, aberto.body.flightId)
  assert.equal(store.gravacoes, 1)
  // a mesma aba repetindo o pedido (a resposta se perdeu) recebe o MESMO voo, sem abrir outro
  const de_novo = await start(d, J, { op: 'start', nonce: store.estado(J)!.voo!.nonce, pos: P }, T + 500)
  assert.equal(de_novo.body.flightId, aberto.body.flightId)
})

test('voo morto, batida e leitura ao mesmo tempo: a cobranca entra uma vez so, em qualquer ordem', async () => {
  // o voo abriu em T, bateu em T+4 s e sumiu: vale 4 s + 12 s de arrendamento = 16 s, nem mais nem menos
  const cenario = async () => {
    const c = novo()
    const id = await abrir(c.d, T)
    await bate(c.d, id, T + 4_000)
    return { ...c, id }
  }
  const morto = { dia: '2026-11-30', usoMs: 16_000, voo: null, seguro: P }

  // a leitura grava enquanto a batida esta entre ler e gravar
  const a = await cenario()
  let lida: Resposta | null = null
  entreLerEGravar(a.store, async () => {
    lida = await status(a.d, J, T + 20_000)
  })
  const batida = await bate(a.d, a.id, T + 20_000)
  assert.equal(lida!.body.remainingMs, 164_000)
  assert.deepEqual(batida, { status: 410, body: { error: 'gone' } })
  assert.equal(a.store.conflitos, 1)
  assert.deepEqual(a.store.estado(J), morto)

  // a batida grava enquanto a leitura esta entre ler e gravar
  const b = await cenario()
  let batida2: Resposta | null = null
  entreLerEGravar(b.store, async () => {
    batida2 = await bate(b.d, b.id, T + 20_000)
  })
  const lida2 = await status(b.d, J, T + 20_000)
  assert.equal(batida2!.status, 410)
  assert.deepEqual([lida2.status, lida2.body.remainingMs, lida2.body.flying], [200, 164_000, false])
  assert.equal(b.store.conflitos, 1)
  assert.deepEqual(b.store.estado(J), morto)

  // os dois soltos de uma vez
  const c = await cenario()
  const [x, y] = await Promise.all([bate(c.d, c.id, T + 20_000), status(c.d, J, T + 20_000)])
  assert.deepEqual([x.status, y.body.remainingMs], [410, 164_000])
  assert.deepEqual(c.store.estado(J), morto)
})

test('voo vivo na virada do dia, batida e leitura ao mesmo tempo: nada se perde e nada dobra', async () => {
  // abre 23:59:50, bate 23:59:58 (8 s de ontem); em 00:00:02 a leitura (vira o dia) e a batida (cobra 2 s de cada dia) competem
  const V = Date.UTC(2026, 10, 30, 23, 59, 50)
  const cenario = async () => {
    const c = novo()
    const id = await abrir(c.d, V)
    await bate(c.d, id, V + 8_000)
    return { ...c, id }
  }
  // a conta certa, sem ninguem competindo
  const base = await cenario()
  assert.deepEqual((await bate(base.d, base.id, V + 12_000)).body, { ok: true, leftMs: 168_000, land: false, remainingMs: 178_000, serverTime: V + 12_000, resetAt: proximoReset(V + 12_000), unlimited: false })
  const certo = base.store.estado(J)!
  assert.deepEqual([certo.dia, certo.usoMs, certo.voo!.cobradoMs, certo.voo!.cobradoAte], ['2026-12-01', 2_000, 12_000, V + 12_000])

  // a leitura grava a virada enquanto a batida esta entre ler e gravar: a batida refaz a conta em cima
  const a = await cenario()
  entreLerEGravar(a.store, () => status(a.d, J, V + 12_000))
  const batida = await bate(a.d, a.id, V + 12_000)
  assert.deepEqual([batida.status, batida.body.leftMs, batida.body.remainingMs], [200, 168_000, 178_000])
  assert.equal(a.store.conflitos, 1)
  assert.deepEqual(a.store.estado(J), certo)

  // a batida grava enquanto a leitura esta entre ler e gravar: a leitura nao desfaz a cobranca
  const b = await cenario()
  entreLerEGravar(b.store, () => bate(b.d, b.id, V + 12_000))
  const lida = await status(b.d, J, V + 12_000)
  assert.deepEqual([lida.body.remainingMs, lida.body.flying], [178_000, true])
  assert.equal(b.store.conflitos, 1)
  assert.deepEqual(b.store.estado(J), certo)
})

test('duas batidas do mesmo voo ao mesmo tempo: o intervalo e cobrado uma vez', async () => {
  const { d, store } = novo()
  const id = await abrir(d, T)
  const [x, y] = await Promise.all([bate(d, id, T + 4_000), bate(d, id, T + 4_000)])
  assert.deepEqual([x.status, y.status, x.body.leftMs, y.body.leftMs], [200, 200, 176_000, 176_000])
  assert.equal(store.estado(J)!.usoMs, 4_000)
  assert.equal(store.estado(J)!.voo!.cobradoMs, 4_000)
})

test('outro pedido grava sempre antes: depois de TENTATIVAS a resposta e 503 retry e nada deste pedido entra', async () => {
  const { d, store } = novo()
  let versao = 0
  store.depoisDeLer = () => store.por(J, estadoInicial(T), ++versao)
  const r = await start(d, J, { op: 'start', nonce: ABA_A, pos: P }, T)
  assert.deepEqual(r, { status: 503, body: { error: 'retry' } })
  assert.equal(store.cargas, TENTATIVAS)
  assert.equal(store.conflitos, TENTATIVAS)
  assert.equal(store.gravacoes, 0)
  assert.equal(store.estado(J)!.voo, null)
})

test('estado guardado invalido falha FECHADO: 503 retry em toda operacao, nunca cota cheia, nada e gravado', async () => {
  const bom: EstadoCota = { dia: '2026-11-30', usoMs: 180_000, voo: null, seguro: null }
  const estragados: unknown[] = [
    null,
    'texto',
    [],
    {},
    { ...bom, dia: 'ontem' },
    { ...bom, usoMs: 180_001 },
    { ...bom, usoMs: -1 },
    { ...bom, usoMs: '0' },
    { dia: bom.dia, usoMs: 0, voo: null },
    { ...bom, usoMs: 0, voo: { id: 'voo-00000001' } },
    { ...bom, usoMs: 0, seguro: { x: 0, y: 0, z: 9e9 } },
  ]
  for (const ruim of estragados) {
    const { d, store } = novo()
    store.por(J, ruim, 7)
    const cru = store.linhas.get(J)!.json
    const respostas = [
      await status(d, J, T),
      await start(d, J, { op: 'start', nonce: ABA_A, pos: P }, T),
      await bate(d, 'voo-00000001', T),
      await end(d, J, { op: 'end', flightId: 'voo-00000001' }, T),
    ]
    for (const r of respostas) assert.deepEqual(r, { status: 503, body: { error: 'retry' } }, JSON.stringify(ruim))
    // uma leitura por pedido (sem insistir), nenhuma gravacao, a linha como estava
    assert.equal(store.cargas, 4)
    assert.equal(store.gravacoes + store.conflitos, 0)
    assert.deepEqual(store.linhas.get(J), { json: cru, version: 7 })
  }
})

test('a leitura grava o acerto: o voo morto e cobrado ate a ultima batida mais o arrendamento', async () => {
  const { d, store } = novo()
  await abrir(d, T)
  // a aba fechou logo depois de decolar; 30 s depois alguem le a cota
  const r = await status(d, J, T + 30_000)
  assert.deepEqual([r.body.remainingMs, r.body.flying, r.body.leaseEndsAt], [180_000 - COTA.arrendamentoMs, false, 0])
  assert.deepEqual(store.estado(J), { dia: '2026-11-30', usoMs: 12_000, voo: null, seguro: P })
  assert.equal(store.linhas.get(J)!.version, 2)
  // a segunda leitura nao tem o que gravar
  const antes = store.gravacoes
  assert.equal((await status(d, J, T + 31_000)).body.remainingMs, 168_000)
  assert.equal(store.gravacoes, antes)
  // e no dia seguinte a cota volta inteira
  assert.equal((await status(d, J, proximoReset(T) + 1)).body.remainingMs, 180_000)
})

test('os erros da regra viram as respostas do contrato, e o erro que cobrou fica gravado', async () => {
  // invalid: pedido torto nao cria linha
  const a = novo()
  for (const corpo of [{ nonce: 'curto', pos: P }, { nonce: ABA_A, pos: { x: 1, y: 2 } }, { nonce: ABA_A, pos: { x: 1, y: 2, z: 9e9 } }, null, 'x', []]) {
    assert.deepEqual(await start(a.d, J, corpo, T), { status: 400, body: { error: 'invalid' } }, JSON.stringify(corpo))
  }
  assert.equal(a.store.linhas.size, 0)

  // gone: batida de um voo que nao existe (ou de outra aba)
  const id = await abrir(a.d, T)
  assert.deepEqual(await bate(a.d, 'voo-de-outra-aba', T + 1_000), { status: 410, body: { error: 'gone' } })

  // rejected: 1 km em 4 s nao e jetpack; o voo fecha e os 4 s ficam cobrados
  const longe = await bate(a.d, id, T + 4_000, { x: P.x + 1_000, y: P.y, z: P.z })
  assert.deepEqual(longe, { status: 422, body: { error: 'rejected', reason: 'velocidade' } })
  assert.deepEqual([a.store.estado(J)!.voo, a.store.estado(J)!.usoMs], [null, 4_000])
  assert.equal((await bate(a.d, id, T + 8_000)).status, 410)

  // exhausted: a cota do dia acabou
  const b = novo()
  b.store.por(J, { dia: diaUtc(T), usoMs: 180_000, voo: null, seguro: null })
  assert.deepEqual(await start(b.d, J, { nonce: ABA_A, pos: P }, T), { status: 403, body: { error: 'exhausted', remainingMs: 0, resetAt: proximoReset(T) } })

  // land: a concessao acabou no meio do voo; a batida manda pousar e o voo fecha
  const c = novo()
  c.store.por(J, { dia: diaUtc(T), usoMs: 177_000, voo: null, seguro: null })
  const curto = await start(c.d, J, { nonce: ABA_A, pos: P }, T)
  assert.deepEqual([curto.body.leftMs, curto.body.grantedMs], [3_000, 3_000])
  const fim = await bate(c.d, curto.body.flightId, T + 4_000)
  assert.deepEqual([fim.status, fim.body.land, fim.body.leftMs, fim.body.remainingMs], [200, true, 0, 0])
  assert.deepEqual([c.store.estado(J)!.voo, c.store.estado(J)!.usoMs], [null, 180_000])
})

// ---- o regime livre da fase de teste: quem liga e' o servidor (DOGCITY_JETPACK_UNLIMITED=1), nunca o pedido ----

test('regime livre: o voo nao gasta a cota, a leitura diz unlimited, e desligar manda pousar', async () => {
  const { d, store } = novo()
  let livre = true
  const dl: Deps = { ...d, livre: () => livre }
  assert.equal((await status(dl, J, T)).body.unlimited, true)
  // o cliente nao liga o regime: um campo `unlimited` no corpo nao muda nada no servidor comum
  const comum = await start(d, J, { op: 'start', nonce: ABA_A, pos: P, unlimited: true }, T)
  assert.equal(comum.body.unlimited, false)
  await end(d, J, { op: 'end', flightId: comum.body.flightId }, T)
  // no regime livre: dez minutos no ar, nada cobrado
  const s = await start(dl, J, { op: 'start', nonce: ABA_A, pos: P }, T + 10_000)
  assert.deepEqual([s.status, s.body.unlimited], [200, true])
  const id = s.body.flightId as string
  for (let t = T + 14_000; t <= T + 610_000; t += 4_000) {
    const b = await bate(dl, id, t)
    assert.deepEqual([b.status, b.body.land, b.body.unlimited], [200, false, true])
  }
  assert.equal(store.estado(J)!.usoMs, 0)
  // outra aba continua barrada: um voo por conta
  assert.equal((await start(dl, J, { op: 'start', nonce: ABA_B, pos: P }, T + 611_000)).status, 409)
  // o servidor desliga o regime com o voo no ar: a batida seguinte manda pousar e fecha
  livre = false
  const fim = await bate(dl, id, T + 614_000)
  assert.deepEqual([fim.status, fim.body.land, fim.body.leftMs], [200, true, 0])
  assert.equal(store.estado(J)!.voo, null)
  assert.equal((await status(dl, J, T + 615_000)).body.remainingMs, 180_000)
})
