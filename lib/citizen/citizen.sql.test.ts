// Rodar: PGLITE=/caminho/node_modules/@electric-sql/pglite/dist/index.js npx tsx --test lib/citizen/citizen.sql.test.ts
// DOG Citizen contra o SQL DE VERDADE da migração 055 (PGlite): missões, prova de endereço, vídeo, seleção e lote.
// Sem `PGLITE` os testes são PULADOS: não valem como aprovados.
//
// Limite conhecido: o PGlite tem UMA conexão, então "submissões simultâneas" aqui chegam ao banco uma depois da outra.
// O que serializa de verdade no Postgres é a trava da linha da campanha (`for update` em dogcity_citizen_submit); o teste
// confere o RESULTADO (50 vagas, 1 em espera, ordem e vagas únicas), não a disputa entre conexões.
import test from 'node:test'
import assert from 'node:assert/strict'
import { agirAdmin, conferir, contestar, desafio, evento, inscrever, painel, presenca, provar, saida, solicitar, video, visao, xInicio, xRetorno, type AdminDeps, type PortaX, type Posse } from './service'
import type { ContaX } from './x'
import { abrirBancoLocal, type BancoLocal } from './sql-local'

const PGLITE = process.env.PGLITE
const pular = PGLITE ? false : 'sem PGLITE: o SQL da 055 NAO foi exercitado'
const C = 'founding_s01'
const ADMIN = 'bc1padmin'
// endereços de teste no alfabeto do bech32 (um por número, sem colisão)
const B32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const end = (i: number, p = 'bc1p'): string => p + [...i.toString(32).padStart(4, '0')].map((c) => B32[parseInt(c, 32)]).join('').padEnd(58, 'q')
const ASSINA_OK = 'assinatura-valida-de-teste'

const REGRAS = {
  starts_at: '2020-01-01T00:00:00Z',
  ends_at: '2099-01-01T00:00:00Z',
  terms_version: 't1',
  holder: { required: false, min_dog: null, block: null },
  land: { accept: ['mint'], snapshot_block: 900000 },
  licence: { tiers: ['personal', 'commercial', 'patron'], registry_version: 'r1' },
  campaign_wallet: { address: end(9999) },
  fees: { btc_reserve_sats: 200000, max_fee_sats_per_batch: 50000, max_fee_rate: 5 },
  selection: { criterion: 'first_valid_by_verification_request' },
  review: { contest_days: 7, rules_url: 'https://dogcity.space/citizen/rules' },
  payout: { confirmations: 3, postage_sats: 546 },
  presence: { dwell_s: 8, fresh_s: 20, max_speed_mps: 95, max_gap_s: 30 },
  video: { min_coverage: 0.97, max_rate: 1.05, beat_max_s: 15, resume_s: 7200, hidden_counts: false },
  social: { min_len: 20, max_reports: 0 },
  x: { required: false },
}
const ZONA = { bitflow: [-620, 0], kraken_hq: [514.74, 500.56], xverse: [-467.65, -270], the_block: [280, 484.97], vincent_house: [-275, 476.31], cathedral: [0, 620], sphere: [0, -620] } as const

interface Cena {
  db: BancoLocal
  d: AdminDeps
  relogio: { t: number }
  posses: Map<string, Posse | null>
  admin(corpo: Record<string, unknown>): Promise<Record<string, unknown>>
  novo(i: number, handle?: string): Promise<string>
  ficarNa(a: string, zona: keyof typeof ZONA, segundos?: number): Promise<void>
  pronto(i: number): Promise<string>
}

async function cena(abrir = true, regras: Record<string, unknown> = REGRAS, x?: PortaX): Promise<Cena> {
  const db = await abrirBancoLocal(PGLITE!)
  const relogio = { t: Date.parse('2026-12-01T12:00:00Z') }
  const posses = new Map<string, Posse | null>()
  let n = 0
  const d: AdminDeps = {
    rpc: db.rpc,
    enabled: true,
    mainnetPayouts: false,
    dominio: 'play.dogcity.space',
    agora: () => relogio.t,
    nonce: () => (++n).toString(16).padStart(32, '0'),
    assinaturaValida: (p) => p.signature === `${ASSINA_OK}:${p.address}` && p.message.includes(`Address: ${p.address}`),
    posse: async (a) => (posses.has(a) ? posses.get(a)! : { lotsFrom: null, lots: [] }),
    x,
  }
  const admin = (corpo: Record<string, unknown>) => agirAdmin(d, ADMIN, corpo)
  if (abrir) {
    assert.equal((await admin({ action: 'rules_set', config: regras, note: 'teste' })).ok, true)
    assert.equal((await admin({ action: 'mission_set', mission: 'kraken_hq', config: { zone: { x: 514.74, z: 500.56, r: 110 }, place: 'cinema', videos: [{ id: 'dogHome', version: 1, duration_s: 53 }] } })).ok, true)
    assert.equal((await admin({ action: 'mission_set', mission: 'sphere', config: { zone: { x: 0, z: -620, r: 90 }, place: 'dome', videos: [{ id: 'moon', version: 2, duration_s: 60 }] } })).ok, true)
    assert.deepEqual(await admin({ action: 'campaign_state', to: 'open', reason: 'teste' }), { ok: true, state: 'open' })
  }
  const novo = async (i: number, handle = `user${i}`): Promise<string> => {
    const a = end(i)
    await db.sql(`insert into public.dogcity_profiles (address, handle) values ($1, $2)`, [a, handle])
    const r = await inscrever(d, a, { terms: 't1' })
    assert.equal(r.ok, true, JSON.stringify(r))
    return a
  }
  /** anda dentro da zona por `segundos`, uma amostra por segundo, mandada de 4 em 4 (como o jogo faz) */
  const ficarNa = async (a: string, zona: keyof typeof ZONA, segundos = 10): Promise<void> => {
    const [x, z] = ZONA[zona]
    for (let s = 0; s < segundos; s += 4) {
      relogio.t += 4000
      const r = await presenca(d, a, { pts: [3, 2, 1, 0].map((k) => ({ x: x + k, z: z + 1, ago: k * 1000 })) })
      assert.equal(r.ok, true, JSON.stringify(r))
    }
  }
  /** um cidadão com tudo feito, direto no banco (para os testes de seleção: o caminho das missões tem teste próprio) */
  const pronto = async (i: number): Promise<string> => {
    const a = await novo(i)
    const [{ id }] = (await db.sql(`select e.id from public.dogcity_citizen_enrollment e join public.dogcity_phone_account c on c.id = e.account where c.address = $1`, [a])) as [{ id: string }]
    await db.sql(
      `insert into public.dogcity_citizen_mission_progress (citizen, mission, def_version) select $1, m.id, m.version from public.dogcity_citizen_mission_def m where m.campaign_id = $2 and m.enabled`,
      [id, C],
    )
    await db.sql(`update public.dogcity_citizen_enrollment set payout_address = $2 where id = $1`, [id, end(i, 'bc1q')])
    posses.set(a, { lotsFrom: 'mint', lots: [{ lot: `S01-Q01-B0001-L${String(i).padStart(3, '0')}`, tier: 'personal' }] })
    return a
  }
  return { db, d, relogio, posses, admin, novo, ficarNa, pronto }
}

const cid = (() => {
  let i = 0
  return (): string => `cid-${(++i).toString().padStart(6, '0')}`
})()

