// Rodar: PGLITE=/caminho/node_modules/@electric-sql/pglite/dist/index.js node --import tsx --test lib/game/drop/drop.sql.test.ts
// A migração 059 contra o SQL DE VERDADE (PGlite). Sem `PGLITE` os testes são PULADOS: não valem como aprovados.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PGLITE = process.env.PGLITE
const pular = PGLITE ? false : 'sem PGLITE: o SQL da 059 NAO foi exercitado'
const MIG = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'supabase', 'migrations')

const A = 'bc1p' + 'a'.repeat(58)
const B = 'bc1p' + 'b'.repeat(58)
type Linha = Record<string, unknown>
interface Db { query(s: string, p?: unknown[]): Promise<{ rows: Linha[] }>; exec(s: string): Promise<unknown>; close(): Promise<void> }

async function banco(): Promise<Db> {
  const { PGlite } = (await import(pathToFileURL(PGLITE!).href)) as { PGlite: new () => Db }
  const db = new PGlite()
  await db.exec('create role anon; create role authenticated; create role service_role;')
  await db.exec(readFileSync(join(MIG, '059_dogcity_drop.sql'), 'utf8'))
  return db
}
const apply = async (db: Db, slot: string, wallet: string, at: string) =>
  (await db.query(`select public.dogcity_drop_claim_apply($1, $2, $3, 'S01-Q01-B0001-L001', 10000, 1.5, 2.5, $4::timestamptz) as r`, [slot, slot.endsWith('noon') ? 'noon' : 'midnight', wallet, at])).rows[0].r

test('059: ok, already_claimed, daily_limit e o dia seguinte (limite do banco, dia UTC)', { skip: pular }, async () => {
  const db = await banco()
  assert.equal(await apply(db, '2026-12-04-midnight', A, '2026-12-04T05:12:00Z'), 'ok')
  assert.equal(await apply(db, '2026-12-04-midnight', B, '2026-12-04T05:13:00Z'), 'already_claimed')
  assert.equal(await apply(db, '2026-12-04-noon', A, '2026-12-04T17:12:00Z'), 'daily_limit')
  assert.equal(await apply(db, '2026-12-04-noon', B, '2026-12-04T17:12:00Z'), 'ok')
  assert.equal(await apply(db, '2026-12-05-midnight', A, '2026-12-05T05:12:00Z'), 'ok')
  // o dia é o UTC: 23:59 UTC e 00:01 UTC do dia seguinte são dias diferentes
  assert.equal(await apply(db, '2026-12-06-noon', A, '2026-12-06T23:59:00Z'), 'ok')
  assert.equal(await apply(db, '2026-12-07-midnight', A, '2026-12-07T00:01:00Z'), 'ok')
  const n = (await db.query('select count(*)::int as n from public.dogcity_drop_claim')).rows[0].n
  assert.equal(n, 5)
  await db.close()
})

test('059: o índice único recusa o segundo prêmio do dia até por inserção direta; o slot é chave', { skip: pular }, async () => {
  const db = await banco()
  await db.query(`insert into public.dogcity_drop_claim (slot, kind, wallet, x, z, claimed_at) values ('2026-12-04-noon','noon',$1,0,0,'2026-12-04T17:00:00Z')`, [A])
  await assert.rejects(db.query(`insert into public.dogcity_drop_claim (slot, kind, wallet, x, z, claimed_at) values ('2026-12-04-midnight','midnight',$1,0,0,'2026-12-04T05:00:00Z')`, [A]))
  await assert.rejects(db.query(`insert into public.dogcity_drop_claim (slot, kind, wallet, x, z) values ('2026-12-04-noon','noon',$1,0,0)`, [B]))
  await assert.rejects(db.query(`insert into public.dogcity_drop_claim (slot, kind, wallet, x, z) values ('lixo','noon',$1,0,0)`, [B]))
  await db.close()
})

test('059: duas chamadas concorrentes da mesma carteira em slots do mesmo dia dão um só prêmio', { skip: pular }, async () => {
  const db = await banco()
  const rs = await Promise.all([apply(db, '2026-12-04-midnight', A, '2026-12-04T05:12:00Z'), apply(db, '2026-12-04-noon', A, '2026-12-04T17:12:00Z')])
  assert.deepEqual([...rs].sort(), ['daily_limit', 'ok'])
  await db.close()
})

test('059: o ping poda para os 120 mais novos por carteira e slot, e não toca em outros pares', { skip: pular }, async () => {
  const db = await banco()
  for (let i = 0; i < 130; i++) {
    await db.query(`select public.dogcity_drop_ping_add($1, '2026-12-04-midnight', $2::real, 0, ('2026-12-04T05:00:00Z'::timestamptz + make_interval(secs => $2::int)), false)`, [A, i])
  }
  await db.query(`select public.dogcity_drop_ping_add($1, '2026-12-04-midnight', 1, 1, now(), true)`, [B])
  const r = (await db.query(`select count(*)::int as n, min(x) as menor from public.dogcity_drop_ping where wallet = $1`, [A])).rows[0]
  assert.equal(r.n, 120)
  assert.equal(r.menor, 10)
  assert.equal((await db.query(`select count(*)::int as n from public.dogcity_drop_ping where wallet = $1 and suspect`, [B])).rows[0].n, 1)
  await db.close()
})

test('059: RLS ligada nas duas tabelas', { skip: pular }, async () => {
  const db = await banco()
  const r = await db.query(`select relname, relrowsecurity from pg_class where relname in ('dogcity_drop_claim','dogcity_drop_ping') order by relname`)
  assert.deepEqual(r.rows.map((x) => x.relrowsecurity), [true, true])
  await db.close()
})
