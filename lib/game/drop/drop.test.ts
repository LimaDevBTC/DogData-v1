// Rodar: node --import tsx --test lib/game/drop/drop.test.ts
//
// Os drops de 10.000 $DOG no servidor, com um banco de MENTIRA (store-memory.ts) e o mint injetado. UM TESTE POR RECUSA do
// claim (na ordem do contrato), o sucesso, as corridas (duas carteiras no mesmo slot, a mesma carteira em dois slots do
// dia), o sorteio do lugar (determinístico, secreto, uniforme) e os corpos hostis.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MintHolder } from '@/lib/dog/licence-lot'
import { indiceDoSlot, pontoDoSlot, PONTOS_CANDIDATOS, RAIO_ZONA_M, SEGREDO_MIN, zonaDoSlot } from './lugar'
import { janela } from './relogio'
import { caixaEm, nosDaPonte, solturaDoSlot, SOLTURA_MAX_M, SOLTURA_MIN_M } from './deriva'
import { PREMIO_DOG, REVELA_ANTES_MS, claimDrop, carteiraCurta, parseAcao, pingDrop, readDrop, readHistory, type DropDeps } from './service'
import { MemoryDropStore } from './store-memory'

const SEGREDO = 'segredo-de-teste-0123456789'
const A = 'bc1p' + 'a'.repeat(58)
const B = 'bc1p' + 'b'.repeat(58)
const SLOT = '2026-12-04-midnight'
const J = janela(SLOT)!
const PONTOS = [{ x: 100, z: 200, agua: true as const }, { x: -3000, z: 450 }, { x: 800, z: -1500 }, { x: 5, z: 5 }]
const P = pontoDoSlot(SLOT, SEGREDO, PONTOS)!
const LOTE = 'S01-Q01-B0001-L001'
const COM_LOTE: MintHolder = { lots: [LOTE], snapshotLot: null }
const SEM_LOTE: MintHolder = { lots: [], snapshotLot: null }

function montar(opts: { now?: number; holder?: MintHolder | null; segredo?: string | null } = {}) {
  const store = new MemoryDropStore()
  const estado = { now: opts.now ?? J.landAt + 1000, holder: opts.holder === undefined ? COM_LOTE : opts.holder }
  const deps: DropDeps & { estado: typeof estado; store: MemoryDropStore } = {
    store, estado, now: () => estado.now, segredo: opts.segredo === undefined ? SEGREDO : opts.segredo, pontos: PONTOS,
    holder: async () => estado.holder,
  }
  return deps
}

/** o caminho de quem chega a pé: 4 pings, de 40 m a 3 m do ponto, 5 s um do outro, terminando em `fim` */
async function caminhar(deps: DropDeps, wallet: string, fim = deps.now() - 1000, slot = SLOT, ponto = P) {
  const passos = [40, 25, 10, 3]
  for (let i = 0; i < passos.length; i++) {
    await deps.store.addPing(wallet, slot, { x: ponto.x + passos[i], z: ponto.z, at: fim - (passos.length - 1 - i) * 5000, suspect: false })
  }
}
const claimNoPonto = (deps: DropDeps, wallet = A) => claimDrop(deps, wallet, { slot: SLOT, x: P.x + 2, z: P.z })

// ── o sorteio do lugar ─────────────────────────────────────────────────────

test('lugar: determinístico, depende do segredo e do slot, sempre na lista', () => {
  assert.deepEqual(pontoDoSlot(SLOT, SEGREDO), pontoDoSlot(SLOT, SEGREDO))
  const outro = pontoDoSlot(SLOT, SEGREDO + 'x')
  const muitos = new Set<string>()
  for (let d = 1; d <= 60; d++) {
    const p = pontoDoSlot(`2026-12-${String(d % 28 + 1).padStart(2, '0')}-${d % 2 ? 'noon' : 'midnight'}`, SEGREDO)!
    assert.ok(PONTOS_CANDIDATOS.some((q) => q.x === p.x && q.z === p.z))
    muitos.add(`${p.x},${p.z}`)
  }
  assert.ok(muitos.size > 15, 'o sorteio varia')
  // outro segredo, outro mapa de slots (as 60 posições não podem coincidir todas)
  let iguais = 0
  for (let d = 1; d <= 28; d++) {
    const slot = `2026-12-${String(d).padStart(2, '0')}-noon`
    const a = pontoDoSlot(slot, SEGREDO)!
    const b = pontoDoSlot(slot, SEGREDO + 'x')!
    if (a.x === b.x && a.z === b.z) iguais++
  }
  assert.ok(iguais < 5)
  assert.ok(outro)
})