test('fechada por padrão: sem a chave de ambiente, em rascunho ou com pendência, nada abre', { skip: pular }, async () => {
  const { db, d, admin } = await cena(false)
  await db.sql(`insert into public.dogcity_profiles (address, handle) values ($1, 'ana')`, [end(1)])
  assert.deepEqual(await inscrever(d, end(1), { terms: 't1' }), { ok: false, why: 'not_open' })
  // no modo do lote em Runes (055) os parâmetros não decididos em null travam a abertura (a 063 semeia o modo manual: ver
  // onboard.sql.test.ts; aqui as regras voltam a ser as da 055, sem decisão nenhuma)
  assert.equal((await admin({ action: 'rules_set', config: {} })).ok, true)
  assert.equal((await admin({ action: 'mission_set', mission: 'sphere', config: { zone: { x: 0, z: -620, r: 90 }, place: 'dome', videos: [] } })).ok, true)
  const r = await admin({ action: 'campaign_state', to: 'open' })
  assert.equal(r.why, 'pending')
  assert.ok((r.pending as string[]).includes('campaign_wallet.address') && (r.pending as string[]).includes('mission.sphere.videos'))
  const p = await painel(d)
  assert.ok((p!.pending as string[]).length >= 17, 'o painel lista as decisões pendentes')
  // com as regras completas mas a chave de ambiente desligada, o painel não abre a campanha
  await admin({ action: 'rules_set', config: REGRAS })
  assert.deepEqual(await agirAdmin({ ...d, enabled: false }, ADMIN, { action: 'campaign_state', to: 'open' }), { ok: false, why: 'campaign_disabled' })
  await db.fechar()
})

test('depois de aberta, regras e missões ficam congeladas (nada retroativo); pausar fecha a escrita', { skip: pular }, async () => {
  const { db, d, admin, novo } = await cena()
  assert.equal((await admin({ action: 'rules_set', config: { ...REGRAS, terms_version: 't2' } })).why, 'rules_frozen')
  assert.equal((await admin({ action: 'mission_set', mission: 'sphere', enabled: false })).why, 'rules_frozen')
  const a = await novo(1)
  assert.equal((await admin({ action: 'campaign_state', to: 'paused', reason: 'manutenção' })).ok, true)
  assert.deepEqual(await evento(d, a, { mission: 'xverse', kind: 'interact', target: 'panel', cid: cid() }), { ok: false, why: 'not_open' })
  assert.equal((await visao(d, a))!.open, false)
  await db.fechar()
})

test('inscrição: pede handle e a versão dos termos em vigor; repetir não cria outra', { skip: pular }, async () => {
  const { db, d } = await cena()
  assert.deepEqual(await inscrever(d, end(1), { terms: 't1' }), { ok: false, why: 'no_handle' })
  await db.sql(`insert into public.dogcity_profiles (address, handle) values ($1, 'ana')`, [end(1)])
  assert.deepEqual(await inscrever(d, end(1), { terms: 'velha' }), { ok: false, why: 'terms' })
  const r1 = await inscrever(d, end(1), { terms: 't1' })
  const r2 = await inscrever(d, end(1), { terms: 't1' })
  assert.ok(r1.ok && r2.ok && r1.citizen === r2.citizen)
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_enrollment`))[0]!.n, 1)
  const v = (await visao(d, end(1)))!
  assert.deepEqual([v.me?.stage, v.me?.handle, v.missions.length, v.me?.required_count], ['in_progress', 'ana', 14, 14], 'as dez da 055 e as quatro visitas da 063')
  await db.fechar()
})

test('endereço de recebimento: assinatura conferida no servidor, nonce de uso único, sem replay, um endereço por cidadão', { skip: pular }, async () => {
  const { db, d, novo } = await cena()
  const a = await novo(1)
  const b = await novo(2)
  const alvo = end(501, 'bc1q')
  assert.equal((await desafio(d, a, { address: 'nao-e-endereco' })).ok, false)
  assert.deepEqual(await desafio(d, a, { address: end(9999) }), { ok: false, why: 'invalid_address' }, 'a carteira da campanha não é destino')
  const ch = await desafio(d, a, { address: alvo.toUpperCase() })
  assert.ok(ch.ok && ch.address === alvo && ch.message.includes('URI: https://play.dogcity.space') && ch.message.includes('Purpose: runes-receive-address') && ch.message.includes(`Nonce: ${ch.nonce}`))
  if (!ch.ok) return
  assert.deepEqual(await provar(d, a, { nonce: ch.nonce, signature: 'x'.repeat(40), protocol: 'bip322' }), { ok: false, why: 'bad_signature' })
  // assinatura de OUTRO endereço não serve para este desafio
  assert.deepEqual(await provar(d, a, { nonce: ch.nonce, signature: `${ASSINA_OK}:${end(777, 'bc1q')}`, protocol: 'bip322' }), { ok: false, why: 'bad_signature' })
  // o desafio é do cidadão que pediu: outro cidadão não o consome
  assert.deepEqual(await provar(d, b, { nonce: ch.nonce, signature: `${ASSINA_OK}:${alvo}`, protocol: 'bip322' }), { ok: false, why: 'challenge_gone' })
  const ok = await provar(d, a, { nonce: ch.nonce, signature: `${ASSINA_OK}:${alvo}`, protocol: 'bip322' })
  assert.ok(ok.ok && ok.address === alvo && !ok.short.includes(alvo))
  // REPLAY: a mesma assinatura e o mesmo nonce não valem duas vezes
  assert.deepEqual(await provar(d, a, { nonce: ch.nonce, signature: `${ASSINA_OK}:${alvo}`, protocol: 'bip322' }), { ok: false, why: 'challenge_gone' })
  // desafio vencido
  const ch2 = await desafio(d, a, { address: end(502, 'bc1q') })
  assert.ok(ch2.ok)
  if (!ch2.ok) return
  await db.sql(`update public.dogcity_citizen_wallet_proof set expires_at = now() - interval '1 second' where nonce = $1`, [ch2.nonce])
  assert.deepEqual(await provar(d, a, { nonce: ch2.nonce, signature: `${ASSINA_OK}:${end(502, 'bc1q')}`, protocol: 'bip322' }), { ok: false, why: 'challenge_gone' })
  // o mesmo endereço de recebimento não serve a dois cidadãos; o desafio do segundo NÃO é gasto pela recusa
  const ch3 = await desafio(d, b, { address: alvo })
  assert.ok(ch3.ok)
  if (!ch3.ok) return
  assert.deepEqual(await provar(d, b, { nonce: ch3.nonce, signature: `${ASSINA_OK}:${alvo}`, protocol: 'bip322' }), { ok: false, why: 'address_in_use' })
  assert.equal((await db.sql(`select state from public.dogcity_citizen_wallet_proof where nonce = $1`, [ch3.nonce]))[0]!.state, 'issued')
  assert.equal((await visao(d, a))!.me!.payout_address, alvo)
  await db.fechar()
})

test('interação: evento forjado sem rastro não conta, repetido não conta duas vezes, teletransporte zera a permanência', { skip: pular }, async () => {
  const { db, d, novo, ficarNa, relogio } = await cena()
  const a = await novo(1)
  // FORJADO: o pedido chega sem nenhum rastro de posição
  const f = await evento(d, a, { mission: 'xverse', kind: 'interact', target: 'panel', cid: cid() })
  assert.deepEqual(f, { ok: true, done: false, counted: false, why: 'presence_no_trace' })
  assert.equal((await evento(d, a, { mission: 'xverse', kind: 'interact', target: 'cofre', cid: cid() })).ok, false, 'alvo fora da lista')
  assert.equal((await evento(d, a, { mission: 'inventada', kind: 'interact', target: 'panel', cid: cid() })).ok, false)
  assert.equal((await evento(d, a, { mission: 'land', kind: 'interact', target: 'x', cid: cid() })).ok, false, 'terreno não se marca por evento do cliente')
  // chegou agora (uma amostra): permanência curta
  relogio.t += 4000
  await presenca(d, a, { pts: [{ x: -467, z: -270, ago: 0 }] })
  assert.equal((await evento(d, a, { mission: 'xverse', kind: 'interact', target: 'panel', cid: cid() })).why, 'presence_short')
  await ficarNa(a, 'xverse', 12)
  const c1 = cid()
  assert.deepEqual(await evento(d, a, { mission: 'xverse', kind: 'interact', target: 'panel', cid: c1 }), { ok: true, done: true, counted: true })
  // REPETIDO: o mesmo cid volta como já visto, sem novo evento nem novo progresso
  assert.deepEqual(await evento(d, a, { mission: 'xverse', kind: 'interact', target: 'panel', cid: c1 }), { ok: true, done: true, counted: false })
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_mission_progress`))[0]!.n, 1)
  // TELETRANSPORTE para a Catedral (1.000 m em 4 s): conta um salto e a permanência recomeça
  relogio.t += 4000
  await presenca(d, a, { pts: [{ x: 0, z: 620, ago: 0 }] })
  assert.equal((await evento(d, a, { mission: 'cathedral', kind: 'interact', target: 'visit_point', cid: cid() })).why, 'presence_short')
  assert.equal((await db.sql(`select jumps from public.dogcity_citizen_presence`))[0]!.jumps, 1)
  // rastro velho: parou de mandar posição
  await ficarNa(a, 'cathedral', 12)
  relogio.t += 60_000
  assert.equal((await evento(d, a, { mission: 'cathedral', kind: 'interact', target: 'visit_point', cid: cid() })).why, 'presence_stale')
  // a Casa do Vincent pede a confirmação de início do player, não "interact"
  await ficarNa(a, 'vincent_house', 12)
  assert.equal((await evento(d, a, { mission: 'vincent_house', kind: 'interact', target: 'player', cid: cid() })).ok, false)
  assert.deepEqual(await evento(d, a, { mission: 'vincent_house', kind: 'play_start', target: 'player', cid: cid() }), { ok: true, done: true, counted: true })
  // amostra fora do mundo ou com "passado" absurdo é recusada
  assert.equal((await presenca(d, a, { pts: [{ x: 99999, z: 0, ago: 0 }] })).ok, false)
  assert.equal((await presenca(d, a, { pts: [{ x: 0, z: 0, ago: -5 }] })).ok, false)
  await db.fechar()
})

