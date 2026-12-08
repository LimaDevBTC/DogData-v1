// A leitura dos relatórios: o admin de carteira provada (gate.ts) ou a caixaforte pela chave
// (caixaforte-chave.ts, onde está o porquê). Separado para a chave ser testada sem o Redis do gate.
import type { NextRequest } from 'next/server'
import { getAdminFromRequest } from './gate'
import { ehCaixaforte } from './caixaforte-chave'

export { ehCaixaforte } from './caixaforte-chave'

/** Quem pode LER os relatórios: o admin de carteira provada ou a caixaforte. */
export async function podeLerRelatorios(req: NextRequest): Promise<boolean> {
  if (ehCaixaforte(req)) return true
  return (await getAdminFromRequest(req)) !== null
}
