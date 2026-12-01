// O JetpackStore em producao: Supabase com a service role (lib/supabase.ts), na tabela dogcity_jetpack da migration 057.
// So' a rota do servidor importa este arquivo. Cada metodo e' UMA instrucao do banco, e a gravacao e' compara-e-troca:
// o UPDATE leva `version = <a que eu li>` no WHERE (quem chegou depois nao acha a linha e recebe false) e o INSERT perde
// para a chave primaria. Nunca "le e depois grava" sem a versao.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { JetpackStore, LinhaCota } from './store'

export const TABELA = 'dogcity_jetpack'
const PG_UNIQUE = '23505'

function falha(contexto: string, error: { message: string } | null): void {
  if (error) throw new Error(`jetpack ${contexto}: ${error.message}`)
}

/** a versao que veio do banco (bigint: numero, ou texto de digitos): inteiro seguro >= 1, ou erro (a rota responde 503) */
export function lerVersao(v: unknown): number {
  const n = typeof v === 'string' && /^[0-9]{1,16}$/.test(v) ? Number(v) : v
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) throw new Error('jetpack load: versao inesperada')
  return n
}

export function criarStoreSupabase(db: SupabaseClient): JetpackStore {
  return {
    async load(playerId): Promise<LinhaCota | null> {
      const { data, error } = await db.from(TABELA).select('state, version').eq('player_id', playerId).maybeSingle()
      falha('load', error)
      if (!data) return null
      const r = data as Record<string, unknown>
      return { state: r.state, version: lerVersao(r.version) }
    },

    async save(playerId, state, expectedVersion): Promise<boolean> {
      if (expectedVersion === null) {
        const { error } = await db.from(TABELA).insert({ player_id: playerId, version: 1, state })
        // a linha ja' existe (outro pedido inseriu primeiro): perdeu a corrida
        if (error?.code === PG_UNIQUE) return false
        falha('save.insert', error)
        return true
      }
      const { data, error } = await db
        .from(TABELA)
        .update({ state, version: expectedVersion + 1 })
        .eq('player_id', playerId)
        .eq('version', expectedVersion)
        .select('version')
      falha('save.update', error)
      // 0 linhas = a versao ja' nao era a esperada (ou a linha sumiu): perdeu a corrida
      return Array.isArray(data) && data.length === 1
    },
  }
}