test('saída da Bitflow: só destino da lista, conta o clique dentro da área, nunca vira redirecionamento aberto', { skip: pular }, async () => {
  const { db, d, novo, ficarNa } = await cena()
  const a = await novo(1)
  assert.deepEqual(await saida(d, a, { mission: 'bitflow', link: 'https://evil.example', cid: cid() }), { url: null, counted: false, why: 'unknown_link' })
  assert.deepEqual(await saida(d, a, { mission: 'xverse', link: 'dex', cid: cid() }), { url: null, counted: false, why: 'unknown_link' })
  // fora da área: o link oficial abre do mesmo jeito, mas a missão não conta
  const fora = await saida(d, a, { mission: 'bitflow', link: 'dex', cid: cid() })
  assert.deepEqual([fora.url, fora.counted], ['https://app.bitflow.finance/trade', false])
  // sem sessão: abre e não conta
  assert.deepEqual(await saida(d, null, { mission: 'bitflow', link: 'pools', cid: cid() }), { url: 'https://app.bitflow.finance/pools', counted: false, why: 'no_session' })
  await ficarNa(a, 'bitflow', 12)
  assert.deepEqual(await saida(d, a, { mission: 'bitflow', link: 'dex', cid: cid() }), { url: 'https://app.bitflow.finance/trade', counted: true })
  assert.equal((await visao(d, a))!.missions.find((m) => m.id === 'bitflow')!.done, true)
  await db.fechar()
})

test('vídeo: só conta o que tocou contra o relógio do servidor; pulo, pausa, aba oculta, velocidade e fora da zona não contam', { skip: pular }, async () => {
  const { db, d, novo, ficarNa, relogio } = await cena()
  const a = await novo(1)
  const passar = async (s: number): Promise<void> => {
    // o relógio do banco anda para trás na sessão (o PGlite não tem relógio falso), e o rastro continua fresco na zona
    await db.sql(`update public.dogcity_citizen_video_session set last_beat_at = last_beat_at - make_interval(secs => $1) where state = 'active'`, [s])
    relogio.t += 1000
    await presenca(d, a, { pts: [{ x: 0, z: -620, ago: 0 }] })
  }
  assert.equal((await video(d, a, { action: 'start', mission: 'sphere', video: 'moon' })).ok, false, 'fora da Sphere não abre sessão')
  await ficarNa(a, 'sphere', 12)
  assert.deepEqual(await video(d, a, { action: 'start', mission: 'sphere', video: 'outro' }), { ok: false, why: 'video_not_eligible' })
  const s = await video(d, a, { action: 'start', mission: 'sphere', video: 'moon' })
  assert.ok(s.ok && s.duration_ms === 60_000 && s.watched_ms === 0)
  if (!s.ok) return
  const bate = (seq: number, segs: number[][], extra: Record<string, unknown> = {}) => video(d, a, { action: 'beat', session: s.session, seq, segs, rate: 1, hidden: false, ...extra })

  // 10 s de relógio do servidor, 10 s de vídeo: conta
  await passar(10)
  let r = await bate(1, [[0, 10_000]])
  assert.ok(r.ok && r.watched_ms === 10_000 && !r.signal)
  // REPETIDA (mesmo seq): não conta de novo
  r = await bate(1, [[10_000, 20_000]])
  assert.ok(r.ok && r.watched_ms === 10_000 && r.signal === 'stale')
  // PULO na linha do tempo: diz que viu 10..60 s em 5 s de relógio. Só o que cabe no tempo decorrido entra
  await passar(5)
  r = await bate(2, [[10_000, 60_000]])
  // (o relógio do banco é o de verdade: os poucos ms do próprio teste entram no tempo decorrido)
  const teto = 10_000 + 5000 * 1.05 + 750
  assert.ok(r.ok && r.signal === 'overclaim' && r.watched_ms >= teto && r.watched_ms < teto + 200, `creditado ${r.ok && r.watched_ms}`)
  const depoisDoPulo = r.ok ? r.watched_ms : 0
  // trecho JÁ visto não conta duas vezes
  await passar(10)
  r = await bate(3, [[0, 10_000]])
  assert.ok(r.ok && r.watched_ms === depoisDoPulo)
  // aba oculta, velocidade 2x e fora da zona: nada
  await passar(10)
  assert.equal(((await bate(4, [[16_000, 26_000]], { hidden: true })) as { signal?: string }).signal, 'hidden')
  await passar(10)
  assert.equal(((await bate(5, [[16_000, 26_000]], { rate: 2 })) as { signal?: string }).signal, 'rate')
  await db.sql(`update public.dogcity_citizen_video_session set last_beat_at = last_beat_at - interval '10 seconds' where state = 'active'`)
  relogio.t += 4000
  await presenca(d, a, { pts: [{ x: 0, z: -400, ago: 0 }] })
  r = await bate(6, [[16_000, 26_000]])
  assert.ok(r.ok && r.signal === 'out_of_zone' && r.watched_ms === depoisDoPulo, 'saiu da área: a contagem para')
  // trecho fora do vídeo é pedido inválido
  assert.equal((await bate(7, [[50_000, 90_000]])).ok, false)
  // "ended" sozinho não conclui: pedir o fim com 16 s de 60 não marca a missão
  r = await video(d, a, { action: 'finish', session: s.session })
  assert.ok(r.ok && !r.done && r.signal === 'incomplete')
  // volta para a área e assiste o resto de verdade, em batidas de 10 s
  await ficarNa(a, 'sphere', 12)
  let seq = 8
  for (let de = 16_000; de < 60_000; de += 10_000) {
    await passar(10)
    r = await bate(seq++, [[de, Math.min(de + 10_000, 60_000)]])
    assert.ok(r.ok && !r.signal, JSON.stringify(r))
  }
  r = await video(d, a, { action: 'finish', session: s.session })
  assert.ok(r.ok && r.done && r.watched_ms === 60_000)
  assert.equal((await visao(d, a))!.missions.find((m) => m.id === 'sphere')!.done, true)
  const ev = (await db.sql(`select payload from public.dogcity_citizen_mission_event where kind = 'video_complete'`))[0]!.payload as { signals: string[] }
  assert.deepEqual(ev.signals.sort(), ['hidden', 'out_of_zone', 'overclaim', 'rate'], 'os sinais ficam na evidência para a revisão')
  // sessão encerrada não aceita mais batida
  assert.deepEqual(await bate(99, [[0, 1000]]), { ok: false, why: 'already_done' })
  await db.fechar()
})

