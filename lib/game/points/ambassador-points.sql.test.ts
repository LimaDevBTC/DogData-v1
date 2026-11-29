// Rodar: PGLITE=/tmp/pgl/node_modules/@electric-sql/pglite/dist/index.js npx tsx --test lib/game/points/ambassador-points.sql.test.ts
// O contador Ambassador points (migração 053) contra o SQL DE VERDADE das migrações 039 + 042 + 043 + 050 + 051 + 052 + 053 (PGlite).
// Sem `PGLITE` os testes são PULADOS: não valem como aprovados.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PGLITE = process.env.PGLITE
const pular = PGLITE ? false : 'sem PGLITE: o SQL da 053 NAO foi exercitado'
const MIG = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'supabase', 'migrations')
const ler = (f: string): string => readFileSync(join(MIG, f), 'utf8')

const ANA = 'bc1p' + 'a'.repeat(58)
const BIA = 'bc1p' + 'b'.repeat(58)
const CAL = 'bc1p' + 'c'.repeat(58)
const SEM = 'bc1p' + 'd'.repeat(58) // sem handle

type Linha = Record<string, unknown>
interface Db { query(s: string, p?: unknown[]): Promise<{ rows: Linha[] }>; exec(s: string): Promise<unknown>; close(): Promise<void> }
type Ctor = new (o?: { loadDataDir?: Blob | File }) => Db
let PG: Ctor | undefined
const ctor = async (): Promise<Ctor> => (PG ??= ((await import(pathToFileURL(PGLITE!).href)) as { PGlite: Ctor }).PGlite)
const CRIACAO = `
  create role anon; create role authenticated; create role service_role;
  create table public.dogcity_profiles (address text primary key, handle text unique not null check (handle ~ '^[a-z0-9_]{3,15}$'), avatar_inscription_id text);
  create table public.dogcity_game_saves (wallet text primary key, save jsonb, updated_at timestamptz);
  create table public.referral_links (referred_address text primary key, referrer_address text not null, referrer_handle text not null);
`
let molde: Blob | File | undefined
async function banco(): Promise<Db> {
  const PGlite = await ctor()
  if (!molde) {
    const db = new PGlite()
    await db.exec(CRIACAO)
    for (const f of ['039_dogcity_cars.sql', '042_dc_points.sql', '043_lot_referrals.sql', '050_dc_points_ranking.sql', '051_dc_points_ambassador_bonus.sql', '052_ambassador_item_grant.sql', '053_ambassador_points.sql']) await db.exec(ler(f))
    await db.query(`insert into public.dogcity_profiles (address, handle) values ($1,'ana'),($2,'bia'),($3,'cal')`, [ANA, BIA, CAL])
    molde = await (db as unknown as { dumpDataDir(): Promise<Blob | File> }).dumpDataDir()
    await db.close()
  }
  return new PGlite({ loadDataDir: molde })
}
const j = async (db: Db, sql: string, p: unknown[] = []): Promise<Linha> => (await db.query(sql, p)).rows[0]!.r as Linha
const bonus = (db: Db, w: string, v: number, slug = 'traffic-2026-11') => j(db, `select public.dc_points_ambassador_bonus($1,$2,$3,'One-time bonus') as r`, [w, v, slug])
const pts = async (db: Db, w: string) => Number((await db.query(`select public.ambassador_points($1) as p`, [w])).rows[0]!.p)
const sync = (db: Db, w: string | null = null) => j(db, `select public.ambassador_items_sync($1) as r`, [w])
const itens = async (db: Db, w: string) => (await db.query(`select item from public.lot_referral_items where wallet = $1 order by item`, [w])).rows.map((r) => r.item)
// lançamento direto no livro (a trava do livro liga só dentro da transação)
async function lanca(db: Db, w: string, kind: string, source: string, ref: string, delta: number, day: string, note: string | null = null) {
  await db.query(`select public.dc_points_open($1)`, [w])
  await db.exec(`select set_config('dogcity.dc_points','on',false)`)
  await db.query(`insert into public.dc_points_ledger (wallet, kind, source, ref, requested, delta, game_day, note) values ($1,$2,$3,$4,$5,$5,$6::date,$7)`, [w, kind, source, ref, delta, day, note])
  await db.exec(`select set_config('dogcity.dc_points','off',false)`)
}
const credita = (db: Db, i: number, w: string, side = 'owner', amount = 500) =>
  j(db, `select public.lot_referral_credit($1::uuid,$2,$3,$4,'S01-Q01-B001-L001','S01-Q01-B001-L001','jdog',$3,$5,false,100,now()) as r`,
    [`00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`, side, w, amount, CAL])