test('lugar: sem segredo (ausente ou curto) ou sem pontos, não há lugar (falha fechada)', () => {
  assert.equal(pontoDoSlot(SLOT, null), null)
  assert.equal(pontoDoSlot(SLOT, ''), null)
  assert.equal(pontoDoSlot(SLOT, 'curto'), null)
  assert.equal(pontoDoSlot(SLOT, 'x'.repeat(SEGREDO_MIN - 1)), null)
  assert.equal(pontoDoSlot(SLOT, SEGREDO, []), null)
})

test('lugar: o HMAC é uniforme (10 mil slots numa lista de ~180 pontos, nenhum balde passa de 2,2x a média)', () => {
  const n = PONTOS_CANDIDATOS.length
  const baldes = new Array(n).fill(0)
  for (let i = 0; i < 10_000; i++) baldes[indiceDoSlot(SEGREDO, `slot-${i}`, n)]++
  const media = 10_000 / n
  assert.ok(Math.max(...baldes) < media * 2.2, `max ${Math.max(...baldes)} média ${media}`)
  assert.ok(Math.min(...baldes) > 0)
})

test('pontos.json: 500..1200 pontos espalhados no raio de 5 km, com terra e água marcadas', () => {
  const pts = JSON.parse(readFileSync(join(__dirname, 'pontos.json'), 'utf8')) as Array<{ x: number; z: number; agua?: true }>
  assert.ok(pts.length >= 500 && pts.length <= 1200, `${pts.length} pontos`)
  let naAgua = 0
  for (const p of pts) {
    const r = Math.hypot(p.x, p.z)
    assert.ok(r <= 5000, `ponto fora do raio: ${p.x},${p.z} (r ${r})`)
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z))
    assert.ok(p.agua === undefined || p.agua === true)
    if (p.agua) naAgua++
  }
  assert.ok(naAgua > 0 && naAgua < pts.length, `${naAgua} pontos na água`)
  assert.ok(pts.some((p) => p.x < -4000) && pts.some((p) => p.x > 4000))
  assert.ok(pts.some((p) => p.z < -1500) && pts.some((p) => p.z > 1500))
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    assert.ok(Math.hypot(pts[i].x - pts[j].x, pts[i].z - pts[j].z) >= 204.8, 'malha perdeu o espaçamento')
  }
})

test('zona: determinística, secreta e sempre contém o ponto exato', () => {
  const z = zonaDoSlot(SLOT, SEGREDO, P)!
  assert.deepEqual(z, zonaDoSlot(SLOT, SEGREDO, P))
  assert.equal(z.r, RAIO_ZONA_M)
  assert.ok(Math.hypot(z.x - P.x, z.z - P.z) <= z.r * 0.8)
  assert.notDeepEqual(z, zonaDoSlot(SLOT, SEGREDO + 'outro', P))
  assert.equal(zonaDoSlot(SLOT, null, P), null)
  assert.equal(zonaDoSlot(SLOT, SEGREDO, null), null)
})

test('lugar: nunca o mesmo ponto em dois slots seguidos (próximo índice quando repete o anterior)', () => {
  // com 5 pontos, o sorteio cru repete o anterior em 1 de cada 5 slots: a regra tem de empurrar para o próximo
  const dois = ['A', 'B', 'C', 'D', 'E'].map((perto, i) => ({ x: i, z: i, perto }))
  let slot: string | null = '2026-12-04-midnight'
  let ant: string | null = null
  let n = 0
  for (let k = 0; k < 400; k++) {
    const p = pontoDoSlot(slot!, SEGREDO, dois)!
    if (ant !== null) assert.notEqual(p.perto, ant, slot!)
    ant = p.perto ?? null
    slot = proximoSlot(slot!)
    n++
  }
  assert.equal(n, 400)
  // na lista de verdade, 1.000 slots seguidos sem repetir
  let a = ''
  let s2 = '2026-12-04-midnight'
  for (let k = 0; k < 1000; k++) {
    const p = pontoDoSlot(s2, SEGREDO)!
    const chave = `${p.x},${p.z}`
    assert.notEqual(chave, a, s2)
    a = chave
    s2 = proximoSlot(s2)
  }
})