test('vídeo em duas abas: a segunda toma a vez, a primeira deixa de contar; cair e voltar retoma de onde parou', { skip: pular }, async () => {
  const { db, d, novo, ficarNa } = await cena()
  const a = await novo(1)
  await ficarNa(a, 'kraken_hq', 12)
  const aba1 = await video(d, a, { action: 'start', mission: 'kraken_hq', video: 'dogHome' })
  assert.ok(aba1.ok)
  if (!aba1.ok) return
  await db.sql(`update public.dogcity_citizen_video_session set last_beat_at = last_beat_at - interval '10 seconds'`)
  await ficarNa(a, 'kraken_hq', 4)
  assert.equal(((await video(d, a, { action: 'beat', session: aba1.session, seq: aba1.seq + 1, segs: [[0, 10_000]], rate: 1 })) as { watched_ms: number }).watched_ms, 10_000)
  // a aba 2 abre o MESMO vídeo: retoma a sessão (com o que já foi visto) e leva a vez
  const aba2 = await video(d, a, { action: 'start', mission: 'kraken_hq', video: 'dogHome' })
  assert.ok(aba2.ok && aba2.session === aba1.session && aba2.resumed === true && aba2.watched_ms === 10_000 && aba2.seq > aba1.seq + 1)
  if (!aba2.ok) return
  await db.sql(`update public.dogcity_citizen_video_session set last_beat_at = last_beat_at - interval '10 seconds'`)
  // as duas abas dizem ter visto os mesmos 10 s seguintes: a aba 1 está velha, só a aba 2 conta, e uma vez só
  const v1 = await video(d, a, { action: 'beat', session: aba1.session, seq: aba1.seq + 2, segs: [[10_000, 20_000]], rate: 1 })
  assert.ok(v1.ok && v1.signal === 'stale' && v1.watched_ms === 10_000)
  const v2 = await video(d, a, { action: 'beat', session: aba2.session, seq: aba2.seq + 1, segs: [[10_000, 20_000]], rate: 1 })
  assert.ok(v2.ok && v2.watched_ms === 20_000)
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_video_session where state = 'active'`))[0]!.n, 1, 'uma sessão viva por cidadão')
  await db.fechar()
})

test('terreno e licença: conferidos no registro real, com a diferença entre lote atribuído e lote mintado', { skip: pular }, async () => {
  const { db, d, novo, posses } = await cena()
  const a = await novo(1)
  // registro fora do ar: nada é concluído nem negado
  posses.set(a, null)
  assert.deepEqual(await conferir(d, a, { cid: cid() }), { ok: true, land: false, licence: false, dog_social: false, unknown: true })
  // só o lote ATRIBUÍDO no registro selado (não mintado): a regra da campanha aceita apenas 'mint'
  posses.set(a, { lotsFrom: 'snapshot', lots: [{ lot: 'S01-Q01-B0001-L001', tier: 'patron' }] })
  assert.deepEqual(await conferir(d, a, { cid: cid() }), { ok: true, land: false, licence: false, dog_social: false, unknown: false })
  // lote mintado, sem licença
  posses.set(a, { lotsFrom: 'mint', lots: [{ lot: 'S01-Q01-B0001-L001', tier: null }] })
  assert.deepEqual(await conferir(d, a, { cid: cid() }), { ok: true, land: true, licence: false, dog_social: false, unknown: false })
  posses.set(a, { lotsFrom: 'mint', lots: [{ lot: 'S01-Q01-B0001-L001', tier: null }, { lot: 'S01-Q01-B0001-L002', tier: 'personal' }] })
  assert.deepEqual(await conferir(d, a, { cid: cid() }), { ok: true, land: true, licence: true, dog_social: false, unknown: false })
  const fotos = await db.sql(`select kind, asset_id, ok, source from public.dogcity_citizen_asset_snapshot order by id`)
  assert.equal(fotos.length, 6, 'cada conferência com resposta do registro deixa o retrato do terreno e da licença')
  assert.deepEqual(fotos[5], { kind: 'licence', asset_id: 'licence:S01-Q01-B0001-L002', ok: true, source: 'mint_holder_now' })
  await db.fechar()
})

test('Social City: só post original, vivo, do próprio cidadão, escrito depois da inscrição e sem repetir texto', { skip: pular }, async () => {
  const { db, d, novo } = await cena()
  // um post ANTERIOR à inscrição não é aproveitado
  await db.sql(`insert into public.dogcity_profiles (address, handle) values ($1, 'ana')`, [end(1)])
  const conta = (await db.rpc('dogcity_phone_account_of', { p_address: end(1), p_create: true })) as string
  await db.sql(`insert into public.dogcity_phone_post (author, body, created_at) values ($1, 'Um post antigo, de antes da campanha existir.', now() - interval '3 days')`, [conta])
  const a = end(1)
  assert.equal((await inscrever(d, a, { terms: 't1' })).ok, true)
  const outro = await novo(2)
  const social = async (): Promise<boolean> => ((await conferir(d, a, { cid: cid() })) as { dog_social: boolean }).dog_social
  assert.equal(await social(), false)
  const postar = (corpo: string, resposta: number | null = null) => db.sql(`insert into public.dogcity_phone_post (author, body, reply_to) values ($1, $2, $3) returning id`, [conta, corpo, resposta])
  await postar('gm')
  assert.equal(await social(), false, 'curto demais')
  await postar('Um post antigo, de antes da campanha existir.')
  assert.equal(await social(), false, 'repetir um post anterior não conta')
  const contaOutro = (await db.rpc('dogcity_phone_account_of', { p_address: outro, p_create: true })) as string
  const [{ id: alheio }] = (await db.sql(`insert into public.dogcity_phone_post (author, body) values ($1, 'O post de outra pessoa, bem comprido.') returning id`, [contaOutro])) as [{ id: number }]
  await postar('Uma resposta comprida ao post de outra pessoa.', alheio)
  assert.equal(await social(), false, 'resposta não é post original; post de outro não é meu')
  const [{ id: meu }] = (await postar('Cheguei na DOG CITY e já achei a Catedral.')) as [{ id: number }]
  await db.sql(`update public.dogcity_phone_post set deleted_at = now() where id = $1`, [meu])
  assert.equal(await social(), false, 'post apagado não conta')
  await db.sql(`update public.dogcity_phone_post set deleted_at = null where id = $1`, [meu])
  await db.sql(`insert into public.dogcity_phone_post_report (post, reporter, reason) values ($1, $2, 'spam')`, [meu, contaOutro])
  assert.equal(await social(), false, 'post denunciado espera a moderação')
  await db.sql(`delete from public.dogcity_phone_post_report`)
  assert.equal(await social(), true)
  // postar de novo não rende outra conclusão
  await postar('Mais um post original e comprido o bastante.')
  assert.equal(await social(), true)
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_mission_progress where mission = 'dog_social'`))[0]!.n, 1)
  await db.fechar()
})

