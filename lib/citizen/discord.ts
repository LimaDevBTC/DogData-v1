// DOG Citizen x Discord (063): o login com Discord e o cargo Citizen no servidor da DOG CITY.
//
//   GET /api/dogcity/citizen/discord            começa: sessão da carteira -> Discord (escopos identify + guilds.join)
//   GET /api/dogcity/citizen/discord/callback   volta: troca o código, lê quem é, vincula à conta do jogo, põe a pessoa no
//                                               servidor (com o cargo, se já é Citizen) e mostra uma página curta
//
// O cargo de quem se forma DEPOIS do vínculo é dado pelo bot (REST, sem gateway): na aprovação (service.ts) e, se falhar, de
// novo quando a pessoa abre a tela do Citizen ou quando o admin pede no painel.
//
// Sem as 5 chaves (DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, DISCORD_CITIZEN_ROLE_ID) nada
// disto liga: a tela do jogo esconde o botão (visão `discord.enabled = false`) e as duas rotas respondem 404.
//
// SEGURANÇA: a conta vem da SESSÃO assinada no começo e viaja no `state`, assinado (HMAC com o segredo do app) e com prazo de
// 10 min; o `state` também tem de bater com um cookie de uso único posto no começo (o mesmo navegador que começou é o que
// volta). O token do usuário só é usado dentro do pedido da volta e não é guardado. O host da volta é o do começo, de uma
// lista fechada (cada um registrado como Redirect URI no app do Discord).
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const API = 'https://discord.com/api/v10'
export const ESCOPOS = 'identify guilds.join'
export const COOKIE = 'dg_dsc'
export const PRAZO_MS = 10 * 60 * 1000
export const CAMINHO = '/api/dogcity/citizen/discord'

export interface DiscordConfig {
  clientId: string
  clientSecret: string
  botToken: string
  guildId: string
  roleId: string
  /** DISCORD_INVITE_URL (opcional): o convite público, para quando o bot não consegue pôr a pessoa no servidor */
  invite: string | null
}

const SNOWFLAKE = /^[0-9]{15,22}$/

/** as 5 chaves, conferidas; null = o Discord não está ligado */
export function discordConfig(env: Record<string, string | undefined> = process.env): DiscordConfig | null {
  const c = {
    clientId: (env.DISCORD_CLIENT_ID ?? '').trim(),
    clientSecret: (env.DISCORD_CLIENT_SECRET ?? '').trim(),
    botToken: (env.DISCORD_BOT_TOKEN ?? '').trim(),
    guildId: (env.DISCORD_GUILD_ID ?? '').trim(),
    roleId: (env.DISCORD_CITIZEN_ROLE_ID ?? '').trim(),
  }
  if (!SNOWFLAKE.test(c.clientId) || !SNOWFLAKE.test(c.guildId) || !SNOWFLAKE.test(c.roleId)) return null
  if (c.clientSecret.length < 16 || c.botToken.length < 30) return null
  const convite = (env.DISCORD_INVITE_URL ?? '').trim()
  return { ...c, invite: /^https:\/\/(discord\.gg|discord\.com\/invite)\/[A-Za-z0-9-]{2,32}$/.test(convite) ? convite : null }
}

