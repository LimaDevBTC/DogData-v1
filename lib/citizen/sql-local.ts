// DOG Citizen: um Postgres LOCAL (PGlite, em memória) com a migração 055 aplicada por cima das do DOG Phone, para os testes
// e para o servidor de prova do jogo. Não entra no build do site. O PGlite não é dependência do projeto: quem roda aponta
// `PGLITE` para o `dist/index.js` de um `npm i @electric-sql/pglite@0.2.17` à parte.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Rpc } from './service'

const AQUI = dirname(fileURLToPath(import.meta.url))
const MIGRACOES = ['046_dogcity_phone.sql', '047_dogcity_phone_calls_wall.sql', '048_dogcity_phone_photos.sql', '049_dogcity_phone_avatar.sql', '054_dogcity_phone_photo_place.sql', '055_dogcity_citizen.sql', '064_dogcity_citizen_x.sql', '065_dogcity_citizen_x_acesso.sql']

export interface BancoLocal {
  rpc: Rpc
  /** SQL direto (só para o teste arrumar o cenário e conferir as tabelas) */
  sql(texto: string, params?: unknown[]): Promise<Array<Record<string, unknown>>>
  /** um script inteiro, vários comandos (as migrações de volta) */
  exec(texto: string): Promise<void>
  fechar(): Promise<void>
}

type Pg = { exec(s: string): Promise<unknown>; query(s: string, p?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>; close(): Promise<void> }

export async function abrirBancoLocal(caminhoPglite: string): Promise<BancoLocal> {
  const mod = (await import(pathToFileURL(caminhoPglite).href)) as { PGlite: new () => Pg }
  const db = new mod.PGlite()
  await db.exec(`
    create table public.dogcity_profiles (
      address text primary key,
      handle text unique not null check (handle ~ '^[a-z0-9_]{3,15}$'),
      avatar_inscription_id text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  `)
  for (const m of MIGRACOES) await db.exec(readFileSync(join(AQUI, '..', '..', 'supabase', 'migrations', m), 'utf8'))
  // jsonb e arrays viajam como texto com cast explícito: o PGlite não adivinha o tipo de um objeto JS
  const tipoDe = (nome: string, v: unknown): string => {
    if (v !== null && typeof v === 'object') return Array.isArray(v) && (nome === 'p_outpoints' || nome === 'p_from') ? '::text[]' : '::jsonb'
    return ''
  }
  return {
    async rpc(fn, args) {
      if (!/^dogcity_(citizen|phone)_[a-z_]+$/.test(fn)) throw new Error(`rpc: ${fn}`)
      const nomes = Object.keys(args)
      for (const n of nomes) if (!/^p_[a-z_]+$/.test(n)) throw new Error(`rpc: ${n}`)
      const lista = nomes.map((n, i) => `${n} => $${i + 1}${tipoDe(n, args[n])}`).join(', ')
      const valores = nomes.map((n) => {
        const v = args[n]
        if (v !== null && typeof v === 'object') return tipoDe(n, v) === '::jsonb' ? JSON.stringify(v) : v
        return v
      })
      try {
        const r = await db.query(`select public.${fn}(${lista}) as r`, valores)
        return r.rows[0]?.r ?? null
      } catch (e) {
        throw new Error(`${fn}: ${e instanceof Error ? e.message : String(e)}`)
      }
    },
    async sql(texto, params) {
      return (await db.query(texto, params)).rows
    },
    async exec(texto) {
      await db.exec(texto)
    },
    fechar: () => db.close(),
  }
}