/** o slot logo depois (a ordem do relógio de ET) */
function proximoSlot(slot: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})-(noon|midnight)$/.exec(slot)!
  if (m[2] === 'midnight') return `${m[1]}-noon`
  return `${new Date(Date.parse(m[1] + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)}-midnight`
}

// ── GET /api/game/drop ─────────────────────────────────────────────────────

test('GET: desde o aviso traz a zona; a soltura sai com o cargueiro, a caixa só na queda e o pouso (x/z/water) só no landAt', async () => {
  const deps = montar({ now: J.announceAt - 1 })
  let r = await readDrop(deps)
  assert.equal((r.body as any).current, null)
  assert.equal((r.body as any).next.slot, SLOT)
  deps.estado.now = J.announceAt
  r = await readDrop(deps)
  const c = (r.body as any).current
  assert.equal(c.slot, SLOT); assert.equal(c.kind, 'midnight'); assert.equal(c.amount, PREMIO_DOG)
  assert.equal(c.x, null); assert.equal(c.z, null); assert.equal(c.water, null); assert.equal(c.claimed, null)
  assert.deepEqual(c.zone, zonaDoSlot(SLOT, SEGREDO, P))
  assert.ok(Math.hypot(c.zone.x - P.x, c.zone.z - P.z) <= c.zone.r)
  assert.equal(c.announceAt, J.announceAt); assert.equal(c.landAt, J.landAt); assert.equal(c.expiresAt, J.expiresAt)
  assert.equal((r.body as any).next.slot, '2026-12-04-noon')
  assert.equal(c.release, null); assert.equal(c.box, null)
  deps.estado.now = J.dropAt - REVELA_ANTES_MS - 1
  assert.equal(((await readDrop(deps)).body as any).current.release, null)
  deps.estado.now = J.dropAt - REVELA_ANTES_MS
  const solta = ((await readDrop(deps)).body as any).current
  const d = Math.hypot(solta.release.x - P.x, solta.release.z - P.z)
  assert.ok(d >= SOLTURA_MIN_M - 0.1 && d <= SOLTURA_MAX_M + 0.1, `a soltura fica a 250..500 m do pouso (${d})`)
  assert.equal(solta.x, null); assert.equal(solta.z, null); assert.equal(solta.water, null); assert.equal(solta.box, null)
  assert.deepEqual(solta.zone, c.zone, 'a zona não muda')
  // na queda: só a caixa de agora, nunca o pouso
  for (const f of [0.001, 0.3, 0.5, 0.9, 0.999]) {
    deps.estado.now = Math.round(J.dropAt + f * (J.landAt - J.dropAt))
    const q = ((await readDrop(deps)).body as any).current
    assert.equal(q.x, null); assert.equal(q.z, null); assert.equal(q.water, null)
    assert.ok(Number.isFinite(q.box.x) && Number.isFinite(q.box.vx))
    assert.deepEqual(q.release, solta.release)
  }
  deps.estado.now = J.landAt
  const liberado = ((await readDrop(deps)).body as any).current
  assert.equal(liberado.x, P.x); assert.equal(liberado.z, P.z)
  assert.equal(liberado.water, P.agua === true)
  assert.equal(liberado.box, null)
  assert.deepEqual(liberado.zone, c.zone, 'a zona não muda quando o ponto é liberado')
  deps.estado.now = J.expiresAt
  assert.equal(((await readDrop(deps)).body as any).current, null)
})

test('GET: sem DROP_SECRET current é sempre null, mesmo com a caixa no ar (falha fechada)', async () => {
  for (const segredo of [null, 'curto']) {
    const r = await readDrop(montar({ segredo }))
    assert.equal((r.body as any).current, null)
    assert.ok((r.body as any).next)
  }
})