test('o contador: bônus e lado dono contam; lado indicado, mercado e herdado não', { skip: pular }, async () => {
  const db = await banco()
  await bonus(db, ANA, 1900)
  for (let i = 1; i <= 2; i++) assert.equal((await credita(db, i, ANA)).status, 'ok')
  assert.equal((await credita(db, 3, ANA, 'guest', 250)).status, 'ok')  // 250 de boas-vindas: NÃO conta
  await lanca(db, ANA, 'earn', 'venda', 'earn:venda-0000001', 300, '2026-11-20')
  assert.equal(await pts(db, ANA), 1900 + 1000)
  assert.equal(await pts(db, BIA), 0)
  await db.close()
})

test('check-in conta inteiro (60 no 7o dia); primeiros passos e missões capam em 40 por dia de jogo', { skip: pular }, async () => {
  const db = await banco()
  await lanca(db, ANA, 'earn', 'checkin', 'checkin:2026-11-22', 60, '2026-11-22')
  await lanca(db, ANA, 'earn', 'tutorial', 'once:tutorial', 25, '2026-11-22')
  await lanca(db, ANA, 'earn', 'missao', 'earn:missao-aaaaaaa1', 100, '2026-11-22')
  await lanca(db, ANA, 'earn', 'missao', 'earn:missao-aaaaaaa2', 100, '2026-11-23')
  assert.equal(await pts(db, ANA), 60 + 40 + 40)  // dia 22: 125 de jogo capam em 40; dia 23: 100 capam em 40
  await db.close()
})

test('marcos: 2.099 não destrava, 2.100 destrava o quad; 4.999/5.000 jet; 12.499/12.500 m4; só inclusão e idempotente', { skip: pular }, async () => {
  const db = await banco()
  await bonus(db, ANA, 2099)
  assert.deepEqual(await sync(db), { unlocked: 0 })
  await lanca(db, ANA, 'earn', 'checkin', 'checkin:2026-11-22', 1, '2026-11-22')
  assert.deepEqual(await sync(db), { unlocked: 1 })
  assert.deepEqual(await itens(db, ANA), ['quad'])
  const l = (await db.query(`select lots_at_unlock, order_id, granted_by, note from public.lot_referral_items where wallet = $1`, [ANA])).rows[0]
  assert.deepEqual([l!.lots_at_unlock, l!.order_id, l!.granted_by, l!.note], [1, null, 'points', 'Unlocked at 2100 Ambassador points'])
  assert.deepEqual(await sync(db), { unlocked: 0 })  // idempotente
  await bonus(db, ANA, 2899, 'second-slug')          // 2.100 + 2.899 = 4.999
  await sync(db)
  assert.deepEqual(await itens(db, ANA), ['quad'])
  await lanca(db, ANA, 'earn', 'checkin', 'checkin:2026-11-23', 1, '2026-11-23')
  await sync(db, ANA)
  assert.deepEqual(await itens(db, ANA), ['jet', 'quad'])
  await bonus(db, ANA, 5000, 'third-slug')
  await bonus(db, ANA, 2499, 'fourth-slug')           // 5.000 + 5.000 + 2.499 = 12.499
  await sync(db)
  assert.deepEqual(await itens(db, ANA), ['jet', 'quad'])
  await lanca(db, ANA, 'earn', 'checkin', 'checkin:2026-11-24', 1, '2026-11-24')
  await sync(db)
  assert.deepEqual(await itens(db, ANA), ['jet', 'm4', 'quad'])
  await db.close()
})

