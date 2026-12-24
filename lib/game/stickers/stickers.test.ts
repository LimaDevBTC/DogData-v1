// Rodar: PGLITE=/caminho/node_modules/@electric-sql/pglite/dist/index.js node --import tsx --test lib/game/stickers/stickers.test.ts
// A migração 069 contra o SQL DE VERDADE (PGlite). Sem `PGLITE` os testes de banco são PULADOS: não valem como aprovados.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EDITION, editionOpen, readClaim, readKind, readSticker } from './regras'

const PGLITE = process.env.PGLITE
const pular = PGLITE ? false : 'sem PGLITE: o SQL da 069 NAO foi exercitado'
const MIG = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'supabase', 'migrations', '069_dogcity_stickers.sql')
type Linha = Record<string, unknown>
interface Db { query(s: string, p?: unknown[]): Promise<{ rows: Linha[] }>; exec(s: string): Promise<unknown>; close(): Promise<void> }
const carteira = (n: number) => 'bc1p' + String(n).padStart(58, '0')
async function banco(): Promise<Db> {
  const { PGlite } = (await import(pathToFileURL(PGLITE!).href)) as { PGlite: new () => Db }
  const db = new PGlite()
  await db.exec('create role anon; create role authenticated; create role service_role;')
  await db.exec(readFileSync(MIG, 'utf8'))
  return db
}
const claim = async (db: Db, w: number, kind: string, day = '2026-12-24') =>
  (await db.query('select status, design, number, day::text as day from public.dogcity_sticker_claim($1, $2, $3::date, $4)', [EDITION.id, carteira(w), day, kind])).rows

test('a edição abre em 25/11/2026 e fecha em 06/01/2027; linha e pedido estranhos não passam', () => {
  assert.ok(editionOpen('2026-11-25') && editionOpen('2027-01-06'))
  assert.ok(!editionOpen('2026-11-24') && !editionOpen('2027-01-07') && !editionOpen('2027-12-24') && !editionOpen('lixo'))
  const day = '2026-12-24'
  assert.ok(readSticker({ design: 0, number: 50, day }) && readSticker({ design: 2, number: 25, day }))
  for (const [design, number] of [[0, 51], [1, 26], [2, 0], [3, 1]]) assert.equal(readSticker({ design, number, day }), null)
  assert.deepEqual(readClaim([{ status: 'gift_first', design: null, number: null }]), { status: 'gift_first', sticker: null })
  assert.equal(readClaim([]), null)
  assert.deepEqual([{ kind: 'gift' }, { kind: 'mission' }, { kind: 'x' }, null, 3].map(readKind), ['gift', 'mission', null, null, null])
})

test('069: o presente dá o comum, a missão dá um raro, uma vez cada; sem o comum não há raro', { skip: pular }, async () => {
  const db = await banco()
  assert.equal((await claim(db, 1, 'mission'))[0].status, 'gift_first')
  const comum = readClaim(await claim(db, 1, 'gift'))!
  assert.deepEqual(comum, { status: 'new', sticker: { design: 0, number: 1, day: '2026-12-24' } })
  const raro = readClaim(await claim(db, 1, 'mission'))!
  assert.ok(raro.status === 'new' && raro.sticker!.design > 0 && raro.sticker!.number === 1)
  // outro dia, os mesmos dois, com a data em que foram ganhos
  assert.deepEqual(readClaim(await claim(db, 1, 'gift', '2026-12-30')), { ...comum, status: 'already' })
  assert.deepEqual(readClaim(await claim(db, 1, 'mission', '2026-12-30')), { ...raro, status: 'already' })
  await assert.rejects(claim(db, 1, 'outro'))
  await db.close()
})

test('069: 60 pessoas pedindo juntas: 50 comuns, 25 + 25 raros, 100 ao todo, e todo dono do comum leva o raro', { skip: pular }, async () => {
  const db = await banco()
  const quem = [...Array(60).keys()]
  const g = await Promise.all(quem.map((w) => claim(db, w, 'gift')))
  assert.equal(g.filter((r) => r[0].status === 'new').length, 50)
  assert.equal(g.filter((r) => r[0].status === 'sold_out').length, 10)
  const m = await Promise.all(quem.map((w) => claim(db, w, 'mission')))
  assert.equal(m.filter((r) => r[0].status === 'new').length, 50)
  assert.equal(m.filter((r) => r[0].status === 'gift_first').length, 10)
  const r = (await db.query('select design, count(*)::int as n, count(distinct number)::int as u, min(number) as de, max(number) as ate from public.dogcity_stickers group by design order by design')).rows
  assert.deepEqual(r.map((x) => [x.design, x.n, x.u, x.de, x.ate]), [[0, 50, 50, 1, 50], [1, 25, 25, 1, 25], [2, 25, 25, 1, 25]])
  await db.close()
})

test('069: o banco recusa número fora da tiragem, repetido, o segundo raro e o cliente; RLS ligada', { skip: pular }, async () => {
  const db = await banco()
  const por = (d: number, n: number, w: number) => db.query('insert into public.dogcity_stickers (edition, design, number, wallet, day) values ($1,$2,$3,$4,$5)', [EDITION.id, d, n, carteira(w), '2026-12-24'])
  await por(0, 7, 1)
  await por(1, 7, 1)
  await assert.rejects(por(0, 7, 2))
  await assert.rejects(por(0, 51, 2))
  await assert.rejects(por(1, 26, 2))
  await assert.rejects(por(2, 1, 1))
  assert.equal((await db.query(`select relrowsecurity as r from pg_class where relname = 'dogcity_stickers'`)).rows[0].r, true)
  await db.exec('set role anon')
  await assert.rejects(db.query('select * from public.dogcity_stickers'))
  await assert.rejects(claim(db, 3, 'gift'))
  await db.close()
})