test('GET: caixa aberta mostra quem abriu (handle, carteira curta, hora) até expirar', async () => {
  const deps = montar()
  deps.store.handles.set(A, 'ana')
  await caminhar(deps, A)
  assert.equal((await claimNoPonto(deps)).status, 200)
  const c = ((await readDrop(deps)).body as any).current.claimed
  assert.deepEqual(c, { handle: '@ana', wallet: 'bc1p…aaaa', at: deps.estado.now })
  const h = (await readHistory(deps)).body as any
  assert.equal(h.drops.length, 1)
  assert.deepEqual(h.drops[0], { slot: SLOT, kind: 'midnight', amount: 10000, wallet: 'bc1p…aaaa', handle: '@ana', at: deps.estado.now, paidTxid: null })
  assert.equal(carteiraCurta(B), 'bc1p…bbbb')
})

// ── corpos hostis ──────────────────────────────────────────────────────────

test('corpo hostil: slot, x e z fora da forma são 400 no ping e no claim', async () => {
  const deps = montar()
  const ruins: unknown[] = [
    null, 'x', 5, [], {}, { slot: SLOT }, { slot: SLOT, x: 1 }, { slot: SLOT, x: '1', z: 2 }, { slot: SLOT, x: NaN, z: 1 },
    { slot: SLOT, x: Infinity, z: 1 }, { slot: SLOT, x: 1, z: -Infinity }, { slot: SLOT, x: 12_001, z: 0 }, { slot: SLOT, x: 0, z: -12_001 },
    { slot: SLOT, x: null, z: 0 }, { slot: 5, x: 0, z: 0 }, { slot: '2026-12-04-dawn', x: 0, z: 0 }, { slot: '2026-02-30-noon', x: 0, z: 0 },
    { slot: SLOT + 'x', x: 0, z: 0 }, { slot: "2026-12-04-noon'; drop table", x: 0, z: 0 }, { slot: 'a'.repeat(5000), x: 0, z: 0 },
  ]
  for (const b of ruins) {
    assert.equal(parseAcao(b).ok, false, JSON.stringify(b))
    assert.equal((await pingDrop(deps, A, b)).status, 400)
    assert.equal((await claimDrop(deps, A, b)).status, 400)
  }
  assert.equal(parseAcao({ slot: SLOT, x: -12_000, z: 12_000 }).ok, true)
  assert.equal(deps.store.pings.size, 0)
})

// ── o ping ─────────────────────────────────────────────────────────────────

test('ping: aceita amostra plausível; slot que não é o atual é 409 not_open', async () => {
  const deps = montar({ now: J.announceAt + 1 })
  const r = await pingDrop(deps, A, { slot: SLOT, x: 10, z: 10 })
  assert.deepEqual([r.status, r.body], [200, { ok: true, accepted: true }])
  const velho = await pingDrop(deps, A, { slot: '2026-12-03-noon', x: 10, z: 10 })
  assert.deepEqual([velho.status, velho.body], [409, { error: 'not_open' }])
  const longe = await pingDrop(deps, A, { slot: '2026-12-04-noon', x: 10, z: 10 })
  assert.equal(longe.status, 409)
  deps.estado.now = J.expiresAt
  assert.equal((await pingDrop(deps, A, { slot: SLOT, x: 10, z: 10 })).status, 409)
})

test('ping: amostra impossível (> 70 m/s) é descartada e marca a carteira suspeita no slot', async () => {
  const deps = montar({ now: J.announceAt + 1 })
  await pingDrop(deps, A, { slot: SLOT, x: 0, z: 0 })
  deps.estado.now += 5000
  const r = await pingDrop(deps, A, { slot: SLOT, x: 1000, z: 0 }) // 200 m/s
  assert.deepEqual(r.body, { ok: true, accepted: false })
  assert.equal(await deps.store.isSuspect(A, SLOT), true)
  assert.equal(await deps.store.isSuspect(B, SLOT), false)
  const bons = await deps.store.pingsSince(A, SLOT, 0)
  assert.equal(bons.length, 1)
  // dois pings colados no tempo valem 1 s de intervalo: 60 m em 0 s é 60 m/s, passa; 100 m em 0 s não
  const deps2 = montar({ now: J.announceAt + 1 })
  await pingDrop(deps2, A, { slot: SLOT, x: 0, z: 0 })
  assert.equal(((await pingDrop(deps2, A, { slot: SLOT, x: 60, z: 0 })).body as any).accepted, true)
  assert.equal(((await pingDrop(deps2, A, { slot: SLOT, x: 160, z: 0 })).body as any).accepted, false)
})

