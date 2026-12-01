// Rodar: npx tsx --test lib/game/jetpack/store-supabase.test.ts
//   (com um PGlite a' parte, o SQL da 057 roda de verdade: PGLITE=<.../@electric-sql/pglite/dist/index.js> npx tsx --test ...
//    Sem `PGLITE` o teste de SQL e' PULADO: nao vale como aprovado.)
//
// A cola com o banco, SEM rede: as consultas que a store faz (a tabela, os filtros da troca, a versao + 1) e como ela le as
// respostas (linha ausente, chave repetida = perdeu a corrida, 0 linhas = perdeu a corrida, erro = excecao, versao estranha = excecao).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { SupabaseClient } from '@supabase/supabase-js'
import { estadoInicial } from './rules'
import { criarStoreSupabase, lerVersao } from './store-supabase'

const J = 'bc1p' + 'a'.repeat(58)
const E = estadoInicial(Date.UTC(2026, 10, 30, 12))

type Passo = [string, ...unknown[]]
/** um PostgREST de mentira: grava a cadeia de chamadas e responde o que o teste mandar */
function banco(resposta: { data?: unknown; error?: { message: string; code?: string } | null }) {
  const passos: Passo[] = []
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'insert', 'update', 'eq', 'maybeSingle']) {
    q[m] = (...args: unknown[]) => {
      passos.push([m, ...args])
      return q
    }
  }
  q.then = (ok: (v: unknown) => void) => ok({ data: resposta.data ?? null, error: resposta.error ?? null })
  const db = {
    from: (t: string) => {
      passos.push(['from', t])
      return q
    },
  } as unknown as SupabaseClient
  return { store: criarStoreSupabase(db), passos }
}

test('load: a linha do jogador (state cru + versao); sem linha = null; erro e versao estranha = excecao', async () => {
  const a = banco({ data: { state: E, version: 3 } })
  assert.deepEqual(await a.store.load(J), { state: E, version: 3 })
  assert.deepEqual(a.passos, [['from', 'dogcity_jetpack'], ['select', 'state, version'], ['eq', 'player_id', J], ['maybeSingle']])
  assert.equal(await banco({ data: null }).store.load(J), null)
  await assert.rejects(() => banco({ error: { message: 'relation "dogcity_jetpack" does not exist' } }).store.load(J), /jetpack load: relation/)
  assert.equal(lerVersao('12'), 12)
  for (const v of [0, -1, 1.5, '1.5', '', null, undefined, NaN, 2 ** 60, '99999999999999999999']) assert.throws(() => lerVersao(v), /versao/, String(v))
  await assert.rejects(() => banco({ data: { state: E, version: null } }).store.load(J), /versao/)
})

test('save sem versao (a linha nao existia): insere na versao 1; chave repetida = false (outro inseriu primeiro)', async () => {
  const a = banco({})
  assert.equal(await a.store.save(J, E, null), true)
  assert.deepEqual(a.passos, [['from', 'dogcity_jetpack'], ['insert', { player_id: J, version: 1, state: E }]])
  assert.equal(await banco({ error: { message: 'duplicate key', code: '23505' } }).store.save(J, E, null), false)
  await assert.rejects(() => banco({ error: { message: 'boom', code: 'XX000' } }).store.save(J, E, null), /jetpack save.insert: boom/)
})

test('save com versao: UPDATE so na versao lida, para a versao + 1; 0 linhas = false (outro gravou antes)', async () => {
  const a = banco({ data: [{ version: 8 }] })
  assert.equal(await a.store.save(J, E, 7), true)
  assert.deepEqual(a.passos, [['from', 'dogcity_jetpack'], ['update', { state: E, version: 8 }], ['eq', 'player_id', J], ['eq', 'version', 7], ['select', 'version']])
  assert.equal(await banco({ data: [] }).store.save(J, E, 7), false)
  assert.equal(await banco({ data: null }).store.save(J, E, 7), false)
  await assert.rejects(() => banco({ error: { message: 'boom' } }).store.save(J, E, 7), /jetpack save.update: boom/)
})

