// Rodar: PGLITE=/caminho/node_modules/@electric-sql/pglite/dist/index.js npx tsx --test lib/citizen/onboard.sql.test.ts
// DOG Citizen como ONBOARDING (migração 063) contra o SQL de verdade (PGlite, com a 055 e o livro de DC Points da 042):
// a campanha semeada abre sem pendência no modo manual, a submissão limpa é aprovada na hora com 500 DC (uma vez, fora do
// teto do dia) e o cargo do Discord, o admin paga à mão com o txid, e mais vagas promovem a fila. Sem `PGLITE`: PULADOS.
import test from 'node:test'
import assert from 'node:assert/strict'
import { lerRegras, pendencias } from './rules'
import { agirAdmin, inscrever, painel, solicitar, visao, type AdminDeps, type Posse } from './service'
import { abrirBancoLocal, type BancoLocal } from './sql-local'

const PGLITE = process.env.PGLITE
const pular = PGLITE ? false : 'sem PGLITE: o SQL da 063 NAO foi exercitado'
const C = 'founding_s01'
const ADMIN = 'bc1padmin'
const B32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const end = (i: number, p = 'bc1p'): string => p + [...i.toString(32).padStart(4, '0')].map((c) => B32[parseInt(c, 32)]).join('').padEnd(58, 'q')
const TX = (c: string): string => c.repeat(64)
const DISCORD = (i: number): string => `9${String(i).padStart(17, '0')}`
const XID = (i: number): string => `7${String(i).padStart(12, '0')}`
const ANOS_ATRAS = (n: number): string => new Date(Date.now() - n * 365 * 86_400_000).toISOString()

interface Cena {
  db: BancoLocal
  d: AdminDeps
  posses: Map<string, Posse | null>
  cargos: string[]
  falhaCargo: { v: string | null }
  admin(corpo: Record<string, unknown>): Promise<Record<string, unknown>>
  novo(i: number): Promise<string>
  pronto(i: number): Promise<string>
  conta(a: string): Promise<string>
  alocacao(a: string): Promise<Record<string, unknown>>
}

async function cena(): Promise<Cena> {
  const db = await abrirBancoLocal(PGLITE!)
  const posses = new Map<string, Posse | null>()
  const cargos: string[] = []
  const falhaCargo = { v: null as string | null }
  let n = 0
  const d: AdminDeps = {
    rpc: db.rpc,
    enabled: true,
    mainnetPayouts: false,
    dominio: 'play.dogcity.space',
    agora: () => Date.now(),
    nonce: () => (++n).toString(16).padStart(32, '0'),
    assinaturaValida: () => false,
    posse: async (a) => (posses.has(a) ? posses.get(a)! : { lotsFrom: null, lots: [] }),
    discord: {
      darCargo: async (id) => {
        cargos.push(id)
        return falhaCargo.v ? { ok: false, error: falhaCargo.v } : { ok: true }
      },
    },
    xLigado: true,
  }
  const admin = (corpo: Record<string, unknown>) => agirAdmin(d, ADMIN, corpo)
  // a regra semeada pela 063 (versão 2): abre sem nenhuma decisão a mais
  assert.deepEqual(await admin({ action: 'campaign_state', to: 'open', reason: 'teste' }), { ok: true, state: 'open' })
  const novo = async (i: number): Promise<string> => {
    const a = end(i)
    await db.sql(`insert into public.dogcity_profiles (address, handle) values ($1, $2)`, [a, `user${i}`])
    // o X (08/12): conectado antes de entrar, com 2 anos de conta
    const c = (await db.rpc('dogcity_phone_account_of', { p_address: a, p_create: true })) as string
    const lx = (await db.rpc('dogcity_citizen_x_link', { p_account: c, p_x_id: XID(i), p_handle: `user${i}`, p_created_at: ANOS_ATRAS(2), p_followers: 10 })) as Record<string, unknown>
    assert.equal(lx.ok, true, JSON.stringify(lx))
    const r = await inscrever(d, a, { terms: 'citizen-2026-12' })
    assert.equal(r.ok, true, JSON.stringify(r))
    return a
  }
  const pronto = async (i: number): Promise<string> => {
    const a = await novo(i)
    const [{ id }] = (await db.sql(`select e.id from public.dogcity_citizen_enrollment e join public.dogcity_phone_account c on c.id = e.account where c.address = $1`, [a])) as [{ id: string }]
    await db.sql(
      `insert into public.dogcity_citizen_mission_progress (citizen, mission, def_version) select $1, m.id, m.version from public.dogcity_citizen_mission_def m where m.campaign_id = $2 and m.enabled`,
      [id, C],
    )
    posses.set(a, { lotsFrom: 'mint', lots: [{ lot: `S01-Q01-B0001-L${String(i).padStart(3, '0')}`, tier: 'personal' }] })
    return a
  }
  const conta = async (a: string): Promise<string> => String(((await db.sql(`select id from public.dogcity_phone_account where address = $1`, [a])) as [{ id: string }])[0].id)
  const alocacao = async (a: string): Promise<Record<string, unknown>> =>
    (await db.sql(
      `select al.* from public.dogcity_citizen_allocation al join public.dogcity_citizen_enrollment e on e.id = al.citizen join public.dogcity_phone_account c on c.id = e.account where c.address = $1`,
      [a],
    ))[0] ?? {}
  return { db, d, posses, cargos, falhaCargo, admin, novo, pronto, conta, alocacao }
}

