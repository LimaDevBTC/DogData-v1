// DOG Phone, Social City: o nome de exibição (migração 061). A conta escolhe um nome livre, que aparece em negrito ao lado
// do @handle, e só pode trocá-lo a cada LIMITES.nomeDias dias. A regra do tempo mora no SQL (dogcity_phone_name_set, atômica);
// a limpeza do texto, em rules.ts lerNome.
import { lerNome, LIMITES } from './rules'
import { cartao, contaDe, type Cartao, type Falha, type PhoneDeps } from './service'

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

/** quando a conta pode trocar o nome de novo (ISO), ou null se já pode. `nameAt` = a data da última troca, do banco */
export function proximaTroca(nameAt: unknown, agora = Date.now()): string | null {
  const t = typeof nameAt === 'string' ? Date.parse(nameAt) : NaN
  if (!Number.isFinite(t)) return null
  const livre = t + LIMITES.nomeDias * 86_400_000
  return livre > agora ? new Date(livre).toISOString() : null
}

export type CartaoMeu = Cartao & {
  /** quando o nome pode mudar de novo (ISO), ou null se já pode. Só a própria conta recebe */
  nameNext?: string | null
}

/** o cartão da PRÓPRIA conta: o de todo mundo mais a data em que o nome pode mudar de novo */
export function cartaoMeu(v: unknown): CartaoMeu | null {
  const c = cartao(v)
  if (!c) return null
  return 'name' in c ? { ...c, nameNext: proximaTroca(obj(v)?.name_at) } : c
}

export type NomeTrocado = { ok: true; name: string | null; nameNext: string | null; changed: boolean }

/** POST /api/dogcity/phone/name { name } escolhe ou troca; { action: 'remove' } tira (a conta volta a usar o handle) */
export async function trocarNome(deps: PhoneDeps, address: string, corpo: Record<string, unknown>): Promise<NomeTrocado | (Falha & { next?: string | null })> {
  let nome: string | null = null
  if (corpo.action !== 'remove') {
    const n = lerNome(corpo.name)
    if (!n.ok) return { ok: false, why: n.why }
    nome = n.nome
  }
  const me = await contaDe(deps, address)
  const r = obj(await deps.rpc('dogcity_phone_name_set', { p_me: me, p_name: nome, p_gap_days: LIMITES.nomeDias }))
  if (r?.status === 'wait') return { ok: false, why: 'name_wait', next: proximaTroca(r.at) }
  if (r?.status !== 'ok') return { ok: false, why: r?.status === 'no_handle' ? 'no_handle' : 'failed' }
  return { ok: true, name: nome, nameNext: proximaTroca(r.at), changed: r.changed === true }
}
