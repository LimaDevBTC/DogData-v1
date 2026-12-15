// DOG Citizen x X (063, 08/12): conectar a conta do X ANTES das missões, o filtro contra conta duplicada pedido pelo fundador
// ("senão ela vai fazendo outra conta pra pegar os DOG").
//
//   GET /api/dogcity/citizen/x            começa: sessão da carteira -> X (OAuth 2.0 com PKCE, escopos users.read tweet.read)
//   GET /api/dogcity/citizen/x/callback   volta: troca o código, lê quem é (id, @, data de criação), vincula à conta do jogo
//                                         e mostra uma página curta
//
// A regra (rules.x da campanha): `required` e `min_age_days` (90 na temporada 01). Um X serve a UMA conta, para sempre: o id
// fica reservado mesmo se a conta tentar trocar (trocar de X liberaria o antigo para outra carteira). Quem precisa trocar
// pede ao suporte (admin).
//
// Sem as 2 chaves (X_CLIENT_ID e X_CLIENT_SECRET, o app OAuth 2.0 "Web App" do X, confidencial) nada disto liga: as rotas
// respondem 404 e a visão diz `x.enabled = false`; com `rules.x.required` a inscrição fica recusada ('x_unavailable'), nunca
// aberta sem o filtro.
//
// CUSTO: a API do X cobra por leitura (~US$0,01 por /2/users/me, preço de 02/2026): uma leitura por conexão, nenhuma depois.
//
// SEGURANÇA: a conta vem da SESSÃO assinada no começo e viaja no `state`, assinado (HMAC com o segredo do app) e com prazo de
// 10 min; o cookie de uso único (HttpOnly) guarda o nonce e o `code_verifier` do PKCE: só o navegador que começou consegue
// terminar. O token do usuário só é usado dentro do pedido da volta e não é guardado.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { ehLocal, type Busca } from './discord'

export const API = 'https://api.x.com/2'
export const AUTORIZAR = 'https://x.com/i/oauth2/authorize'
export const ESCOPOS = 'users.read tweet.read'
export const COOKIE = 'dg_x'
export const PRAZO_MS = 10 * 60 * 1000
export const CAMINHO = '/api/dogcity/citizen/x'

export interface XConfig {
  clientId: string
  clientSecret: string
}

/** as 2 chaves, conferidas; null = o X não está ligado */
export function xConfig(env: Record<string, string | undefined> = process.env): XConfig | null {
  const clientId = (env.X_CLIENT_ID ?? '').trim()
  const clientSecret = (env.X_CLIENT_SECRET ?? '').trim()
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(clientId) || clientSecret.length < 20) return null
  return { clientId, clientSecret }
}

export const urlDaVolta = (host: string): string => `${ehLocal(host) ? 'http' : 'https'}://${host}${CAMINHO}/callback`

// ── o state e o PKCE ─────────────────────────────────────────────────────────────────────────────────────────────
export interface Estado {
  /** a conta do jogo (dogcity_phone_account.id) */
  a: string
  /** o host em que começou (a volta tem de ser nele) */
  h: string
  /** o nonce do cookie */
  n: string
  /** expira (ms) */
  e: number
}

const b64 = (b: Buffer): string => b.toString('base64url')
const assinatura = (segredo: string, corpo: string): string => b64(createHmac('sha256', `citizen-x:${segredo}`).update(corpo).digest())

export function assinarEstado(segredo: string, e: Estado): string {
  const corpo = b64(Buffer.from(JSON.stringify(e)))
  return `${corpo}.${assinatura(segredo, corpo)}`
}

/** o state, se a assinatura bate e ainda está no prazo; null em qualquer outro caso */
export function lerEstado(segredo: string, s: unknown, agora: number): Estado | null {
  if (typeof s !== 'string' || s.length > 600) return null
  const [corpo, sig] = s.split('.')
  if (!corpo || !sig) return null
  const certa = Buffer.from(assinatura(segredo, corpo))
  const veio = Buffer.from(sig)
  if (certa.length !== veio.length || !timingSafeEqual(certa, veio)) return null
  try {
    const e = JSON.parse(Buffer.from(corpo, 'base64url').toString('utf8')) as Estado
    if (typeof e.a !== 'string' || typeof e.h !== 'string' || typeof e.n !== 'string' || typeof e.e !== 'number') return null
    if (agora > e.e) return null
    return e
  } catch {
    return null
  }
}

export const novoNonce = (): string => randomBytes(16).toString('hex')
/** o code_verifier do PKCE (43 a 128 caracteres de [A-Za-z0-9-._~]) */
export const novoVerificador = (): string => b64(randomBytes(48))
export const desafioPkce = (verificador: string): string => b64(createHash('sha256').update(verificador).digest())

export function urlDeAutorizacao(cfg: XConfig, volta: string, state: string, verificador: string): string {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.clientId,
    redirect_uri: volta,
    scope: ESCOPOS,
    state,
    code_challenge: desafioPkce(verificador),
    code_challenge_method: 'S256',
  })
  return `${AUTORIZAR}?${q.toString()}`
}

/**
 * O domínio do cookie. 15/12: o jogo (play.dogcity.space) repassa /api ao DogData sem o host original, então o servidor manda
 * o X voltar a dogcity.space; um cookie só do play não chegava lá e a volta dava "This link expired". Num host da DOG CITY o
 * cookie vale para dogcity.space e todos os subdomínios.
 */
