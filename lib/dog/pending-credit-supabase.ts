// O store do crédito pendente em cima do Supabase (service role). Tabela da migração 062.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Choice, PendingCredit, PendingStore } from './pending-credit'

const COLS = 'id, wallet, sats, dog_amount, reason, lot_id, status, choice, payout_address, created_at'

/* eslint-disable @typescript-eslint/no-explicit-any */
export function rowToCredit(r: any): PendingCredit {
  return {
    id: r.id, wallet: r.wallet, sats: Number(r.sats), dogAmount: Number(r.dog_amount), reason: r.reason,
    lotId: r.lot_id ?? null, status: r.status, choice: r.choice ?? null, payoutAddress: r.payout_address ?? null,
    createdAt: r.created_at ?? null,
  }
}

export function pendingStore(db: SupabaseClient): PendingStore {
  return {
    async get(id) {
      const { data, error } = await db.from('dogcity_pending_credit').select(COLS).eq('id', id).maybeSingle()
      if (error) throw new Error(error.message)
      return data ? rowToCredit(data) : null
    },
    async choose(id, choice: Choice, payoutAddress, at) {
      const { data, error } = await db
        .from('dogcity_pending_credit')
        .update({ choice, payout_address: payoutAddress, status: 'chosen', chosen_at: at })
        .eq('id', id)
        .in('status', ['open', 'chosen'])
        .select(COLS)
        .maybeSingle()
      if (error) throw new Error(error.message)
      return data ? rowToCredit(data) : null
    },
  }
}

/** Créditos abertos ou escolhidos da carteira (a coluna é comparada em minúsculas: o índice é lower(wallet)). */
export async function listarCreditos(db: SupabaseClient, wallet: string): Promise<PendingCredit[]> {
  const { data, error } = await db
    .from('dogcity_pending_credit')
    .select(COLS)
    .ilike('wallet', wallet.replace(/[\\%_]/g, '\\$&'))
    .in('status', ['open', 'chosen'])
    .order('created_at', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []).map(rowToCredit)
}