/** os hosts que podem receber a volta (cada um precisa estar nos Redirect URIs do app); DISCORD_REDIRECT_HOSTS acrescenta */
export function hostsPermitidos(env: Record<string, string | undefined> = process.env): string[] {
  const extra = (env.DISCORD_REDIRECT_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter((h) => /^[a-z0-9.-]+(:[0-9]{2,5})?$/.test(h))
  return [...new Set(['dogcity.space', 'www.dogcity.space', 'play.dogcity.space', ...extra])]
}

/** o host do pedido, se for um dos permitidos (senão o principal) */
export function hostDaVolta(req: Request, permitidos: string[]): string {
  const bruto = (req.headers.get('x-forwarded-host') ?? new URL(req.url).host).split(',')[0]!.trim().toLowerCase()
  return permitidos.includes(bruto) ? bruto : permitidos[0]!
}

export const ehLocal = (host: string): boolean => /^(localhost|127\.0\.0\.1)(:[0-9]+)?$/.test(host)
export const urlDaVolta = (host: string): string => `${ehLocal(host) ? 'http' : 'https'}://${host}${CAMINHO}/callback`

// ── o state ──────────────────────────────────────────────────────────────────────────────────────────────────────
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
const assinatura = (segredo: string, corpo: string): string => b64(createHmac('sha256', `citizen-discord:${segredo}`).update(corpo).digest())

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

export function urlDeAutorizacao(cfg: DiscordConfig, volta: string, state: string): string {
  const q = new URLSearchParams({ client_id: cfg.clientId, response_type: 'code', redirect_uri: volta, scope: ESCOPOS, state, prompt: 'consent' })
  return `https://discord.com/oauth2/authorize?${q.toString()}`
}

export function cookieDoNonce(nonce: string, host: string, maxAge: number): string {
  return `${COOKIE}=${nonce}; Path=${CAMINHO}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${ehLocal(host) ? '' : '; Secure'}`
}

export function lerCookie(req: Request, nome: string): string | null {
  for (const parte of (req.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = parte.trim().split('=')
    if (k === nome) return v.join('=') || null
  }
  return null
}

// ── a API do Discord (fetch injetado nos testes) ─────────────────────────────────────────────────────────────────
export type Busca = (url: string, init?: RequestInit) => Promise<Response>

/** troca o código pelo token do usuário (só para ler quem é e pô-lo no servidor; não é guardado) */
export async function trocarCodigo(cfg: DiscordConfig, code: string, volta: string, f: Busca = fetch): Promise<string | null> {
  const r = await f(`${API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: volta, client_id: cfg.clientId, client_secret: cfg.clientSecret }).toString(),
  }).catch(() => null)
  if (!r?.ok) return null
  const j = (await r.json().catch(() => null)) as { access_token?: unknown; scope?: unknown } | null
  return typeof j?.access_token === 'string' ? j.access_token : null
}

export interface UsuarioDiscord {
  id: string
  nome: string
}

export async function quemSou(token: string, f: Busca = fetch): Promise<UsuarioDiscord | null> {
  const r = await f(`${API}/users/@me`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null)
  if (!r?.ok) return null
  const j = (await r.json().catch(() => null)) as { id?: unknown; username?: unknown; global_name?: unknown } | null
  if (!j || typeof j.id !== 'string' || !SNOWFLAKE.test(j.id)) return null
  const nome = typeof j.global_name === 'string' && j.global_name ? j.global_name : typeof j.username === 'string' ? j.username : ''
  return { id: j.id, nome: nome.slice(0, 64) }
}

const bot = (cfg: DiscordConfig): Record<string, string> => ({ Authorization: `Bot ${cfg.botToken}`, 'Content-Type': 'application/json' })

/** por que o Discord recusou, em poucas palavras (vai para o banco e para o painel) */
async function motivo(r: Response | null): Promise<string> {
  if (!r) return 'network'
  if (r.status === 429) return 'rate_limited'
  const j = (await r.json().catch(() => null)) as { code?: unknown; message?: unknown } | null
  const m = typeof j?.message === 'string' ? j.message : ''
  // 10007 Unknown Member: a pessoa saiu do servidor; 50013 Missing Permissions: o cargo do bot está abaixo do Citizen
  if (j?.code === 10007) return 'not_in_server'
  if (j?.code === 50013) return 'bot_missing_permissions'
  return `http_${r.status}${m ? `: ${m}` : ''}`.slice(0, 200)
}

/**
 * Põe a pessoa no servidor (escopo guilds.join), já com o cargo se `comCargo`. Se ela já estava lá (204), o Discord ignora
 * os cargos do corpo: aí o cargo vai por darCargo.
 */
export async function entrarNoServidor(cfg: DiscordConfig, userId: string, token: string, comCargo: boolean, f: Busca = fetch): Promise<{ ok: true; ja: boolean } | { ok: false; error: string }> {
  const r = await f(`${API}/guilds/${cfg.guildId}/members/${userId}`, {
    method: 'PUT',
    headers: bot(cfg),
    body: JSON.stringify({ access_token: token, ...(comCargo ? { roles: [cfg.roleId] } : {}) }),
  }).catch(() => null)
  if (r && (r.status === 201 || r.status === 200)) return { ok: true, ja: false }
  if (r && r.status === 204) return { ok: true, ja: true }
  return { ok: false, error: await motivo(r) }
}

/** dá o cargo Citizen a quem já está no servidor */
export async function darCargo(cfg: DiscordConfig, userId: string, f: Busca = fetch): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await f(`${API}/guilds/${cfg.guildId}/members/${userId}/roles/${cfg.roleId}`, {
    method: 'PUT',
    headers: { ...bot(cfg), 'X-Audit-Log-Reason': 'DOG CITY: verified Citizen' },
  }).catch(() => null)
  if (r && r.status === 204) return { ok: true }
  return { ok: false, error: await motivo(r) }
}

// ── a página curta da volta ──────────────────────────────────────────────────────────────────────────────────────
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function pagina(titulo: string, linhas: string[], links: Array<[string, string]>, status = 200, extra: Record<string, string> = {}): Response {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(titulo)} · DOG CITY</title><meta name="robots" content="noindex">
<style>
:root{color-scheme:dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0a09;color:#f3ede4;font:16px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:420px;padding:32px 28px;border:1px solid #2a241e;border-radius:18px;background:#14110e;margin:24px}
.m{font-weight:800;letter-spacing:.14em;font-size:12px;color:#ff8a00}
h1{font-size:24px;margin:10px 0 12px}
p{margin:0 0 10px;color:#c9bfb2}
nav{display:flex;gap:10px;flex-wrap:wrap;margin-top:20px}
a{display:inline-block;padding:10px 16px;border-radius:999px;text-decoration:none;font-weight:700;border:1px solid #ff8a00;color:#ff8a00}
a:first-child{background:#ff8a00;color:#140c02}
</style></head><body><main><div class="m">DOG CITY · CITIZEN</div><h1>${esc(titulo)}</h1>
${linhas.map((l) => `<p>${esc(l)}</p>`).join('')}
<nav>${links.map(([rotulo, url]) => `<a href="${esc(url)}" rel="noopener">${esc(rotulo)}</a>`).join('')}</nav></main></body></html>`
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      ...extra,
    },
  })
}