const saldoDc = async (db: BancoLocal, a: string): Promise<number> => Number(((await db.sql(`select balance from public.dc_points_wallets where wallet = $1`, [a]))[0] ?? { balance: 0 }).balance)

test('063: as pendências no modo manual são as mesmas no SQL e no TypeScript; o modo do lote continua com as 17', { skip: pular }, async () => {
  const db = await abrirBancoLocal(PGLITE!)
  const sql = async (cfg: unknown): Promise<string[]> => ((await db.sql(`select public.dogcity_citizen_rules_pending($1::jsonb) as p`, [JSON.stringify(cfg)]))[0]!.p as string[])
  for (const cfg of [
    {},
    { payout: { mode: 'manual' } },
    { payout: { mode: 'manual' }, land: { accept: ['mint', 'snapshot'] } },
    { payout: { mode: 'manual' }, land: { accept: ['mint'] }, holder: { required: true }, terms_version: 't', licence: { tiers: ['personal'] }, selection: { criterion: 'x' }, review: { contest_days: 3 } },
  ]) {
    assert.deepEqual(await sql(cfg), pendencias(lerRegras(cfg)), JSON.stringify(cfg))
  }
  assert.equal((await sql({})).length, 17)
  assert.deepEqual(await sql({ payout: { mode: 'manual' } }), ['holder.required', 'land.accept', 'licence.tiers', 'review.contest_days', 'selection.criterion', 'terms_version'])
  // a regra semeada não tem pendência e as duas missões de vídeo já têm o vídeo do jogo
  const [{ cfg }] = (await db.sql(`select public.dogcity_citizen_rules_of('founding_s01') as cfg`)) as [{ cfg: unknown }]
  assert.deepEqual(await sql(cfg), [])
  const videos = await db.sql(`select id, config -> 'videos' -> 0 ->> 'id' as v from public.dogcity_citizen_mission_def where campaign_id = $1 and kind = 'video' order by id`, [C])
  assert.deepEqual(videos, [{ id: 'kraken_hq', v: 'kraken_dog_home' }, { id: 'sphere', v: 'dog_army' }])
  // as quatro visitas novas: depois das dez, com zona e ponto de visita, obrigatorias como as outras
  const visitas = await db.sql(
    `select id, ord, kind, required, enabled, config -> 'targets' as alvos, (config -> 'zone' ->> 'r')::int as r from public.dogcity_citizen_mission_def where campaign_id = $1 and ord > 10 order by ord`,
    [C],
  )
  assert.deepEqual(
    visitas.map((v) => [v.id, v.ord, v.kind, v.required, v.enabled, v.alvos, v.r]),
    [
      ['satoshi_plaza', 11, 'interact', true, true, ['visit_point'], 120],
      ['ord_museum', 12, 'interact', true, true, ['visit_point'], 70],
      ['casino_palace', 13, 'interact', true, true, ['visit_point'], 90],
      ['goal_arena', 14, 'interact', true, true, ['visit_point'], 150],
    ],
  )
  assert.equal(((await db.sql(`select count(*)::int as n from public.dogcity_citizen_mission_def where campaign_id = $1`, [C])) as [{ n: number }])[0].n, 14)
  await db.fechar()
})