test('solicitar verificação: revalida a posse na hora, fixa a ordem e reserva a vaga; repetir devolve a mesma', { skip: pular }, async () => {
  const { db, d, novo, pronto, posses } = await cena()
  const cru = await novo(50)
  posses.set(cru, { lotsFrom: 'mint', lots: [{ lot: 'S01-Q01-B0001-L950', tier: 'personal' }] })
  assert.equal(((await solicitar(d, cru)) as { why: string }).why, 'no_payout_address')
  const a = await pronto(1)
  const b = await pronto(2)
  // TRANSFERÊNCIA: o lote saiu da carteira depois de a missão ter sido marcada. Na submissão a posse é conferida de novo
  const loteA = posses.get(a)!
  posses.set(a, { lotsFrom: 'mint', lots: [] })
  assert.deepEqual(await solicitar(d, a), { ok: false, why: 'land_not_held' })
  posses.set(a, null)
  assert.deepEqual(await solicitar(d, a), { ok: false, why: 'registry_unavailable' })
  posses.set(a, loteA)
  const r1 = await solicitar(d, a)
  assert.deepEqual(r1, { ok: true, seq: 1, state: 'submitted', slot: 1, approved: false, dc: 0 })
  // REPETIR (falha de rede depois de reservar, duplo clique, job reexecutado): a mesma ordem e a mesma vaga
  assert.deepEqual(await solicitar(d, a), { ok: true, seq: 1, state: 'submitted', slot: 1, approved: false, dc: 0 })
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_allocation`))[0]!.n, 1)
  // REUTILIZAÇÃO: o mesmo lote (e a licença dele) aparece agora na carteira de B. Não respalda um segundo premiado
  posses.set(b, loteA)
  assert.deepEqual(await solicitar(d, b), { ok: true, seq: 2, state: 'waitlisted', slot: null, approved: false, dc: 0, why: 'asset_in_use' })
  const v = (await visao(d, a))!
  assert.deepEqual([v.me!.stage, v.me!.allocation!.slot, v.me!.allocation!.amount_dog, v.me!.credentials], ['in_review', 1, 20000, ['dog_citizen']])
  assert.deepEqual([(await visao(d, b))!.me!.stage, (await visao(d, b))!.me!.flags], ['waitlist', ['asset_in_use']])
  assert.deepEqual([v.campaign.reserved, v.campaign.approved, v.campaign.paid, v.campaign.waitlisted], [1, 0, 0, 1])
  await db.fechar()
})

test('a quinquagésima e a quinquagésima primeira: 50 vagas x 20.000 = 1.000.000 DOG, nem uma a mais; rejeição fundamentada promove a fila em ordem', { skip: pular }, async () => {
  const { db, d, pronto, admin } = await cena()
  const gente: string[] = []
  for (let i = 1; i <= 52; i++) gente.push(await pronto(i))
  // as 52 submissões saem "juntas" (ver o limite do PGlite no topo do arquivo)
  const res = await Promise.all(gente.map((a) => solicitar(d, a)))
  assert.ok(res.every((r) => r.ok))
  const ok = res as Array<{ ok: true; seq: number; state: string; slot: number | null }>
  assert.equal(new Set(ok.map((r) => r.seq)).size, 52, 'a ordem de conclusão é única')
  const comVaga = ok.filter((r) => r.state === 'submitted')
  assert.equal(comVaga.length, 50)
  assert.deepEqual(comVaga.map((r) => r.slot).sort((x, y) => x! - y!), Array.from({ length: 50 }, (_, i) => i + 1))
  assert.deepEqual(ok.filter((r) => r.state === 'waitlisted').map((r) => r.seq).sort((x, y) => x - y), [51, 52])
  const t = (await visao(d, null))!.campaign
  assert.deepEqual([t.reserved, t.reserved_dog, t.waitlisted, t.qualified], [50, 1_000_000, 2, 52])
  // o BANCO recusa a 51ª alocação e qualquer valor diferente, mesmo que alguém escreva direto na tabela
  const [{ id: extra }] = (await db.sql(`select id from public.dogcity_citizen_enrollment where seq = 51`)) as [{ id: string }]
  await assert.rejects(db.sql(`insert into public.dogcity_citizen_allocation (campaign_id, citizen, slot, amount_dog, address, land_asset, licence_asset) values ($1, $2, 51, 20000, 'bc1qextraextraextraextraextraextra', 'lot:x', 'licence:x')`, [C, extra]), /acima do teto/)
  await assert.rejects(db.sql(`insert into public.dogcity_citizen_allocation (campaign_id, citizen, slot, amount_dog, address, land_asset, licence_asset) values ($1, $2, 50, 20000, 'bc1qextraextraextraextraextraextra', 'lot:x', 'licence:x')`, [C, extra]), /vaga_idx|duplicate/)
  await assert.rejects(db.sql(`update public.dogcity_citizen_allocation set amount_dog = 30000 where slot = 7`), /exatamente 20000 DOG|nao mudam/)
  await assert.rejects(db.sql(`delete from public.dogcity_citizen_allocation where slot = 7`), /acrescimo/)

  // revisão: motivo obrigatório; fora de ordem de estado não passa
  const [{ id: aloc7 }] = (await db.sql(`select id from public.dogcity_citizen_allocation where slot = 7`)) as [{ id: string }]
  assert.equal((await admin({ action: 'review', allocation: aloc7, to: 'rejected', reason: '' })).why, 'reason_required')
  assert.equal((await admin({ action: 'review', allocation: aloc7, to: 'approved', reason: 'tudo certo' })).why, 'bad_transition', 'aprovar pede a revisão antes')
  // rejeição fundamentada: a vaga 7 vai para o PRIMEIRO da fila (seq 51), não para o 52 nem para alguém escolhido à mão
  const rej = await admin({ action: 'review', allocation: aloc7, to: 'rejected', reason: 'Lote transferido para outra conta antes da revisão.' })
  assert.equal(rej.ok, true)
  assert.deepEqual((rej.promoted as Array<{ seq: number; slot: number }>).map((p) => [p.seq, p.slot]), [[51, 7]])
  const depois = (await visao(d, null))!.campaign
  assert.deepEqual([depois.reserved, depois.reserved_dog, depois.waitlisted], [50, 1_000_000, 1])
  // o rejeitado vê o motivo, pode contestar, e não volta à vaga por conta própria
  const rejeitado = gente[ok.findIndex((r) => r.slot === 7)]!
  const vr = (await visao(d, rejeitado))!.me!
  assert.equal(vr.stage, 'rejected')
  assert.ok(vr.notes.some((n) => n.kind === 'reject' && n.reason.startsWith('Lote transferido')))
  assert.equal((await contestar(d, rejeitado, { text: 'curto' })).ok, false)
  assert.deepEqual(await contestar(d, rejeitado, { text: 'O lote continua na minha carteira, segue o txid do mint.' }), { ok: true })
  assert.equal((await painel(d))!.contests_open, 1)
  assert.deepEqual(await solicitar(d, rejeitado), { ok: true, seq: ok.find((r) => r.slot === 7)!.seq, state: 'rejected', slot: 7, approved: false, dc: 0 }, 'a submissão antiga não vira uma nova')
  assert.equal((await admin({ action: 'review', allocation: aloc7, to: 'reviewed', reason: 'voltar' })).why, 'bad_transition')
  await db.fechar()
})

test('trocar o endereço de recebimento depois de aprovado derruba a aprovação e pede nova revisão', { skip: pular }, async () => {
  const { db, d, pronto, admin } = await cena()
  const a = await pronto(1)
  await solicitar(d, a)
  const [{ id: aloc, address: antigo }] = (await db.sql(`select id, address from public.dogcity_citizen_allocation`)) as [{ id: string; address: string }]
  await admin({ action: 'review', allocation: aloc, to: 'reviewed', reason: 'evidências conferidas' })
  assert.equal((await admin({ action: 'review', allocation: aloc, to: 'approved', reason: 'dentro da regra publicada' })).ok, true)
  assert.deepEqual((await visao(d, a))!.me!.credentials.sort(), ['dog_citizen', 'founding_citizen_s01'])
  assert.equal((await visao(d, a))!.me!.stage, 'awaiting_distribution')
  const novoEnd = end(801, 'bc1q')
  const ch = await desafio(d, a, { address: novoEnd })
  assert.ok(ch.ok)
  if (!ch.ok) return
  const pr = await provar(d, a, { nonce: ch.nonce, signature: `${ASSINA_OK}:${novoEnd}`, protocol: 'bip322' })
  assert.ok(pr.ok && pr.approval_dropped === true)
  const [al] = await db.sql(`select state, address from public.dogcity_citizen_allocation`)
  assert.deepEqual([al!.state, al!.address, antigo !== novoEnd], ['reserved', novoEnd, true])
  const v = (await visao(d, a))!.me!
  assert.deepEqual([v.stage, v.credentials], ['in_review', ['dog_citizen']], 'o selo DOG Citizen fica; o da seleção espera a nova aprovação')
  await db.fechar()
})

test('lote: um pagamento por alocação, aprovação do lote EXATO, assinada antes de enviar, sem segundo pagamento na recuperação', { skip: pular }, async () => {
  const { db, d, pronto, admin } = await cena()
  const gente: string[] = []
  for (let i = 1; i <= 3; i++) gente.push(await pronto(i))
  for (const a of gente) await solicitar(d, a)
  const alocs = (await db.sql(`select id, address, slot from public.dogcity_citizen_allocation order by slot`)) as Array<{ id: string; address: string; slot: number }>
  const itens = alocs.map((a, i) => ({ allocation: a.id, vout: i, address: a.address, amount_units: '2000000000' }))
  const criar = (p: Record<string, unknown> = {}) =>
    db.rpc('dogcity_citizen_batch_create', {
      p_campaign: C,
      p_network: 'regtest',
      p_manifest: { v: 1, itens },
      p_hash: 'a'.repeat(64),
      p_items: itens,
      p_utxos: [{ outpoint: `${'1'.repeat(64)}:0`, kind: 'rune' }, { outpoint: `${'2'.repeat(64)}:1`, kind: 'btc' }],
      p_txid: 'c'.repeat(64),
      p_psbt: 'cHNidP8=',
      p_fee: 1200,
      p_vsize: 600,
      p_actor: 'service',
      ...p,
    }) as Promise<Record<string, unknown>>
  // só alocação APROVADA entra em lote
  assert.deepEqual(await criar(), { ok: false, why: 'allocation_not_approved' })
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_payout_batch`))[0]!.n, 0, 'tudo ou nada')
  for (const a of alocs) {
    await admin({ action: 'review', allocation: a.id, to: 'reviewed', reason: 'evidências conferidas' })
    await admin({ action: 'review', allocation: a.id, to: 'approved', reason: 'dentro da regra publicada' })
  }
  // destinatário diferente do endereço congelado: recusa
  assert.deepEqual(await criar({ p_items: itens.map((it, i) => (i === 1 ? { ...it, address: end(999, 'bc1q') } : it)) }), { ok: false, why: 'address_mismatch' })
  const b = await criar()
  assert.equal(b.ok, true)
  const lote = String(b.batch)
  // a MESMA alocação não entra num segundo lote, e o MESMO UTXO não é selecionado por outro lote
  assert.equal((await criar({ p_hash: 'b'.repeat(64), p_txid: 'd'.repeat(64) })).ok, false)
  assert.deepEqual(await db.rpc('dogcity_citizen_utxo_locked', { p_outpoints: [`${'1'.repeat(64)}:0`, `${'9'.repeat(64)}:0`] }), [`${'1'.repeat(64)}:0`])
  // trocar o endereço com a alocação já num lote: recusado até um admin cancelar o lote
  const ch = await desafio(d, gente[0]!, { address: end(802, 'bc1q') })
  assert.ok(ch.ok)
  if (ch.ok) assert.deepEqual(await provar(d, gente[0]!, { nonce: ch.nonce, signature: `${ASSINA_OK}:${end(802, 'bc1q')}`, protocol: 'bip322' }), { ok: false, why: 'locked_in_batch' })
  // assinar sem aprovação, aprovar com o hash errado
  assert.deepEqual(await db.rpc('dogcity_citizen_batch_signed', { p_batch: lote, p_txid: 'c'.repeat(64), p_raw_hex: '02', p_actor: 'service' }), { ok: false, why: 'not_approved' })
  assert.equal((await admin({ action: 'batch_approve', batch: lote, hash: 'f'.repeat(64) })).why, 'hash_mismatch')
  assert.equal((await admin({ action: 'batch_approve', batch: lote, hash: 'a'.repeat(64) })).ok, true)
  assert.equal((await visao(d, gente[0]!))!.me!.stage, 'awaiting_distribution')
  // a transação assinada tem de ser a construída e aprovada
  assert.deepEqual(await db.rpc('dogcity_citizen_batch_signed', { p_batch: lote, p_txid: 'e'.repeat(64), p_raw_hex: '02', p_actor: 'service' }), { ok: false, why: 'txid_mismatch' })
  const tx = (to: string, extra: Record<string, unknown> = {}) =>
    db.rpc('dogcity_citizen_batch_tx', { p_batch: lote, p_txid: 'c'.repeat(64), p_to: to, p_block_hash: null, p_height: null, p_confs: null, p_actor: 'service', p_note: null, ...extra }) as Promise<Record<string, unknown>>
  // não se envia o que não foi assinado e gravado
  assert.equal((await tx('broadcast_pending')).why, 'unknown_tx')
  assert.equal(((await db.rpc('dogcity_citizen_batch_signed', { p_batch: lote, p_txid: 'c'.repeat(64), p_raw_hex: '0200', p_actor: 'service' })) as { ok: boolean }).ok, true)
  // depois de assinado não há cancelamento: a transação existe
  assert.equal((await admin({ action: 'batch_cancel', batch: lote, reason: 'mudei de ideia' })).why, 'bad_transition')
  assert.equal((await tx('broadcast')).why, 'bad_transition', 'broadcast só depois de broadcast_pending gravado')
  assert.equal((await tx('broadcast_pending')).ok, true)
  // TIMEOUT no envio: repetir o passo não cria nada (mesmo lote, mesma transação)
  assert.deepEqual(await tx('broadcast_pending'), { ok: true, state: 'broadcast_pending', fresh: false })
  assert.equal((await tx('broadcast')).ok, true)
  // enviado NÃO é recebido: a tela mostra o txid e espera
  let v = (await visao(d, gente[0]!))!
  assert.deepEqual([v.me!.stage, v.me!.allocation!.txid, v.campaign.sent, v.campaign.paid], ['sent', 'c'.repeat(64), 3, 0])
  assert.equal((await tx('confirmed', { p_block_hash: '0'.repeat(64), p_height: 900100, p_confs: 3 })).ok, true)
  v = (await visao(d, gente[0]!))!
  assert.deepEqual([v.me!.stage, v.campaign.paid, v.campaign.paid_dog], ['received', 3, 60000])
  assert.deepEqual(await db.rpc('dogcity_citizen_utxo_locked', { p_outpoints: [`${'1'.repeat(64)}:0`] }), [], 'as travas saem quando a transação confirma')
  // REORGANIZAÇÃO depois de confirmado: o lote para em revisão manual, nada é liberado e não nasce outro pagamento
  assert.equal((await admin({ action: 'batch_hold', batch: lote, reason: 'bloco 900100 saiu da cadeia' })).ok, true)
  assert.equal((await visao(d, gente[0]!))!.me!.stage, 'manual_review')
  assert.equal((await criar({ p_hash: 'b'.repeat(64), p_txid: 'd'.repeat(64) })).ok, false, 'as alocações continuam presas ao lote original')
  assert.equal((await admin({ action: 'batch_resume', batch: lote, to: 'confirmed', reason: 'a transação voltou a confirmar no bloco 900101' })).ok, true)
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_payout_item where active`))[0]!.n, 3)
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_tx_attempt`))[0]!.n, 1)
  await db.fechar()
})