test('ping: no máximo 120 amostras por carteira e slot', async () => {
  const deps = montar({ now: J.announceAt + 1 })
  for (let i = 0; i < 150; i++) {
    deps.estado.now = J.announceAt + 1 + i * 5000
    await pingDrop(deps, A, { slot: SLOT, x: 1, z: 1 })
  }
  assert.equal(deps.store.pings.get(`${A}|${SLOT}`)!.length, 120)
})

// ── o claim: uma recusa por teste, na ordem do contrato ───────────────────

test('claim 1: antes de pousar e depois de expirar é 409 not_open; slot errado também', async () => {
  const deps = montar({ now: J.landAt - 1 })
  await caminhar(deps, A, J.landAt - 2000)
  let r = await claimNoPonto(deps)
  assert.deepEqual([r.status, r.body], [409, { error: 'not_open' }])
  deps.estado.now = J.expiresAt
  assert.equal((await claimNoPonto(deps)).status, 409)
  deps.estado.now = J.landAt + 1000
  const errado = await claimDrop(deps, A, { slot: '2026-12-04-noon', x: P.x, z: P.z })
  assert.deepEqual([errado.status, errado.body], [409, { error: 'not_open' }])
  const velho = await claimDrop(deps, A, { slot: '2026-12-03-midnight', x: P.x, z: P.z })
  assert.equal(velho.status, 409)
  assert.equal(deps.store.claims.size, 0)
})

test('claim 1: sem DROP_SECRET não há caixa: 409 not_open', async () => {
  const deps = montar({ segredo: null })
  await caminhar(deps, A)
  assert.equal((await claimNoPonto(deps)).status, 409)
})

test('claim 2: a mais de 2 m do ponto é 422 too_far (era 6 m até 20/12)', async () => {
  const deps = montar()
  await caminhar(deps, A)
  const r = await claimDrop(deps, A, { slot: SLOT, x: P.x + 2.5, z: P.z })
  assert.deepEqual([r.status, r.body], [422, { error: 'too_far' }])
})

test('claim 2: 2 m exatos ainda abrem', async () => {
  const deps = montar()
  await caminhar(deps, A)
  assert.equal((await claimDrop(deps, A, { slot: SLOT, x: P.x + 1.2, z: P.z + 1.6 })).status, 200)
})

test('claim 3: sem pings, com 2 pings, com pings velhos, de longe ou saltando: 422 no_trail', async () => {
  const sem = montar()
  assert.deepEqual([(await claimNoPonto(sem)).status, (await claimNoPonto(sem)).body], [422, { error: 'no_trail' }])

  const dois = montar()
  await dois.store.addPing(A, SLOT, { x: P.x + 5, z: P.z, at: dois.estado.now - 6000, suspect: false })
  await dois.store.addPing(A, SLOT, { x: P.x + 2, z: P.z, at: dois.estado.now - 1000, suspect: false })
  assert.equal((await claimNoPonto(dois)).status, 422)

  const velhos = montar()
  await caminhar(velhos, A, velhos.estado.now - 61_000)
  assert.equal((await claimNoPonto(velhos)).status, 422)

  const longe = montar()
  for (let i = 0; i < 4; i++) await longe.store.addPing(A, SLOT, { x: P.x + 60 - i, z: P.z, at: longe.estado.now - 20_000 + i * 5000, suspect: false })
  assert.equal((await claimNoPonto(longe)).status, 422) // o último ping está a 57 m

  const pulo = montar()
  const base = pulo.estado.now
  await pulo.store.addPing(A, SLOT, { x: P.x + 900, z: P.z, at: base - 12_000, suspect: false })
  await pulo.store.addPing(A, SLOT, { x: P.x + 20, z: P.z, at: base - 7000, suspect: false }) // 176 m/s
  await pulo.store.addPing(A, SLOT, { x: P.x + 3, z: P.z, at: base - 2000, suspect: false })
  assert.equal((await claimNoPonto(pulo)).status, 422)
  assert.equal(pulo.store.claims.size, 0)
})