test('063: submissão limpa vira Citizen na hora: Founding Citizen, +500 DC uma vez (fora do teto do dia) e o cargo no Discord', { skip: pular }, async () => {
  const { db, d, cargos, pronto, conta } = await cena()
  const v0 = await visao(d, null)
  assert.deepEqual(v0!.rewards, { dog: 20000, dc: 500, discord: true })
  assert.equal(v0!.payout_mode, 'manual')
  assert.equal(v0!.open, true, 'sem datas, a campanha manual vale desde que abriu')

  const a = await pronto(1)
  // o recebimento é a carteira da sessão, sem segunda assinatura
  const v1 = await visao(d, a)
  assert.equal(v1!.me!.payout_address, a)
  assert.equal(v1!.me!.stage, 'ready')
  // vinculou o Discord ANTES de se formar: o cargo ainda não é devido
  const ligou = await db.rpc('dogcity_citizen_discord_link', { p_account: await conta(a), p_discord_id: DISCORD(1), p_name: 'ana' })
  assert.equal((ligou as Record<string, unknown>).due, false)

  const r = await solicitar(d, a)
  assert.ok(r.ok, JSON.stringify(r))
  assert.equal(r.approved, true)
  assert.equal(r.dc, 500)
  assert.deepEqual(cargos, [DISCORD(1)], 'o bot deu o cargo na aprovação')
  assert.equal(await saldoDc(db, a), 500)
  const [linha] = await db.sql(`select kind, source, ref, delta from public.dc_points_ledger where wallet = $1`, [a])
  assert.deepEqual(linha, { kind: 'earn', source: 'citizen', ref: 'once:citizen', delta: 500 })
  const [{ hoje }] = (await db.sql(`select public.dc_points_earned_on($1, public.dc_points_today()) as hoje`, [a])) as [{ hoje: number }]
  assert.equal(hoje, 0, 'o prêmio do Citizen não come o teto diário de 480')

  const v2 = await visao(d, a)
  assert.equal(v2!.me!.stage, 'awaiting_distribution')
  assert.equal(v2!.me!.dc, 500)
  assert.equal(v2!.me!.discord.role_state, 'granted')
  assert.ok(v2!.me!.credentials.includes('dog_citizen') && v2!.me!.credentials.includes('founding_citizen_s01'))

  // de novo: nada se repete (nem vaga, nem DC, nem cargo)
  const r2 = await solicitar(d, a)
  assert.ok(r2.ok)
  assert.equal(r2.dc, 0)
  assert.equal(await saldoDc(db, a), 500)
  await visao(d, a)
  assert.equal(cargos.length, 1)
  await db.fechar()
})

test('063: cadastro sinalizado fica em revisão; o admin aprova e o DC e o cargo saem nessa hora', { skip: pular }, async () => {
  const { db, d, admin, cargos, falhaCargo, pronto, conta, alocacao } = await cena()
  const a = await pronto(2)
  await db.sql(`update public.dogcity_citizen_enrollment set flags = '["manual_check"]'::jsonb where login_address = $1`, [a])
  const r = await solicitar(d, a)
  assert.ok(r.ok)
  assert.equal(r.approved, false)
  assert.equal((await alocacao(a)).state, 'reserved')
  assert.equal(await saldoDc(db, a), 0)
  assert.equal((await visao(d, a))!.me!.stage, 'in_review')

  await db.rpc('dogcity_citizen_discord_link', { p_account: await conta(a), p_discord_id: DISCORD(2), p_name: 'bia' })
  const id = String((await alocacao(a)).id)
  assert.equal((await admin({ action: 'review', allocation: id, to: 'reviewed', reason: 'olhei o rastro' })).ok, true)
  falhaCargo.v = 'bot_missing_permissions'
  assert.equal((await admin({ action: 'review', allocation: id, to: 'approved', reason: 'tudo certo' })).ok, true)
  assert.equal(await saldoDc(db, a), 500)
  assert.ok((await alocacao(a)).approved_at)
  assert.deepEqual(cargos, [DISCORD(2)])
  const p = await painel(d)
  const devidos = (p!.discord as { due: Array<Record<string, unknown>> }).due
  assert.equal(devidos.length, 1)
  assert.equal(devidos[0]!.role_error, 'bot_missing_permissions')
  // o bot foi consertado: o painel tenta de novo
  falhaCargo.v = null
  assert.deepEqual(await admin({ action: 'discord_retry' }), { ok: true, tried: 1, granted: 1, failed: 0 })
  assert.equal(((await painel(d))!.discord as { due: unknown[] }).due.length, 0)
  await db.fechar()
})

