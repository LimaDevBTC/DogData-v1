// DOG Citizen: o login com o X (OAuth 2.0, Authorization Code com PKCE), as partes PURAS. Sem banco e sem rede: o teste
// em x.test.ts roda sozinho. Os pedidos de verdade ao X (trocar o código, ler /2/users/me, revogar o token) moram em
// deps.ts; o fluxo em service.ts (xInicio, xRetorno); as rotas em http.ts.
//
// O que o servidor guarda do X é só o que a regra pede: o ID numérico da conta (o @ muda, o id não), o @ para a tela, a data
// de criação da conta, seguidores e posts no momento do vínculo. Nenhum token fica guardado.
import { createHash } from 'node:crypto'
import type { Rules } from './rules'

/** os escopos mínimos para ler a própria conta (o X pede tweet.read junto de users.read) */
export const X_ESCOPOS = 'users.read tweet.read'
export const X_AUTORIZAR = 'https://x.com/i/oauth2/authorize'
/** o pedido de login vale 10 minutos; no máximo 10 por hora por cidadão */
export const X_TTL_S = 600
export const X_TETO_HORA = 10

const base64url = (b: Buffer): string => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** o desafio do PKCE (S256) do verificador */
export const desafioPkce = (verificador: string): string => base64url(createHash('sha256').update(verificador, 'ascii').digest())
/** o `state` nunca fica no banco em claro: só o hash (quem lê a tabela não consegue fechar o login de ninguém) */
export const hashEstado = (estado: string): string => createHash('sha256').update(estado, 'utf8').digest('hex')

export const RE_ESTADO = /^[0-9a-f]{64}$/
export const RE_VERIFICADOR = /^[A-Za-z0-9._~-]{43,128}$/
/** o código que o X devolve: curto, sem espaço nem nada fora do conjunto seguro de URL */
const RE_CODIGO = /^[A-Za-z0-9._~%-]{10,800}$/

export function urlAutorizar(p: { clientId: string; redirect: string; estado: string; verificador: string }): string {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: p.clientId,
    redirect_uri: p.redirect,
    scope: X_ESCOPOS,
    state: p.estado,
    code_challenge: desafioPkce(p.verificador),
    code_challenge_method: 'S256',
  })
  return `${X_AUTORIZAR}?${q.toString()}`
}

/** o que volta na URL de retorno, conferido. `negado`: a pessoa cancelou no X (ou o X recusou) */
export type Retorno = { ok: true; codigo: string; estado: string } | { ok: false; why: 'x_denied' | 'invalid' }
export function lerRetorno(q: { code?: string | null; state?: string | null; error?: string | null }): Retorno {
  if (q.error) return { ok: false, why: 'x_denied' }
  if (typeof q.state !== 'string' || !RE_ESTADO.test(q.state)) return { ok: false, why: 'invalid' }
  if (typeof q.code !== 'string' || !RE_CODIGO.test(q.code)) return { ok: false, why: 'invalid' }
  return { ok: true, codigo: q.code, estado: q.state }
}

export interface ContaX {
  id: string
  username: string
  criadaEm: string
  seguidores: number
  posts: number
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const inteiro = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 2_000_000_000 ? v : null)

/** a resposta de GET /2/users/me?user.fields=created_at,public_metrics, tratada como dado hostil */
export function lerContaX(corpo: unknown): ContaX | null {
  const d = obj(obj(corpo).data)
  const m = obj(d.public_metrics)
  const id = typeof d.id === 'string' && /^[0-9]{1,25}$/.test(d.id) ? d.id : null
  const username = typeof d.username === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(d.username) ? d.username : null
  const criada = typeof d.created_at === 'string' && Number.isFinite(Date.parse(d.created_at)) ? new Date(d.created_at).toISOString() : null
  const seguidores = inteiro(m.followers_count)
  const posts = inteiro(m.tweet_count)
  if (!id || !username || !criada || seguidores === null || posts === null) return null
  return { id, username, criadaEm: criada, seguidores, posts }
}

export type MotivoX = 'x_too_new' | 'x_few_followers' | 'x_few_posts'
/**
 * A conta cumpre a regra da campanha? Com o X exigido e os limites decididos. Sem o X exigido não há limite a conferir
 * (o vínculo continua sendo um por cidadão). Um limite ainda não decidido com o X exigido nunca aprova no escuro.
 */
export function contaXElegivel(c: ContaX, r: Rules['x']): { ok: true } | { ok: false; why: MotivoX | 'not_open' } {
  if (r.required !== true) return { ok: true }
  if (!r.created_before || r.min_followers === null || r.min_posts === null) return { ok: false, why: 'not_open' }
  if (Date.parse(c.criadaEm) >= Date.parse(r.created_before)) return { ok: false, why: 'x_too_new' }
  if (c.seguidores < r.min_followers) return { ok: false, why: 'x_few_followers' }
  if (c.posts < r.min_posts) return { ok: false, why: 'x_few_posts' }
  return { ok: true }
}