// ── o SQL da 057 num Postgres de verdade (PGlite), com as MESMAS instrucoes que a store manda pelo PostgREST ─────────────
const PGLITE = process.env.PGLITE
const MIG = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'supabase', 'migrations', '057_dogcity_jetpack.sql')

type Linha = Record<string, unknown>
interface Db { query(s: string, p?: unknown[]): Promise<{ rows: Linha[]; affectedRows?: number }>; exec(s: string): Promise<unknown>; close(): Promise<void> }

test('SQL da 057: a troca por versao, o gatilho e a RLS sem politica', { skip: PGLITE ? false : 'sem PGLITE: o SQL da 057 NAO foi exercitado' }, async () => {
  const { PGlite } = (await import(pathToFileURL(PGLITE!).href)) as { PGlite: new () => Db }
  const sql = readFileSync(MIG, 'utf8')
  // o PGlite 0.2 se perde depois de uma excecao no mesmo banco (ver lib/game/points/bonus.sql.test.ts): cada recusa num banco proprio
  const novo = async (): Promise<Db> => {
    const db = new PGlite()
    await db.exec('create role anon; create role authenticated; create role service_role;')
    await db.exec(sql)
    // aplicar de novo nao quebra (create if not exists / or replace)
    await db.exec(sql)
    return db
  }
  const INSERIR = 'insert into public.dogcity_jetpack (player_id, version, state) values ($1, 1, $2::jsonb)'
  const TROCAR = 'update public.dogcity_jetpack set state = $3::jsonb, version = $2 + 1 where player_id = $1 and version = $2 returning version'
  const recusa = async (preparo: (db: Db) => Promise<unknown>, instrucao: string, params: unknown[], padrao: RegExp) => {
    const db = await novo()
    await preparo(db)
    await assert.rejects(() => db.query(instrucao, params), padrao)
    await db.close()
  }
  const comLinha = (db: Db) => db.query(INSERIR, [J, JSON.stringify(E)])

  const db = await novo()
  await comLinha(db)
  // a troca na versao lida entra e anda uma versao; a segunda, com a mesma versao lida, nao acha a linha
  const usado = JSON.stringify({ ...E, usoMs: 4000 })
  assert.deepEqual((await db.query(TROCAR, [J, 1, usado])).rows.map((r) => Number(r.version)), [2])
  assert.deepEqual((await db.query(TROCAR, [J, 1, JSON.stringify({ ...E, usoMs: 9000 })])).rows, [])
  const linha = (await db.query('select version, state, updated_at >= now() - interval \'1 minute\' as fresco from public.dogcity_jetpack where player_id = $1', [J])).rows[0]!
  assert.deepEqual([Number(linha.version), (linha.state as Linha).usoMs, linha.fresco], [2, 4000, true])
  // RLS ligada, nenhuma politica, e os papeis do cliente sem nenhum privilegio
  const rls = (await db.query("select relrowsecurity from pg_class where oid = 'public.dogcity_jetpack'::regclass")).rows[0]!
  assert.equal(rls.relrowsecurity, true)
  assert.equal((await db.query("select count(*)::int as n from pg_policies where tablename = 'dogcity_jetpack'")).rows[0]!.n, 0)
  const priv = await db.query("select count(*)::int as n from information_schema.role_table_grants where table_name = 'dogcity_jetpack' and grantee in ('anon', 'authenticated')")
  assert.equal(priv.rows[0]!.n, 0)
  await db.close()

  // o INSERT perde para a linha que ja existe (23505: a store devolve false)
  await recusa(comLinha, INSERIR, [J, JSON.stringify(E)], /duplicate key|unique/i)
  // o gatilho: nasce na versao 1 e anda uma por vez, mesmo para quem escreve sem o WHERE da troca
  await recusa(async () => undefined, 'insert into public.dogcity_jetpack (player_id, version, state) values ($1, 5, $2::jsonb)', [J, JSON.stringify(E)], /starts at version 1/)
  await recusa(comLinha, 'update public.dogcity_jetpack set version = 9 where player_id = $1', [J], /one step per write/)
  await recusa(comLinha, 'update public.dogcity_jetpack set state = $2::jsonb where player_id = $1', [J, usado], /one step per write/)
  await recusa(async () => undefined, INSERIR, [J, '[]'], /check/i)
})