test('claim 3: um salto antigo (fora dos 60 s do rastro) nao bloqueia quem depois anda até a caixa (23/12)', async () => {
  const deps = montar({ now: J.announceAt + 1 })
  await pingDrop(deps, A, { slot: SLOT, x: 0, z: 0 })
  deps.estado.now += 25
  await pingDrop(deps, A, { slot: SLOT, x: 9000, z: 0 }) // marca suspeita (duas abas na mesma carteira)
  assert.equal(await deps.store.isSuspect(A, SLOT), true)
  deps.estado.now = J.landAt + 1000
  await caminhar(deps, A)
  const r = await claimNoPonto(deps)
  assert.equal(r.status, 200, JSON.stringify(r.body))
})

test('claim 3: um salto dentro dos 60 s do rastro ainda bloqueia: 422 no_trail', async () => {
  const deps = montar()
  await caminhar(deps, A)
  await pingDrop(deps, A, { slot: SLOT, x: P.x + 9000, z: P.z }) // salto agora
  const r = await claimNoPonto(deps)
  assert.deepEqual([r.status, r.body], [422, { error: 'no_trail' }])
})

test('claim 1b: com a caixa já aberta, quem chega depois (mesmo marcado suspeito, longe ou sem caminho) ouve already_claimed', async () => {
  const deps = montar()
  await caminhar(deps, A)
  assert.equal((await claimNoPonto(deps, A)).status, 200)
  await pingDrop(deps, B, { slot: SLOT, x: P.x, z: P.z })
  await pingDrop(deps, B, { slot: SLOT, x: P.x + 9000, z: P.z }) // suspeita
  for (const corpo of [{ slot: SLOT, x: P.x, z: P.z }, { slot: SLOT, x: P.x + 50, z: P.z }]) {
    const r = await claimDrop(deps, B, corpo)
    assert.deepEqual([r.status, r.body], [409, { error: 'already_claimed' }])
  }
})

test('claim 3: o caminho de uma carteira não vale para outra', async () => {
  const deps = montar()
  await caminhar(deps, A)
  assert.equal((await claimNoPonto(deps, B)).status, 422)
})

test('claim 4: carteira sem lote é 403 not_owner; o mint mudo é 503 not_ready (falha fechada)', async () => {
  const sem = montar({ holder: SEM_LOTE })
  await caminhar(sem, A)
  const r = await claimNoPonto(sem)
  assert.deepEqual([r.status, r.body], [403, { error: 'not_owner' }])
  const mudo = montar({ holder: null })
  await caminhar(mudo, A)
  const m = await claimNoPonto(mudo)
  assert.deepEqual([m.status, m.body], [503, { error: 'not_ready' }])
  assert.equal(sem.store.claims.size + mudo.store.claims.size, 0)
})

test('claim 4: o lote do snapshot ainda reservado conta como lote; lote de empresa (setor 8) não', async () => {
  const snap = montar({ holder: { lots: [], snapshotLot: LOTE } })
  await caminhar(snap, A)
  assert.equal((await claimNoPonto(snap)).status, 200)
  const emp = montar({ holder: { lots: ['S08-Q01-B0001-L001'], snapshotLot: null } })
  await caminhar(emp, A)
  assert.equal((await claimNoPonto(emp)).status, 403)
})