test('063: pagamento manual como os Drops: só aprovado, txid conferido, "received" com o txid; corrigir pede motivo', { skip: pular }, async () => {
  const { db, d, admin, pronto, alocacao } = await cena()
  const a = await pronto(3)
  const b = await pronto(4)
  await db.sql(`update public.dogcity_citizen_enrollment set flags = '["manual_check"]'::jsonb where login_address = $1`, [b])
  assert.equal((await solicitar(d, a)).ok, true)
  assert.equal((await solicitar(d, b)).ok, true)
  const ida = String((await alocacao(a)).id)
  const idb = String((await alocacao(b)).id)

  const p = await painel(d)
  const fila = p!.to_pay as Array<Record<string, unknown>>
  assert.equal(fila.length, 1, 'só o aprovado está "a pagar"')
  assert.equal(fila[0]!.handle, 'user3')
  assert.equal(fila[0]!.address, a)
  assert.equal(fila[0]!.x_handle, 'user3')
  assert.equal(Number(fila[0]!.amount_dog), 20_000)
  assert.ok(fila[0]!.land)
  assert.ok(fila[0]!.licence)

  assert.equal((await admin({ action: 'paid', allocation: ida, txid: 'abc' })).why, 'invalid_txid')
  assert.equal((await admin({ action: 'paid', allocation: idb, txid: TX('a') })).why, 'bad_state', 'reservado (em revisão) não se paga')
  const pago = await admin({ action: 'paid', allocation: ida, txid: TX('A') })
  assert.deepEqual(pago, { ok: true, state: 'confirmed', txid: TX('a') })
  const v = await visao(d, a)
  assert.equal(v!.me!.stage, 'received')
  assert.equal(v!.me!.allocation!.txid, TX('a'))
  assert.equal(v!.me!.allocation!.manual, true)
  const tot = v!.campaign as Record<string, unknown>
  assert.equal(Number(tot.paid), 1)
  assert.equal(Number(tot.paid_dog), 20000)

  assert.equal((await admin({ action: 'paid', allocation: ida, txid: TX('b') })).why, 'reason_required')
  assert.equal((await admin({ action: 'paid', allocation: ida, txid: TX('b'), reason: 'colei o txid de outro envio' })).fixed, true)
  const p2 = await painel(d)
  assert.equal((p2!.to_pay as unknown[]).length, 0)
  assert.equal(((p2!.paid_manual as Array<Record<string, unknown>>)[0]!).txid, TX('b'))
  await db.fechar()
})

test('063: um Discord por conta; trocar de Discord zera o cargo', { skip: pular }, async () => {
  const { db, novo, conta } = await cena()
  const c1 = await conta(await novo(5))
  const c2 = await conta(await novo(6))
  assert.equal(((await db.rpc('dogcity_citizen_discord_link', { p_account: c1, p_discord_id: DISCORD(5), p_name: 'eva' })) as Record<string, unknown>).ok, true)
  assert.equal(((await db.rpc('dogcity_citizen_discord_link', { p_account: c2, p_discord_id: DISCORD(5), p_name: 'eva' })) as Record<string, unknown>).why, 'discord_in_use')
  assert.equal(((await db.rpc('dogcity_citizen_discord_link', { p_account: c1, p_discord_id: 'abc', p_name: 'x' })) as Record<string, unknown>).why, 'invalid')
  await db.rpc('dogcity_citizen_discord_role', { p_account: c1, p_ok: true, p_error: null })
  // o mesmo Discord de novo: o cargo fica; outro Discord: começa do zero
  assert.equal(((await db.rpc('dogcity_citizen_discord_link', { p_account: c1, p_discord_id: DISCORD(5), p_name: 'eva2' })) as Record<string, unknown>).role_state, 'granted')
  const troca = (await db.rpc('dogcity_citizen_discord_link', { p_account: c1, p_discord_id: DISCORD(7), p_name: 'eva' })) as Record<string, unknown>
  assert.equal(troca.role_state, 'none')
  assert.equal(((await db.rpc('dogcity_citizen_discord_link', { p_account: c2, p_discord_id: DISCORD(5), p_name: 'eva' })) as Record<string, unknown>).ok, true, 'o Discord solto pode ir para outra conta')
  await db.fechar()
})

