// ═══════════════════════════════════════════════════════════════════════════
// A chave da caixaforte (07/12/2026, fundador: "consolidar tudo na caixaforte").
//
// A caixaforte (dogcity.space/caixaforte) é a área privada dos dois sócios, com
// login próprio, num projeto Vercel à parte. Ela lê os relatórios daqui de
// servidor para servidor, com `Authorization: Bearer <CAIXAFORTE_API_KEY>`.
// A chave mora só nas envs dos dois projetos: nunca no navegador, nunca no
// repositório (este repositório é PÚBLICO).
//
// ⚠️ A CHAVE SÓ LÊ. Ela abre os GET dos relatórios (analytics, ads, funil,
// citizen, operação). Nenhuma ação de admin (POST) aceita a chave: mexer
// continua pedindo a carteira provada de `lib/admin/gate.ts`.
//
// ⚠️ SEM ENV, PORTA FECHADA. Chave ausente ou curta (menos de 32 caracteres)
// nega todo mundo, igual à lista vazia do gate: um deploy sem a variável não
// pode virar sala aberta.
//
// ⚠️ QUEM ERRA VÊ 404, como no gate.
// ═══════════════════════════════════════════════════════════════════════════

import { createHash, timingSafeEqual } from 'node:crypto'

/** Tamanho mínimo da chave: abaixo disso a env é tratada como ausente. */
export const CAIXAFORTE_CHAVE_MIN = 32

const resumo = (s: string) => createHash('sha256').update(s, 'utf8').digest()

/**
 * true = o pedido traz a chave certa da caixaforte.
 * `chave` é a env; recebida por parâmetro para o teste não depender de process.env.
 */
export function confereChaveCaixaforte(authorization: string | null | undefined, chave: string | undefined): boolean {
  if (!chave || chave.length < CAIXAFORTE_CHAVE_MIN) return false
  if (typeof authorization !== 'string') return false
  const m = /^Bearer ([^\s]+)$/.exec(authorization.trim())
  if (!m) return false
  // compara os resumos (mesmo tamanho sempre), em tempo constante
  return timingSafeEqual(resumo(m[1]), resumo(chave))
}

/** A caixaforte pela chave do header (lida a cada chamada: trocar a env vale sem deploy de código). */
export function ehCaixaforte(req: Request): boolean {
  return confereChaveCaixaforte(req.headers.get('authorization'), process.env.CAIXAFORTE_API_KEY)
}