test('claim 5: quem já ganhou um drop no mesmo dia UTC é 409 daily_limit; no dia seguinte volta a valer', async () => {
  const deps = montar()
  await caminhar(deps, A)
  assert.equal((await claimNoPonto(deps)).status, 200)
  // o meio-dia seguinte (17h UTC do mesmo dia 04)
  const J2 = janela('2026-12-04-noon')!
  const P2 = pontoDoSlot(J2.slot, SEGREDO, PONTOS)!
  deps.estado.now = J2.landAt + 1000
  await caminhar(deps, A, deps.estado.now - 1000, J2.slot, P2)
  const r = await claimDrop(deps, A, { slot: J2.slot, x: P2.x, z: P2.z })
  assert.deepEqual([r.status, r.body], [409, { error: 'daily_limit' }])
  // a meia-noite do dia 05 (dia UTC novo): vale
  const J3 = janela('2026-12-05-midnight')!
  const P3 = pontoDoSlot(J3.slot, SEGREDO, PONTOS)!
  deps.estado.now = J3.landAt + 1000
  await caminhar(deps, A, deps.estado.now - 1000, J3.slot, P3)
  assert.equal((await claimDrop(deps, A, { slot: J3.slot, x: P3.x, z: P3.z })).status, 200)
  assert.equal(deps.store.claims.size, 2)
})

test('claim 6: quem chega depois no slot já ganho é 409 already_claimed', async () => {
  const deps = montar()
  await caminhar(deps, A)
  await caminhar(deps, B)
  assert.equal((await claimNoPonto(deps, A)).status, 200)
  const r = await claimNoPonto(deps, B)
  assert.deepEqual([r.status, r.body], [409, { error: 'already_claimed' }])
  assert.equal(deps.store.claims.get(SLOT)!.wallet, A)
})

test('claim 6: duas carteiras ao mesmo tempo: uma ganha, a outra já_claimed (nunca dois)', async () => {
  const deps = montar()
  const carteiras = ['bc1p' + 'c'.repeat(58), 'bc1p' + 'd'.repeat(58), 'bc1p' + 'e'.repeat(58), A, B]
  for (const w of carteiras) await caminhar(deps, w)
  const rs = await Promise.all(carteiras.map((w) => claimNoPonto(deps, w)))
  assert.equal(rs.filter((r) => r.status === 200).length, 1)
  assert.equal(rs.filter((r) => (r.body as any).error === 'already_claimed').length, 4)
  assert.equal(deps.store.claims.size, 1)
})

test('claim: sucesso grava o ganhador "a pagar" com o lote que provou a posse', async () => {
  const deps = montar()
  await caminhar(deps, A)
  const r = await claimNoPonto(deps)
  assert.deepEqual([r.status, r.body], [200, { ok: true, amount: 10000, slot: SLOT }])
  const g = deps.store.claims.get(SLOT)!
  assert.equal(g.wallet, A); assert.equal(g.lot, LOTE); assert.equal(g.amount, 10000)
  assert.equal(g.paidTxid, null)
  assert.equal(g.x, P.x); assert.equal(g.z, P.z)
})

test('claim: a ordem das conferências é a do contrato (cada recusa vem antes da seguinte)', async () => {
  // sem caminho E sem lote: a falta de caminho (3) vem antes de não ser dono (4)
  const a = montar({ holder: SEM_LOTE })
  assert.equal(((await claimNoPonto(a)).body as any).error, 'no_trail')
  // longe E sem caminho: too_far (2) antes de no_trail (3)
  const b = montar()
  assert.equal(((await claimDrop(b, A, { slot: SLOT, x: P.x + 50, z: P.z })).body as any).error, 'too_far')
  // não dono E já ganhou no dia: not_owner (4) antes de daily_limit (5)
  const c = montar({ holder: SEM_LOTE })
  await caminhar(c, A)
  await c.store.claim({ slot: '2026-12-04-noon', kind: 'noon', wallet: A, lot: LOTE, amount: 10000, x: 0, z: 0, at: c.estado.now })
  assert.equal(((await claimNoPonto(c)).body as any).error, 'not_owner')
  // já ganhou no dia E o slot está tomado: a caixa aberta (1b) responde antes de daily_limit (5), desde 23/12
  const d = montar()
  await caminhar(d, A)
  await d.store.claim({ slot: '2026-12-04-noon', kind: 'noon', wallet: A, lot: LOTE, amount: 10000, x: 0, z: 0, at: d.estado.now })
  await d.store.claim({ slot: SLOT, kind: 'midnight', wallet: B, lot: LOTE, amount: 10000, x: 0, z: 0, at: d.estado.now })
  assert.equal(((await claimNoPonto(d)).body as any).error, 'already_claimed')
  // já ganhou no dia com o slot livre: daily_limit (5)
  const e = montar()
  await caminhar(e, A)
  await e.store.claim({ slot: '2026-12-04-noon', kind: 'noon', wallet: A, lot: LOTE, amount: 10000, x: 0, z: 0, at: e.estado.now })
  assert.equal(((await claimNoPonto(e)).body as any).error, 'daily_limit')
})

