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
    const lx = (await db.rpc('dogcity_citizen_x_bind', { p_account: c, p_x_id: XID(i), p_handle: `user${i}`, p_created_at: ANOS_ATRAS(2), p_followers: 10 })) as Record<string, unknown>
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
      // a 067 (17/12): a UNISAT HQ por ultimo, abrir o telao da UniHexa
      ['unisat', 15, 'interact', true, true, ['unihexa'], 80],
    ],
  )
  assert.equal(((await db.sql(`select count(*)::int as n from public.dogcity_citizen_mission_def where campaign_id = $1`, [C])) as [{ n: number }])[0].n, 15)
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
  const novo = (await db.rpc('dogcity_citizen_x_bind', { p_account: c1, p_x_id: XID(901), p_handle: 'semx', p_created_at: new Date(Date.now() - 10 * 86_400_000).toISOString(), p_followers: 3 })) as Record<string, unknown>
  assert.equal(novo.ok, true)
  assert.equal(((await inscrever(d, a, { terms: 'citizen-2026-12' })) as { why?: string }).why, 'x_too_new')
  // trocar de X na mesma conta: recusado (o X antigo nunca fica livre para outra carteira)
  const troca = (await db.rpc('dogcity_citizen_x_bind', { p_account: c1, p_x_id: XID(902), p_handle: 'outro', p_created_at: ANOS_ATRAS(3), p_followers: 3 })) as Record<string, unknown>
  assert.equal(troca.why, 'x_already_linked')
  assert.equal(troca.handle, 'semx')
  // o mesmo X em outra carteira: recusado
  const b = end(903)
  const c2 = (await db.rpc('dogcity_phone_account_of', { p_address: b, p_create: true })) as string
  assert.equal(((await db.rpc('dogcity_citizen_x_bind', { p_account: c2, p_x_id: XID(901), p_handle: 'semx', p_created_at: ANOS_ATRAS(3), p_followers: 3 })) as Record<string, unknown>).why, 'x_in_use')
  assert.equal(((await db.rpc('dogcity_citizen_x_bind', { p_account: c2, p_x_id: 'abc', p_handle: 'semx', p_created_at: ANOS_ATRAS(3), p_followers: 3 })) as Record<string, unknown>).why, 'invalid')
  // o mesmo X de novo na mesma conta (o X mandou a data certa): atualiza e entra
  const de_novo = (await db.rpc('dogcity_citizen_x_bind', { p_account: c1, p_x_id: XID(901), p_handle: 'semx_2', p_created_at: ANOS_ATRAS(1), p_followers: 4 })) as Record<string, unknown>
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