test('lote cancelado antes da assinatura devolve as alocações para revisão; substituição (RBF) pede nova aprovação', { skip: pular }, async () => {
  const { db, d, pronto, admin } = await cena()
  const a = await pronto(1)
  await solicitar(d, a)
  const [al] = (await db.sql(`select id, address from public.dogcity_citizen_allocation`)) as [{ id: string; address: string }]
  const aprovar = async (): Promise<void> => {
    await admin({ action: 'review', allocation: al.id, to: 'approved', reason: 'dentro da regra publicada' })
  }
  await admin({ action: 'review', allocation: al.id, to: 'reviewed', reason: 'evidências conferidas' })
  await aprovar()
  const criar = (hash: string, txid: string) =>
    db.rpc('dogcity_citizen_batch_create', {
      p_campaign: C, p_network: 'regtest', p_manifest: { v: 1 }, p_hash: hash, p_items: [{ allocation: al.id, vout: 0, address: al.address, amount_units: '2000000000' }],
      p_utxos: [{ outpoint: `${'1'.repeat(64)}:0`, kind: 'rune' }], p_txid: txid, p_psbt: 'x', p_fee: 500, p_vsize: 250, p_actor: 'service',
    }) as Promise<Record<string, unknown>>
  const l1 = String((await criar('a'.repeat(64), 'c'.repeat(64))).batch)
  assert.equal((await admin({ action: 'batch_cancel', batch: l1, reason: 'taxa acima do limite aprovado' })).ok, true)
  assert.equal((await db.sql(`select state from public.dogcity_citizen_allocation`))[0]!.state, 'reviewed', 'pede nova aprovação')
  assert.deepEqual(await db.rpc('dogcity_citizen_utxo_locked', { p_outpoints: [`${'1'.repeat(64)}:0`] }), [])
  await aprovar()
  const l2 = String((await criar('b'.repeat(64), 'd'.repeat(64))).batch)
  await admin({ action: 'batch_approve', batch: l2, hash: 'b'.repeat(64) })
  await db.rpc('dogcity_citizen_batch_signed', { p_batch: l2, p_txid: 'd'.repeat(64), p_raw_hex: '02', p_actor: 'service' })
  // a transação ficou presa: substituir só com o lote parado, e a substituta volta para 'built' sem aprovação
  const trocar = () =>
    db.rpc('dogcity_citizen_tx_replace', {
      p_batch: l2, p_old_txid: 'd'.repeat(64), p_txid: 'e'.repeat(64), p_psbt: 'y', p_fee: 900, p_vsize: 250, p_manifest: { v: 2 }, p_hash: 'f'.repeat(64), p_admin: ADMIN, p_reason: 'taxa baixa, presa na mempool',
    }) as Promise<Record<string, unknown>>
  assert.equal((await trocar()).why, 'bad_transition')
  await admin({ action: 'batch_hold', batch: l2, reason: 'presa na mempool' })
  assert.equal((await trocar()).ok, true)
  const lote = (await db.rpc('dogcity_citizen_batch_get', { p_batch: l2 })) as { state: string; approved_hash: string | null; attempts: Array<{ txid: string; state: string; replaces: number | null }>; items: unknown[] }
  assert.deepEqual([lote.state, lote.approved_hash, lote.items.length], ['built', null, 1])
  assert.deepEqual(lote.attempts.map((t) => [t.txid[0], t.state, t.replaces !== null]), [['d', 'replaced', false], ['e', 'built', true]], 'a substituta fica ligada à original, no mesmo lote')
  assert.equal(((await db.rpc('dogcity_citizen_batch_signed', { p_batch: l2, p_txid: 'e'.repeat(64), p_raw_hex: '02', p_actor: 'service' })) as { why: string }).why, 'not_approved')
  // retomar nunca pula adiante do estado de onde o lote parou
  await admin({ action: 'batch_approve', batch: l2, hash: 'f'.repeat(64) })
  await admin({ action: 'batch_hold', batch: l2, reason: 'conferência' })
  assert.equal((await admin({ action: 'batch_resume', batch: l2, to: 'broadcast', reason: 'tentar pular' })).why, 'cannot_skip_ahead')
  assert.equal((await admin({ action: 'batch_resume', batch: l2, to: 'awaiting_signature', reason: 'conferido' })).ok, true)
  await db.fechar()
})