test('063: mais vagas promovem a lista de espera em ordem e aprovam sozinhas quem está limpo', { skip: pular }, async () => {
  const { db, d, admin, pronto, alocacao } = await cena()
  await db.sql(`update public.dogcity_citizen_campaign set max_slots = 1, pool_dog = 20000 where id = $1`, [C])
  const a = await pronto(8)
  const b = await pronto(9)
  const ra = await solicitar(d, a)
  assert.ok(ra.ok && ra.approved)
  const rb = await solicitar(d, b)
  assert.ok(rb.ok)
  assert.equal(rb.state, 'waitlisted')
  assert.equal((await visao(d, b))!.me!.stage, 'waitlist')
  assert.equal((await admin({ action: 'capacity', max_slots: 1, pool_dog: 5000 })).why, 'invalid', 'nunca diminui')
  assert.equal((await admin({ action: 'capacity', max_slots: 2, pool_dog: 30000 })).why, 'invalid', 'o orçamento tem de cobrir as vagas')
  assert.deepEqual(await admin({ action: 'capacity', max_slots: 2, pool_dog: 40000 }), { ok: true, promoted: 1, approved: 1 })
  assert.equal((await alocacao(b)).state, 'approved')
  assert.equal(await saldoDc(db, b), 500)
  await db.fechar()
})

test('063: o X antes de entrar: sem X recusa, X novo recusa, um X por conta para sempre, sem chaves fecha; a visão mostra', { skip: pular }, async () => {
  const { db, d } = await cena()
  const a = end(901)
  await db.sql(`insert into public.dogcity_profiles (address, handle) values ($1, $2)`, [a, 'semx'])
  const c1 = (await db.rpc('dogcity_phone_account_of', { p_address: a, p_create: true })) as string
  // a visão antes de conectar: exigido, 90 dias, não conectado
  const v0 = await visao(d, a)
  assert.deepEqual(v0?.x, { enabled: true, required: true, min_age_days: 90, linked: false, handle: null, age_days: null, ok: false })
  assert.equal(((await inscrever(d, a, { terms: 'citizen-2026-12' })) as { why?: string }).why, 'x_required')
  // conta do X com 10 dias: conecta, mas não entra
  const novo = (await db.rpc('dogcity_citizen_x_link', { p_account: c1, p_x_id: XID(901), p_handle: 'semx', p_created_at: new Date(Date.now() - 10 * 86_400_000).toISOString(), p_followers: 3 })) as Record<string, unknown>
  assert.equal(novo.ok, true)
  assert.equal(((await inscrever(d, a, { terms: 'citizen-2026-12' })) as { why?: string }).why, 'x_too_new')
  // trocar de X na mesma conta: recusado (o X antigo nunca fica livre para outra carteira)
  const troca = (await db.rpc('dogcity_citizen_x_link', { p_account: c1, p_x_id: XID(902), p_handle: 'outro', p_created_at: ANOS_ATRAS(3), p_followers: 3 })) as Record<string, unknown>
  assert.equal(troca.why, 'x_already_linked')
  assert.equal(troca.handle, 'semx')
  // o mesmo X em outra carteira: recusado
  const b = end(903)
  const c2 = (await db.rpc('dogcity_phone_account_of', { p_address: b, p_create: true })) as string
  assert.equal(((await db.rpc('dogcity_citizen_x_link', { p_account: c2, p_x_id: XID(901), p_handle: 'semx', p_created_at: ANOS_ATRAS(3), p_followers: 3 })) as Record<string, unknown>).why, 'x_in_use')
  assert.equal(((await db.rpc('dogcity_citizen_x_link', { p_account: c2, p_x_id: 'abc', p_handle: 'semx', p_created_at: ANOS_ATRAS(3), p_followers: 3 })) as Record<string, unknown>).why, 'invalid')
  // o mesmo X de novo na mesma conta (o X mandou a data certa): atualiza e entra
  const de_novo = (await db.rpc('dogcity_citizen_x_link', { p_account: c1, p_x_id: XID(901), p_handle: 'semx_2', p_created_at: ANOS_ATRAS(1), p_followers: 4 })) as Record<string, unknown>
  assert.equal(de_novo.ok, true)
  assert.equal(de_novo.handle, 'semx_2')
  const v1 = await visao(d, a)
  assert.equal(v1?.x.linked, true)
  assert.equal(v1?.x.handle, 'semx_2')
  assert.equal(v1?.x.ok, true)
  assert.equal((await inscrever(d, a, { terms: 'citizen-2026-12' })).ok, true)
  // sem as chaves do X no servidor: com a regra exigindo, ninguém entra (fechado, nunca aberto sem o filtro)
  const semChaves = { ...d, xLigado: false }
  const z = end(904)
  await db.sql(`insert into public.dogcity_profiles (address, handle) values ($1, $2)`, [z, 'semchave'])
  assert.equal(((await inscrever(semChaves, z, { terms: 'citizen-2026-12' })) as { why?: string }).why, 'x_unavailable')
  assert.equal((await visao(semChaves, z))?.x.enabled, false)
})