test('histórico: ordem do mais novo ao mais velho, no máximo 60', async () => {
  const deps = montar()
  for (let i = 0; i < 70; i++) {
    const dia = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)
    await deps.store.claim({ slot: `${dia}-noon`, kind: 'noon', wallet: i % 2 ? A : B, lot: LOTE, amount: 10000, x: 0, z: 0, at: Date.UTC(2026, 0, 1 + i, 17) })
  }
  const h = (await readHistory(deps)).body as any
  assert.equal(h.drops.length, 60)
  assert.ok(h.drops[0].at > h.drops[59].at)
  assert.equal(h.drops[0].handle, null)
})

// ── a deriva da caixa (20/12) ──────────────────────────────────────────────

test('deriva: começa na soltura, termina no pouso, contínua, e é determinística pelo segredo', () => {
  const s = solturaDoSlot(SLOT, SEGREDO, P)
  const ini = caixaEm(SLOT, SEGREDO, P, J.dropAt, J.landAt, J.dropAt + 1)
  assert.ok(Math.hypot(ini.x - s.x, ini.z - s.z) < 2)
  const fim = caixaEm(SLOT, SEGREDO, P, J.dropAt, J.landAt, J.landAt - 1)
  assert.ok(Math.hypot(fim.x - P.x, fim.z - P.z) < 2)
  let ant = ini
  for (let t = J.dropAt + 500; t < J.landAt; t += 500) {
    const c = caixaEm(SLOT, SEGREDO, P, J.dropAt, J.landAt, t)
    assert.ok(Math.hypot(c.x - ant.x, c.z - ant.z) < 25, 'sem salto')
    // a velocidade bate com o caminho
    const c2 = caixaEm(SLOT, SEGREDO, P, J.dropAt, J.landAt, t + 100)
    assert.ok(Math.abs((c2.x - c.x) / 0.1 - c.vx) < 0.5 || Math.floor((t - J.dropAt) / 10_000) !== Math.floor((t + 100 - J.dropAt) / 10_000))
    ant = c
  }
  assert.deepEqual(caixaEm(SLOT, SEGREDO, P, J.dropAt, J.landAt, J.dropAt + 77_000), caixaEm(SLOT, SEGREDO, P, J.dropAt, J.landAt, J.dropAt + 77_000))
  assert.notDeepEqual(nosDaPonte(SLOT, SEGREDO, 210_000), nosDaPonte(SLOT, SEGREDO + 'x', 210_000))
})

test('deriva: no meio da queda, a caixa de agora e a soltura não entregam o pouso (erro médio > 100 m)', () => {
  // o atacante sabe a fórmula: estima L = (P(f) - S(1 - f)) / f. Mede o erro em muitos slots
  const erros: number[] = []
  for (let d = 1; d <= 200; d++) {
    const slot = `2027-${String((d % 12) + 1).padStart(2, '0')}-${String((d % 28) + 1).padStart(2, '0')}-${d % 2 ? 'noon' : 'midnight'}`
    const j = janela(slot)!
    const L = { x: 1000, z: -500 }
    const s = solturaDoSlot(slot, SEGREDO, L)
    const f = 0.5
    const c = caixaEm(slot, SEGREDO, L, j.dropAt, j.landAt, j.dropAt + f * (j.landAt - j.dropAt))
    const ex = (c.x - s.x * (1 - f)) / f
    const ez = (c.z - s.z * (1 - f)) / f
    erros.push(Math.hypot(ex - L.x, ez - L.z))
  }
  const media = erros.reduce((a, b) => a + b, 0) / erros.length
  assert.ok(media > 100, `erro médio ${media.toFixed(0)} m`)
})