test('a auditoria, as versões de regra, os eventos e as revisões só crescem', { skip: pular }, async () => {
  const { db, novo } = await cena()
  await novo(1)
  assert.ok(Number((await db.sql(`select count(*)::int n from public.dogcity_citizen_audit`))[0]!.n) >= 4)
  await assert.rejects(db.sql(`update public.dogcity_citizen_audit set actor = 'x'`), /acrescimo/)
  await assert.rejects(db.sql(`delete from public.dogcity_citizen_audit`), /acrescimo/)
  await assert.rejects(db.sql(`update public.dogcity_citizen_campaign_rule set config = '{}'::jsonb`), /acrescimo/)
  // o teto da campanha é fechado na tabela: 51 x 20.000 não cabe em 1.000.000
  await assert.rejects(db.sql(`update public.dogcity_citizen_campaign set max_slots = 51`), /check/)
  await db.fechar()
})

// ── a conta do X (064) ────────────────────────────────────────────────────────────────────────────────────────────
/** um X de mentira: o código é `cod-<chave>.<enchimento>`; a chave escolhe a conta; registra os tokens revogados */
function xFalso(contas: Record<string, ContaX>): PortaX & { revogados: string[]; trocas: Array<[string, string]> } {
  const revogados: string[] = []
  const trocas: Array<[string, string]> = []
  return {
    clientId: 'cliente-teste',
    redirect: 'https://play.dogcity.space/api/dogcity/citizen/x/callback',
    revogados,
    trocas,
    trocar: async (codigo, verificador) => {
      trocas.push([codigo, verificador])
      return codigo.startsWith('cod-') ? `tok-${codigo.slice(4).split('.')[0]}` : null
    },
    eu: async (token) => contas[token.slice(4)] ?? null,
    revogar: async (token) => {
      revogados.push(token)
    },
  }
}
const CONTA_VELHA: ContaX = { id: '1111111111', username: 'dogholder', criadaEm: '2021-03-01T00:00:00.000Z', seguidores: 320, posts: 900 }
const REGRAS_X = { ...REGRAS, x: { required: true, created_before: '2026-11-01T00:00:00Z', min_followers: 25, min_posts: 50 } }
const estadoDa = (url: string): string => new URL(url).searchParams.get('state')!