export function dominioDoCookie(host: string): string {
  const h = host.split(':')[0]!.toLowerCase()
  return h === 'dogcity.space' || h.endsWith('.dogcity.space') ? '; Domain=dogcity.space' : ''
}

/** o que a volta do X diz ao jogo (?x_volta=): o jogo traduz e reabre o DOG Citizen */
export type ResultadoVolta = 'ok' | 'nova' | 'em_uso' | 'outra' | 'cancelado' | 'expirou' | 'falhou'
export const JOGO_PADRAO = 'https://play.dogcity.space/city/'
/** o endereço do jogo com o resultado; DOGCITY_JOGO_URL troca o jogo (um localhost no dev) */
export function urlDoJogo(r: ResultadoVolta, env: Record<string, string | undefined> = process.env): string {
  const bruto = (env.DOGCITY_JOGO_URL ?? '').trim()
  let base = JOGO_PADRAO
  try {
    const u = new URL(bruto)
    if ((u.protocol === 'https:' && /(^|\.)dogcity\.space$/.test(u.hostname)) || (u.protocol === 'http:' && ehLocal(u.host))) base = u.toString()
  } catch {
    /* sem env ou env ruim: o jogo publicado */
  }
  const u = new URL(base)
  u.searchParams.set('x_volta', r)
  return u.toString()
}

/** o cookie de uso único: `<nonce>.<verificador>` */
export function cookieDoInicio(nonce: string, verificador: string, host: string, maxAge: number): string {
  return `${COOKIE}=${nonce}.${verificador}; Path=${CAMINHO}${dominioDoCookie(host)}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${ehLocal(host) ? '' : '; Secure'}`
}

export function apagarCookie(host: string): string {
  return `${COOKIE}=; Path=${CAMINHO}${dominioDoCookie(host)}; Max-Age=0; HttpOnly; SameSite=Lax${ehLocal(host) ? '' : '; Secure'}`
}

export function lerCookieInicio(bruto: string | null): { nonce: string; verificador: string } | null {
  if (!bruto) return null
  const [nonce, verificador] = bruto.split('.')
  if (!nonce || !/^[0-9a-f]{32}$/.test(nonce) || !verificador || !/^[A-Za-z0-9_-]{43,128}$/.test(verificador)) return null
  return { nonce, verificador }
}

// ── a API do X (fetch injetado nos testes) ───────────────────────────────────────────────────────────────────────
/** troca o código pelo token do usuário (cliente confidencial: Basic com id e segredo; só para ler quem é; não é guardado) */
/**
 * 15/12: a volta dava "X did not answer" sem rastro. Registra o status e a resposta de ERRO do X (nunca o token nem o código:
 * a resposta de erro do X não os traz), cortada em 300 caracteres, para os logs da Vercel.
 */
export function avisarFalhaX(etapa: string, status: number, corpo: string): void {
  console.error(`[citizen/x] ${etapa} falhou: status ${status} ${corpo.replace(/\s+/g, ' ').slice(0, 300)}`)
}

export async function trocarCodigo(cfg: XConfig, code: string, volta: string, verificador: string, f: Busca = fetch): Promise<string | null> {
  const r = await f(`${API}/oauth2/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${Buffer.from(`${encodeURIComponent(cfg.clientId)}:${encodeURIComponent(cfg.clientSecret)}`).toString('base64')}`,
    },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: volta, code_verifier: verificador, client_id: cfg.clientId }).toString(),
  }).catch((e: unknown) => (avisarFalhaX('token', 0, e instanceof Error ? e.message : String(e)), null))
  if (!r) return null
  if (!r.ok) return avisarFalhaX('token', r.status, await r.text().catch(() => '')), null
  const j = (await r.json().catch(() => null)) as { access_token?: unknown } | null
  return typeof j?.access_token === 'string' ? j.access_token : null
}

export interface UsuarioX {
  id: string
  /** o @, sem o arroba */
  handle: string
  /** quando a conta do X foi criada (ISO) */
  criadaEm: string
  seguidores: number | null
}

const ID = /^[0-9]{1,25}$/
const HANDLE = /^[A-Za-z0-9_]{1,15}$/

/** lê o dono do token: uma leitura paga (users/me com created_at e public_metrics) */
export async function quemSou(token: string, f: Busca = fetch): Promise<UsuarioX | null> {
  const r = await f(`${API}/users/me?user.fields=created_at,public_metrics`, { headers: { Authorization: `Bearer ${token}` } }).catch((e: unknown) => (avisarFalhaX('users/me', 0, e instanceof Error ? e.message : String(e)), null))
  if (!r) return null
  if (!r.ok) return avisarFalhaX('users/me', r.status, await r.text().catch(() => '')), null
  const j = (await r.json().catch(() => null)) as { data?: { id?: unknown; username?: unknown; created_at?: unknown; public_metrics?: { followers_count?: unknown } } } | null
  const u = j?.data
  if (!u || typeof u.id !== 'string' || !ID.test(u.id) || typeof u.username !== 'string' || !HANDLE.test(u.username)) return null
  if (typeof u.created_at !== 'string' || Number.isNaN(Date.parse(u.created_at))) return null
  const seg = u.public_metrics?.followers_count
  return { id: u.id, handle: u.username, criadaEm: new Date(u.created_at).toISOString(), seguidores: typeof seg === 'number' && Number.isFinite(seg) ? Math.max(0, Math.floor(seg)) : null }
}

/** a idade da conta do X em dias inteiros */
export function idadeEmDias(criadaEm: string, agora: number): number {
  return Math.floor((agora - Date.parse(criadaEm)) / 86_400_000)
}