// ── 066 por cima da produção (revisão do Bitmax, 14/12) ─────────────────────────────────────────────────────────────
// O estado lido na produção em 14/12: founding_s01 em draft, opened_at nulo, regra v2 do admin (09/12) com os três limites do
// X da 064, 10.000 x 100, 0 inscrições, 0 vínculos do X e as 10 missões da 055.
const MIGRACAO_066 = '066_dogcity_citizen_onboard.sql'
const lerMigracao = async (nome: string): Promise<string> => {
  const { readFileSync } = await import('node:fs')
  return readFileSync(new URL(`../../supabase/migrations/${nome}`, import.meta.url), 'utf8')
}
async function producaoDe1412(): Promise<BancoLocal> {
  const db = await abrirBancoLocal(PGLITE!, { ate: MIGRACAO_066 })
  await db.sql(
    `insert into public.dogcity_citizen_campaign_rule (campaign_id, version, config, created_by, note)
     select campaign_id, 2, config || '{"x": {"required": true, "created_before": "2026-06-01T00:00:00Z", "min_followers": 20, "min_posts": 50}}'::jsonb,
            'admin:fundador', 'X do Citizen (09/12)'
       from public.dogcity_citizen_campaign_rule where campaign_id = $1 and version = 1`,
    [C],
  )
  await db.sql(`update public.dogcity_citizen_campaign set rules_version = 2 where id = $1`, [C])
  const [c] = await db.sql(`select state, opened_at, reward_dog, max_slots, pool_dog from public.dogcity_citizen_campaign where id = $1`, [C])
  assert.deepEqual(c, { state: 'draft', opened_at: null, reward_dog: 10000, max_slots: 100, pool_dog: 1000000 })
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_mission_def where campaign_id = $1`, [C]))[0]!.n, 10)
  return db
}

test('066 sobre a produção de 14/12: a v2 do admin vira a v3 (20.000 x 50, X de 90 dias, manual, 14 missões), um X só, e abre', { skip: pular }, async () => {
  const db = await producaoDe1412()
  await db.exec(await lerMigracao(MIGRACAO_066))
  const [c] = await db.sql(`select rules_version, reward_dog, max_slots, pool_dog, opened_at from public.dogcity_citizen_campaign where id = $1`, [C])
  assert.deepEqual(c, { rules_version: 3, reward_dog: 20000, max_slots: 50, pool_dog: 1000000, opened_at: null })
  const [r] = await db.sql(`select created_by, config from public.dogcity_citizen_campaign_rule where campaign_id = $1 and version = 3`, [C])
  assert.equal(r!.created_by, 'migration:066')
  const cfg = r!.config as Record<string, Record<string, unknown>> & { terms_version: string }
  assert.deepEqual(cfg.x, { required: true, min_age_days: 90 }, 'os três limites da 064 saem')
  assert.equal(cfg.payout.mode, 'manual')
  assert.equal(cfg.terms_version, 'citizen-2026-12')
  assert.deepEqual((await db.sql(`select public.dogcity_citizen_rules_pending(config) p from public.dogcity_citizen_campaign_rule where campaign_id = $1 and version = 3`, [C]))[0]!.p, [])
  const ids = (await db.sql(`select id from public.dogcity_citizen_mission_def where campaign_id = $1 and enabled order by ord`, [C])).map((m) => m.id)
  assert.equal(ids.length, 14)
  for (const m of ['satoshi_plaza', 'ord_museum', 'casino_palace', 'goal_arena']) assert.ok(ids.includes(m), m)
  // a v2 do admin continua no histórico (as regras só crescem)
  assert.equal((await db.sql(`select created_by from public.dogcity_citizen_campaign_rule where campaign_id = $1 and version = 2`, [C]))[0]!.created_by, 'admin:fundador')
  // um X só: as tabelas e as funções da 064 saíram; nenhuma função tem o nome de tabela da 064
  for (const t of ['dogcity_citizen_x_link', 'dogcity_citizen_x_oauth']) assert.equal((await db.sql(`select to_regclass('public.' || $1) t`, [t]))[0]!.t, null, t)
  const fns = (await db.sql(`select proname from pg_proc where proname like 'dogcity_citizen_x%' order by 1`)).map((f) => f.proname)
  assert.deepEqual(fns, ['dogcity_citizen_x_bind'])
  const src = (await db.sql(`select prosrc from pg_proc where proname = 'dogcity_citizen_submit_full'`))[0]!.prosrc as string
  assert.ok(!src.includes('x_link'), 'a submissão da 055 não procura mais o vínculo da 064')
  // rodar de novo não grava outra versão
  await db.exec(await lerMigracao(MIGRACAO_066))
  assert.equal((await db.sql(`select max(version)::int v from public.dogcity_citizen_campaign_rule where campaign_id = $1`, [C]))[0]!.v, 3)
  // o rollback da 064 se recusa depois da 066
  await assert.rejects(db.exec(await lerMigracao('064_dogcity_citizen_x_rollback.sql')), /066/)
  // e abre sem pendência; um cidadão com X de 2 anos entra, cumpre e vira Citizen na hora com os 20.000
  const posses = new Map<string, Posse | null>()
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
    discord: null,
    xLigado: true,
  }
  assert.deepEqual(await agirAdmin(d, ADMIN, { action: 'campaign_state', to: 'open', reason: 'teste' }), { ok: true, state: 'open' })
  const a = end(1)
  await db.sql(`insert into public.dogcity_profiles (address, handle) values ($1, 'prod1')`, [a])
  const conta = (await db.rpc('dogcity_phone_account_of', { p_address: a, p_create: true })) as string
  assert.equal(((await db.rpc('dogcity_citizen_x_bind', { p_account: conta, p_x_id: XID(1), p_handle: 'prod1', p_created_at: ANOS_ATRAS(2), p_followers: 0 })) as Record<string, unknown>).ok, true)
  assert.equal((await inscrever(d, a, { terms: 'citizen-2026-12' })).ok, true)
  const [{ id }] = (await db.sql(`select e.id from public.dogcity_citizen_enrollment e where e.account = $1`, [conta])) as [{ id: string }]
  await db.sql(
    `insert into public.dogcity_citizen_mission_progress (citizen, mission, def_version) select $1, m.id, m.version from public.dogcity_citizen_mission_def m where m.campaign_id = $2 and m.enabled`,
    [id, C],
  )
  posses.set(a, { lotsFrom: 'mint', lots: [{ lot: 'S01-Q01-B0001-L001', tier: 'personal' }] })
  const s = await solicitar(d, a)
  assert.equal(s.ok, true, JSON.stringify(s))
  const [al] = await db.sql(`select state, amount_dog from public.dogcity_citizen_allocation where citizen = $1`, [id])
  assert.deepEqual(al, { state: 'approved', amount_dog: 20000 })
  await db.fechar()
})

test('066 com alguém já inscrito: a regra em vigor fica como está e o X da 064 passa para a tabela nova', { skip: pular }, async () => {
  const db = await producaoDe1412()
  const a = end(2)
  const conta = (await db.rpc('dogcity_phone_account_of', { p_address: a, p_create: true })) as string
  const [{ id }] = (await db.sql(
    `insert into public.dogcity_citizen_enrollment (campaign_id, account, login_address, terms_version) values ($1, $2, $3, 't1') returning id`,
    [C, conta, a],
  )) as [{ id: string }]
  await db.sql(
    `insert into public.dogcity_citizen_x_link (citizen, campaign_id, x_user_id, x_username, x_created_at, followers, posts) values ($1, $2, $3, 'velho', $4, 30, 60)`,
    [id, C, XID(2), ANOS_ATRAS(4)],
  )
  await db.exec(await lerMigracao(MIGRACAO_066))
  assert.deepEqual((await db.sql(`select rules_version, reward_dog, max_slots from public.dogcity_citizen_campaign where id = $1`, [C]))[0], { rules_version: 2, reward_dog: 10000, max_slots: 100 })
  const [x] = await db.sql(`select account, x_id, x_handle, followers from public.dogcity_citizen_x`)
  assert.deepEqual(x, { account: conta, x_id: XID(2), x_handle: 'velho', followers: 30 })
  assert.equal((await db.sql(`select to_regclass('public.dogcity_citizen_x_link') t`))[0]!.t, null)
  const [log] = await db.sql(`select detail from public.dogcity_citizen_audit where action = 'x_064_retired'`)
  assert.deepEqual(log!.detail, { rows: 1, moved: 1 })
  await db.fechar()
})

test('067 sobre a produção: a UNISAT HQ entra por último (15ª, obrigatória, abrir a UniHexa), uma vez só; aberta, nada muda', { skip: pular }, async () => {
  const db = await producaoDe1412()
  await db.exec(await lerMigracao(MIGRACAO_066))
  await db.exec(await lerMigracao('067_dogcity_citizen_unisat.sql'))
  await db.exec(await lerMigracao('067_dogcity_citizen_unisat.sql'))
  const ms = await db.sql(`select id, ord, kind, required, enabled, config from public.dogcity_citizen_mission_def where campaign_id = $1 order by ord`, [C])
  assert.equal(ms.length, 15)
  const u = ms[ms.length - 1]!
  assert.deepEqual([u.id, u.ord, u.kind, u.required, u.enabled], ['unisat', 15, 'interact', true, true])
  assert.deepEqual(u.config, { zone: { x: -323.28, z: -444.96, r: 80 }, targets: ['unihexa'] })
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_audit where action = 'mission_add' and subject = 'unisat'`))[0]!.n, 1)
  // o rollback tira; com a campanha aberta a 067 não mexe nas missões congeladas
  await db.exec(await lerMigracao('067_dogcity_citizen_unisat_rollback.sql'))
  await db.sql(`update public.dogcity_citizen_campaign set opened_at = now(), state = 'open' where id = $1`, [C])
  await db.exec(await lerMigracao('067_dogcity_citizen_unisat.sql'))
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_mission_def where campaign_id = $1`, [C]))[0]!.n, 14)
  await assert.rejects(db.exec(await lerMigracao('067_dogcity_citizen_unisat_rollback.sql')), /already opened/)
  await db.fechar()
})

test('068 sobre a produção: a zona da sphere vai para a cúpula (0, -525), mesmo com a campanha aberta, uma vez só', { skip: pular }, async () => {
  const db = await producaoDe1412()
  await db.exec(await lerMigracao(MIGRACAO_066))
  await db.exec(await lerMigracao('067_dogcity_citizen_unisat.sql'))
  await db.sql(`update public.dogcity_citizen_campaign set opened_at = now(), state = 'open' where id = $1`, [C])
  const zona = async () => (await db.sql(`select version, config from public.dogcity_citizen_mission_def where campaign_id = $1 and id = 'sphere'`, [C]))[0] as { version: number; config: { zone: unknown; videos: unknown[] } }
  const antes = await zona()
  assert.deepEqual(antes.config.zone, { x: 0, z: -620, r: 90 })
  await db.exec(await lerMigracao('068_dogcity_citizen_sphere_zona.sql'))
  await db.exec(await lerMigracao('068_dogcity_citizen_sphere_zona.sql'))
  const depois = await zona()
  assert.deepEqual(depois.config.zone, { x: 0, z: -525, r: 90 })
  assert.equal(depois.version, antes.version + 1)
  assert.deepEqual(depois.config.videos, antes.config.videos)
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_audit where action = 'mission_zone_fix' and subject = 'sphere'`))[0]!.n, 1)
  // as poltronas da frente (z -470), do meio (-525) e dos lados (+-70, -525) ficam dentro; o portal na praca (-427) fora
  const dentro = (x: number, z: number) => Math.hypot(x - 0, z + 525) <= 90
  assert.deepEqual([dentro(0, -470), dentro(0, -525), dentro(70, -525), dentro(-70, -525), dentro(0, -427)], [true, true, true, true, false])
  await db.exec(await lerMigracao('068_dogcity_citizen_sphere_zona_rollback.sql'))
  assert.deepEqual((await zona()).config.zone, { x: 0, z: -620, r: 90 })
  await db.fechar()
})