test('item dado à mão fica intacto (already); sem handle não destrava; lot_referral_credit destrava pelos pontos, não por 3 lotes', { skip: pular }, async () => {
  const db = await banco()
  await j(db, `select public.ambassador_item_grant($1,'quad',4,'manual note') as r`, [BIA])
  await bonus(db, BIA, 3000)
  await sync(db)
  assert.deepEqual((await db.query(`select granted_by from public.lot_referral_items where wallet = $1`, [BIA])).rows, [{ granted_by: 'operator' }])
  // 3 lotes de verdade (1.500) NÃO dão o quad
  for (let i = 1; i <= 3; i++) await credita(db, i, ANA)
  assert.deepEqual(await itens(db, ANA), [])
  // 5 lotes (2.500) dão o quad, pelo crédito
  for (let i = 4; i <= 5; i++) await credita(db, i, ANA)
  assert.deepEqual(await itens(db, ANA), ['quad'])
  // carteira sem handle nem entra no contador (o livro recusa), então nada a destravar
  assert.equal(await pts(db, SEM), 0)
  assert.deepEqual(await sync(db, SEM), { unlocked: 0 })
  await db.close()
})

test('ranking: o quadro Ambassador é o contador; total e login seguem iguais; semana respeita os 7 dias', { skip: pular }, async () => {
  const db = await banco()
  await bonus(db, ANA, 1500)
  await credita(db, 1, BIA)
  await credita(db, 2, BIA, 'guest', 250)
  await lanca(db, BIA, 'earn', 'checkin', 'checkin:2026-11-22', 10, '2026-11-22')
  await lanca(db, BIA, 'earn', 'venda', 'earn:venda-0000001', 300, '2026-11-22')
  const rk = async (b: string, p = 'all') => ((await j(db, `select public.dc_points_ranking($1,$2,100,null) as r`, [b, p])) as { rows: Array<{ handle: string; points: number }> }).rows.map((x) => [x.handle, x.points])
  assert.deepEqual(await rk('ambassador'), [['ana', 1500], ['bia', 510]])
  for (const [h, p] of await rk('ambassador')) assert.equal(await pts(db, h === 'ana' ? ANA : BIA), p)
  assert.deepEqual(await rk('login'), [['bia', 10]])
  assert.deepEqual((await rk('total')).find((x) => x[0] === 'bia'), ['bia', 500 + 250 + 10 + 300])
  await db.close()
})

test('permissões: só o service_role executa; a 053 aplicada duas vezes não muda nada', { skip: pular }, async () => {
  const db = await banco()
  for (const f of ['public.ambassador_points_rows(text)', 'public.ambassador_points(text)', 'public.ambassador_items_sync(text)', 'public.dc_points_board(text,text)']) {
    const r = (await db.query(`select has_function_privilege('anon', $1, 'execute') as anon, has_function_privilege('authenticated', $1, 'execute') as auth, has_function_privilege('service_role', $1, 'execute') as srv`, [f])).rows[0]
    assert.deepEqual(r, { anon: false, auth: false, srv: true }, f)
  }
  await bonus(db, ANA, 2100)
  await sync(db)
  await db.exec(ler('053_ambassador_points.sql'))
  assert.deepEqual(await sync(db), { unlocked: 0 })
  assert.equal(await pts(db, ANA), 2100)
  await db.close()
})

test('a 053 não tem comando destrutivo executável (só create or replace, insert e alter add column)', () => {
  const exec = ler('053_ambassador_points.sql').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
  assert.ok(!/\b(delete|drop|truncate|update)\b/i.test(exec))
  assert.ok(/on conflict \(wallet, item\) do nothing/.test(exec))
})