test('X: exigido, os três limites viram pendência; sem o X não abre', { skip: pular }, async () => {
  const { db, admin } = await cena(false)
  await admin({ action: 'rules_set', config: { ...REGRAS, x: { required: true } } })
  const r = await admin({ action: 'campaign_state', to: 'open' })
  assert.equal(r.why, 'pending')
  for (const p of ['x.created_before', 'x.min_followers', 'x.min_posts']) assert.ok((r.pending as string[]).includes(p), p)
  await admin({ action: 'rules_set', config: { ...REGRAS, x: undefined } })
  assert.ok(((await admin({ action: 'campaign_state', to: 'open' })).pending as string[]).includes('x.required'))
  await db.fechar()
})

test('X: o login vincula a conta pelo id, o state vale uma vez e só para quem pediu, uma conta do X para um cidadão', { skip: pular }, async () => {
  const x = xFalso({ a: CONTA_VELHA, b: { ...CONTA_VELHA, username: 'renomeado' }, c: { ...CONTA_VELHA, id: '2222222222', username: 'outra' } })
  const { db, d, novo } = await cena(true, REGRAS_X, x)
  const ana = await novo(1)
  const bia = await novo(2)
  // sem o app do X configurado: indisponível, nunca aprova no escuro
  assert.deepEqual(await xInicio({ ...d, x: undefined }, ana), { ok: false, why: 'x_unavailable' })
  const i = await xInicio(d, ana)
  assert.equal(i.ok, true)
  const url = new URL((i as { url: string }).url)
  assert.equal(url.origin + url.pathname, 'https://x.com/i/oauth2/authorize')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(url.searchParams.get('redirect_uri'), x.redirect)
  const st = estadoDa(url.href)
  // o state no banco é só o hash
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_x_oauth where state_hash = $1`, [st]))[0]!.n, 0)
  // outro cidadão não fecha o login que a Ana abriu
  assert.deepEqual(await xRetorno(d, bia, { code: 'cod-c.0123456789', state: st }), { ok: false, why: 'challenge_gone' })
  // ... e a tentativa dele não queimou o state da Ana
  assert.deepEqual(await xRetorno(d, ana, { code: 'cod-a.0123456789', state: st }), { ok: true, username: 'dogholder' })
  assert.deepEqual(x.revogados, ['tok-a'], 'o token é revogado logo depois da leitura')
  // replay do mesmo state
  assert.deepEqual(await xRetorno(d, ana, { code: 'cod-a.0123456789', state: st }), { ok: false, why: 'challenge_gone' })
  // já vinculada: não abre outro login
  assert.deepEqual(await xInicio(d, ana), { ok: false, why: 'x_already_linked' })
  // a MESMA conta do X (mesmo id, @ trocado) em outra carteira: recusada
  const ib = await xInicio(d, bia)
  assert.deepEqual(await xRetorno(d, bia, { code: 'cod-b.0123456789', state: estadoDa((ib as { url: string }).url) }), { ok: false, why: 'x_in_use' })
  // outra conta do X serve
  const ib2 = await xInicio(d, bia)
  assert.deepEqual(await xRetorno(d, bia, { code: 'cod-c.0123456789', state: estadoDa((ib2 as { url: string }).url) }), { ok: true, username: 'outra' })
  assert.equal((await visao(d, ana))!.me!.x, 'dogholder')
  // cancelado no X, state fora da forma, código recusado
  const ic = await novo(3)
  assert.deepEqual(await xRetorno(d, ic, { error: 'access_denied', state: st }), { ok: false, why: 'x_denied' })
  assert.deepEqual(await xRetorno(d, ic, { code: 'cod-a.0123456789', state: 'xyz' }), { ok: false, why: 'invalid' })
  const i3 = await xInicio(d, ic)
  assert.deepEqual(await xRetorno(d, ic, { code: 'ruim.0123456789', state: estadoDa((i3 as { url: string }).url) }), { ok: false, why: 'x_failed' })
  await db.fechar()
})

test('X: conta nova, com poucos seguidores ou poucos posts não vincula; a submissão exige o X (no serviço e no banco)', { skip: pular }, async () => {
  const x = xFalso({
    nova: { ...CONTA_VELHA, id: '3', criadaEm: '2026-11-20T00:00:00.000Z' },
    seg: { ...CONTA_VELHA, id: '4', seguidores: 3 },
    pos: { ...CONTA_VELHA, id: '5', posts: 2 },
    ok: { ...CONTA_VELHA, id: '6' },
  })
  const { db, d, pronto } = await cena(true, REGRAS_X, x)
  const a = await pronto(1)
  for (const [k, why] of [['nova', 'x_too_new'], ['seg', 'x_few_followers'], ['pos', 'x_few_posts']] as const) {
    const i = await xInicio(d, a)
    const r = await xRetorno(d, a, { code: `cod-${k}.0123456789`, state: estadoDa((i as { url: string }).url) })
    assert.equal((r as { why?: string }).why, why, k)
  }
  // nada ficou vinculado, e o motivo ficou na auditoria
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_x_link`))[0]!.n, 0)
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_audit where action = 'x_refused'`))[0]!.n, 3)
  assert.equal((await visao(d, a))!.me!.stage === 'ready', false, 'sem o X não está pronto')
  assert.deepEqual(await solicitar(d, a), { ok: false, why: 'x_not_linked' })
  // a trava do banco, sem passar pelo serviço
  const [{ id }] = (await db.sql(`select e.id from public.dogcity_citizen_enrollment e join public.dogcity_phone_account c on c.id = e.account where c.address = $1`, [a])) as [{ id: string }]
  const direto = (await db.sql(`select public.dogcity_citizen_submit_full($1, 'L1', 'L1') r`, [id]))[0]!.r as Record<string, unknown>
  assert.equal(direto.why, 'x_not_linked')
  const i = await xInicio(d, a)
  assert.equal((await xRetorno(d, a, { code: 'cod-ok.0123456789', state: estadoDa((i as { url: string }).url) })).ok, true)
  const s = await solicitar(d, a)
  assert.equal(s.ok, true, JSON.stringify(s))
  await db.fechar()
})

test('X: o rollback da 064 recusa com vínculo e, vazio, devolve a 055 (a submissão volta a não pedir o X)', { skip: pular }, async () => {
  const { readFileSync } = await import('node:fs')
  const volta = readFileSync(new URL('../../supabase/migrations/064_dogcity_citizen_x_rollback.sql', import.meta.url), 'utf8')
  const x = xFalso({ a: CONTA_VELHA })
  const { db, d, novo } = await cena(true, REGRAS_X, x)
  const a = await novo(1)
  const i = await xInicio(d, a)
  assert.equal((await xRetorno(d, a, { code: 'cod-a.0123456789', state: estadoDa((i as { url: string }).url) })).ok, true)
  await assert.rejects(db.exec(volta))
  await db.sql('delete from public.dogcity_citizen_x_link')
  await db.exec(volta)
  assert.equal((await db.sql(`select to_regclass('public.dogcity_citizen_x_link') t`))[0]!.t, null)
  assert.equal((await db.sql(`select count(*)::int n from pg_proc where proname like 'dogcity_citizen_x_%'`))[0]!.n, 0)
  const src = (await db.sql(`select prosrc from pg_proc where proname = 'dogcity_citizen_submit_full'`))[0]!.prosrc as string
  assert.ok(!src.includes('x_not_linked'))
  await db.fechar()
})
