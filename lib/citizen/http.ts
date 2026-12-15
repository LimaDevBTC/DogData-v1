// DOG Citizen: o HTTP das rotas /api/dogcity/citizen/* e /api/admin/citizen, com a sessão, os freios, a leitura do corpo e o
// portão de admin injetados (PortaHttp). Usa só Request/Response da Web: as rotas do Next ligam os fios de verdade (deps.ts)
// e o servidor de prova do jogo liga os de teste, rodando ESTE código.
//
// O padrão de segurança é o do DOG Phone (lib/phone/http.ts):
//   - a conta é a da SESSÃO assinada (cookie dg_wallet), nunca a do corpo;
//   - mesma origem: `sec-fetch-site: cross-site` é recusado;
//   - só JSON, com teto em bytes; freio por IP e por conta; nada de cache (dado de uma pessoa);
//   - o navegador nunca escreve progresso validado, aprovação, valor, endereço congelado ou estado de pagamento: ele manda
//     SINAIS (posição, clique, trecho tocado) e pedidos; quem decide é o servidor.
import {
  assinarEstado,
  COOKIE,
  cookieDoNonce,
  entrarNoServidor,
  hostDaVolta,
  hostsPermitidos,
  lerCookie,
  lerEstado,
  novoNonce,
  pagina,
  PRAZO_MS,
  quemSou,
  trocarCodigo,
  urlDaVolta,
  urlDeAutorizacao,
  type Busca,
  type DiscordConfig,
} from './discord'
import * as X from './x'
import {
  agirAdmin,
  darCargoDiscord,
  conferir,
  contestar,
  desafio,
  evento,
  fila,
  inscrever,
  painel,
  presenca,
  provar,
  saida,
  SemTabela,
  solicitar,
  video,
  visao,
  regraDoX,
  type AdminDeps,
  type CitizenDeps,
} from './service'

export type CorpoLido = { ok: true; valor: unknown } | { ok: false; status: 400 | 413 }

export interface PortaHttp {
  /** o endereço da sessão assinada, normalizado, ou null */
  sessao(req: Request): Promise<string | null>
  /** true = passou do teto de pedidos deste IP neste balde (janela de 60 s) */
  freioIp(req: Request, balde: string, teto: number): Promise<boolean>
  /** true = esta chave pediu há menos de `segundos` */
  freioConta(chave: string, segundos: number): Promise<boolean>
  lerCorpo(req: Request, tetoBytes: number): Promise<CorpoLido>
  /** o endereço PROVADO de um admin (lista em ADMIN_ADDRESSES, assinatura recente), ou null */
  admin(req: Request): Promise<string | null>
}

const NO_STORE = { 'Cache-Control': 'no-store' }
export const TETO_CORPO = 4096
export const TETO_CORPO_ADMIN = 64 * 1024
export const TETOS_IP = { visao: 60, acao: 20, carteira: 12, presenca: 40, evento: 30, saida: 20, video: 60, admin: 60, discord: 20, x: 20 } as const

const json = (corpo: unknown, status = 200, extra: Record<string, string> = {}): Response => Response.json(corpo, { status, headers: { ...NO_STORE, ...extra } })

/** o que o jogador lê (inglês: é tela) em cada recusa */
export const MSG: Record<string, [number, string]> = {
  not_open: [503, 'DOG Citizen is not open yet.'],
  not_enrolled: [409, 'Join DOG Citizen first.'],
  no_handle: [422, 'Choose your @handle before joining.'],
  terms: [409, 'The terms changed. Read and accept the current version.'],
  invalid: [422, 'Invalid request.'],
  invalid_address: [422, 'This is not a valid Bitcoin mainnet address.'],
  rate: [429, 'Too many attempts. Wait a while and try again.'],
  challenge_gone: [409, 'This signature request expired or was already used. Ask for a new one.'],
  bad_signature: [422, 'The signature does not match this address.'],
  address_in_use: [409, 'This receiving address is already linked to another citizen.'],
  locked_in_batch: [409, 'Your reward is already in a payout batch. The address can no longer be changed here.'],
  unknown_mission: [404, 'Unknown mission.'],
  unknown_target: [422, 'Unknown interaction.'],
  video_not_eligible: [422, 'This video does not count for the mission.'],
  presence_no_trace: [409, 'Walk into the place first.'],
  presence_stale: [409, 'Walk into the place first.'],
  presence_outside: [409, 'You are not inside the place.'],
  presence_short: [409, 'Stay inside for a few seconds first.'],
  not_found: [404, 'Not found.'],
  superseded: [409, 'This video is playing in another tab. Only one counts at a time.'],
  already_done: [409, 'This video was already completed.'],
  busy: [409, 'Try again in a moment.'],
  no_payout_address: [409, 'Prove your Runes receiving address first.'],
  missions_missing: [409, 'Some missions are still open.'],
  registry_unavailable: [503, 'The land registry did not answer. Try again in a moment.'],
  land_not_held: [409, 'This wallet does not hold an eligible lot right now.'],
  licence_not_held: [409, 'This wallet does not hold an eligible, active licence right now.'],
  holder_unavailable: [503, 'The holder check did not answer. Try again in a moment.'],
  holder_below_minimum: [409, 'This wallet is below the minimum DOG balance of the campaign rules.'],
  invalid_text: [422, 'Write between 10 and 1,500 characters.'],
  unknown_action: [422, 'Unknown action.'],
}
function recusa(why: string, extra?: Record<string, unknown>): Response {
  const [s, m] = MSG[why] ?? [503, 'Something went wrong. Try again in a moment.']
  return json({ error: m, why, ...(extra ?? {}) }, s)
}
const erro = (status: number, error: string, why: string): Response => json({ error, why }, status)
const freio = (): Response => json({ error: 'Too many requests, try again in a moment.', why: 'ip_rate' }, 429, { 'Retry-After': '60' })
const ehCrossSite = (req: Request): boolean => req.headers.get('sec-fetch-site') === 'cross-site'
const ehJson = (req: Request): boolean => (req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

async function protegido(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn()
  } catch (e) {
    // a 055 ainda não foi aplicada: a rota responde "não abriu", sem quebrar nada
    if (e instanceof SemTabela) return recusa('not_open')
    console.error('[api/dogcity/citizen]', e instanceof Error ? e.message : e)
    return json({ error: 'Something went wrong. Try again in a moment.', why: 'failed' }, 503)
  }
}

/** o que toda escrita faz antes: mesma origem, JSON, freio por IP, sessão, corpo com teto */
async function escrita(req: Request, porta: PortaHttp, balde: keyof typeof TETOS_IP, teto = TETO_CORPO): Promise<{ conta: string; corpo: Record<string, unknown> } | Response> {
  if (ehCrossSite(req)) return erro(403, 'Cross-site request refused.', 'cross_site')
  if (!ehJson(req)) return erro(415, 'Send JSON.', 'not_json')
  if (await porta.freioIp(req, `citizen-${balde}`, TETOS_IP[balde])) return freio()
  const conta = await porta.sessao(req)
  if (!conta) return erro(401, 'Sign in first.', 'no_session')
  const lido = await porta.lerCorpo(req, teto)
  if (!lido.ok) return erro(lido.status, lido.status === 413 ? 'Request too large.' : 'Invalid JSON.', 'bad_body')
  const corpo = obj(lido.valor)
  if (!corpo) return erro(400, 'Invalid JSON.', 'bad_body')
  return { conta, corpo }
}
const resposta = (r: { ok: boolean; why?: string; extra?: Record<string, unknown> } & Record<string, unknown>): Response => (r.ok ? json(r) : recusa(String(r.why), r.extra))

/** GET /api/dogcity/citizen: os totais públicos e as missões; com sessão, o estado do próprio cidadão. */
export function lerVisao(req: Request, d: CitizenDeps, porta: PortaHttp): Promise<Response> {
  return protegido(async () => {
    if (ehCrossSite(req)) return erro(403, 'Cross-site request refused.', 'cross_site')
    if (await porta.freioIp(req, 'citizen-visao', TETOS_IP.visao)) return freio()
    const v = await visao(d, await porta.sessao(req))
    return v ? json(v) : recusa('not_open')
  })
}

/** POST /api/dogcity/citizen: { action: 'enroll' | 'check' | 'submit' | 'contest' } */
export function agir(req: Request, d: CitizenDeps, porta: PortaHttp): Promise<Response> {
  return protegido(async () => {
    const e = await escrita(req, porta, 'acao')
    if (e instanceof Response) return e
    if (await porta.freioConta(`citizen-acao:${e.conta}`, 2)) return recusa('rate')
    switch (e.corpo.action) {
      case 'enroll':
        return resposta(await inscrever(d, e.conta, e.corpo))
      case 'check':
        return resposta(await conferir(d, e.conta, e.corpo))
      case 'submit':
        return resposta(await solicitar(d, e.conta))
      case 'contest':
        return resposta(await contestar(d, e.conta, e.corpo))
      default:
        return recusa('unknown_action')
    }
  })
}

/** POST /api/dogcity/citizen/wallet: { action: 'challenge', address } | { action: 'prove', nonce, signature, protocol, publicKey? } */
export function carteira(req: Request, d: CitizenDeps, porta: PortaHttp): Promise<Response> {
  return protegido(async () => {
    const e = await escrita(req, porta, 'carteira', 8192)
    if (e instanceof Response) return e
    if (await porta.freioConta(`citizen-carteira:${e.conta}`, 3)) return recusa('rate')
    if (e.corpo.action === 'challenge') return resposta(await desafio(d, e.conta, e.corpo))
    if (e.corpo.action === 'prove') return resposta(await provar(d, e.conta, e.corpo))
    return recusa('unknown_action')
  })
}

/** POST /api/dogcity/citizen/presence: { pts: [{ x, z, ago }] } (o rastro informado pelo cliente; ver rules.ts) */
export function posicao(req: Request, d: CitizenDeps, porta: PortaHttp): Promise<Response> {
  return protegido(async () => {
    const e = await escrita(req, porta, 'presenca')
    if (e instanceof Response) return e
    if (await porta.freioConta(`citizen-presenca:${e.conta}`, 2)) return json({ ok: true, zone: null, skipped: true })
    return resposta(await presenca(d, e.conta, e.corpo))
  })
}

/** POST /api/dogcity/citizen/event: { mission, kind: 'interact' | 'play_start', target, cid } */
export function interacao(req: Request, d: CitizenDeps, porta: PortaHttp): Promise<Response> {
  return protegido(async () => {
    const e = await escrita(req, porta, 'evento')
    if (e instanceof Response) return e
    if (await porta.freioConta(`citizen-evento:${e.conta}`, 1)) return recusa('rate')
    return resposta(await evento(d, e.conta, e.corpo))
  })
}

/**
 * GET /api/dogcity/citizen/link?m=<missão>&l=<id do link>&c=<cid>: o endpoint de saída autorizado. Registra a abertura e
 * redireciona para o destino OFICIAL da lista da missão. Sem destino na lista: 404, nunca um redirecionamento aberto.
 */
export function sair(req: Request, d: CitizenDeps, porta: PortaHttp): Promise<Response> {
  return protegido(async () => {
    if (ehCrossSite(req)) return erro(403, 'Cross-site request refused.', 'cross_site')
    if (await porta.freioIp(req, 'citizen-saida', TETOS_IP.saida)) return freio()
    const q = new URL(req.url).searchParams
    const r = await saida(d, await porta.sessao(req), { mission: q.get('m'), link: q.get('l'), cid: q.get('c') })
    if (!r.url) return recusa('not_found')
    return new Response(null, { status: 302, headers: { ...NO_STORE, Location: r.url, 'Referrer-Policy': 'no-referrer', 'X-Citizen-Counted': r.counted ? '1' : '0' } })
  })
}

/** POST /api/dogcity/citizen/video: { action: 'start', mission, video } | { action: 'beat', session, seq, segs, rate, hidden } | { action: 'finish', session } */
export function reproducao(req: Request, d: CitizenDeps, porta: PortaHttp): Promise<Response> {
  return protegido(async () => {
    const e = await escrita(req, porta, 'video')
    if (e instanceof Response) return e
    if (e.corpo.action === 'beat' && (await porta.freioConta(`citizen-video:${e.conta}`, 2))) return recusa('rate')
    return resposta(await video(d, e.conta, e.corpo))
  })
}

// ── administração: quem não é admin vê 404 (a sala não se anuncia), como o resto de /api/admin ──────────────────
const naoExiste = (): Response => json({ error: 'Not found.' }, 404)

/** GET /api/admin/citizen?queue=1&offset=0: o painel, ou a fila na ordem de elegibilidade */
export function lerAdmin(req: Request, d: AdminDeps, porta: PortaHttp): Promise<Response> {
  return protegido(async () => {
    if (ehCrossSite(req)) return naoExiste()
    const admin = await porta.admin(req)
    if (!admin) return naoExiste()
    if (await porta.freioIp(req, 'citizen-admin', TETOS_IP.admin)) return freio()
    const q = new URL(req.url).searchParams
    if (q.get('queue')) return json({ queue: await fila(d, Number(q.get('limit')) || 50, Number(q.get('offset')) || 0) })
    const p = await painel(d)
    return p ? json(p) : naoExiste()
  })
}

/** POST /api/admin/citizen: as ações do painel (lib/citizen/service.ts agirAdmin). O autor é o endereço PROVADO do admin. */
export function agirNoAdmin(req: Request, d: AdminDeps, porta: PortaHttp): Promise<Response> {
  return protegido(async () => {
    if (ehCrossSite(req)) return naoExiste()
    const admin = await porta.admin(req)
    if (!admin) return naoExiste()
    if (!ehJson(req)) return erro(415, 'Send JSON.', 'not_json')
    if (await porta.freioIp(req, 'citizen-admin', TETOS_IP.admin)) return freio()
    const lido = await porta.lerCorpo(req, TETO_CORPO_ADMIN)
    if (!lido.ok) return erro(lido.status, 'Invalid JSON.', 'bad_body')
    const r = await agirAdmin(d, admin, lido.valor)
    return json(r, r.ok === false ? 409 : 200)
  })
}

// ── Discord (063): o login com Discord e o cargo Citizen ──────────────────────────────────────────────────────────
const VOLTAR: [string, string] = ['Back to DOG CITY', '/city/']

/**
 * GET /api/dogcity/citizen/discord: com a sessão da carteira, manda para o Discord com um `state` assinado (a conta, o host
 * e um nonce) e um cookie de uso único com o mesmo nonce. Sem as chaves do Discord: 404.
 */
export function comecarDiscord(req: Request, d: CitizenDeps, porta: PortaHttp, cfg: DiscordConfig | null): Promise<Response> {
  return protegido(async () => {
    if (!cfg) return recusa('not_found')
    if (await porta.freioIp(req, 'citizen-discord', TETOS_IP.discord)) return freio()
    const host = hostDaVolta(req, hostsPermitidos())
    const endereco = await porta.sessao(req)
    if (!endereco) return pagina('Sign in first', ['Open DOG CITY, connect your wallet and sign in. Then tap Join the Discord again in the DOG Phone.'], [VOLTAR], 401)
    const conta = await d.rpc('dogcity_phone_account_of', { p_address: endereco, p_create: true })
    if (typeof conta !== 'string') return pagina('Something went wrong', ['Try again in a moment.'], [VOLTAR], 503)
    const nonce = novoNonce()
    const state = assinarEstado(cfg.clientSecret, { a: conta, h: host, n: nonce, e: d.agora() + PRAZO_MS })
    return new Response(null, {
      status: 302,
      headers: { ...NO_STORE, Location: urlDeAutorizacao(cfg, urlDaVolta(host), state), 'Set-Cookie': cookieDoNonce(nonce, host, PRAZO_MS / 1000), 'Referrer-Policy': 'no-referrer' },
    })
  })
}

/**
 * GET /api/dogcity/citizen/discord/callback?code&state: confere o state (assinatura, prazo e o cookie do mesmo navegador),
 * troca o código, lê quem é, vincula à conta e põe a pessoa no servidor (com o cargo se ela já é Citizen).
 */
export function voltaDoDiscord(req: Request, d: CitizenDeps, porta: PortaHttp, cfg: DiscordConfig | null, busca: Busca = fetch): Promise<Response> {
  return protegido(async () => {
    if (!cfg) return recusa('not_found')
    if (await porta.freioIp(req, 'citizen-discord', TETOS_IP.discord)) return freio()
    const q = new URL(req.url).searchParams
    const e = lerEstado(cfg.clientSecret, q.get('state'), d.agora())
    const host = e?.h ?? hostDaVolta(req, hostsPermitidos())
    const limpa = { 'Set-Cookie': cookieDoNonce('', host, 0) }
    const pag = (titulo: string, linhas: string[], links: Array<[string, string]>, status = 200) => pagina(titulo, linhas, links, status, limpa)
    const nonce = lerCookie(req, COOKIE)
    if (!e || !nonce || nonce !== e.n) return pag('This link expired', ['It was opened too late or in another browser. Go back to DOG CITY and tap Join the Discord again.'], [VOLTAR], 400)
    if (q.get('error')) return pag('Discord not linked', ['The Discord window was closed before access was allowed. Nothing changed.'], [VOLTAR])
    const code = q.get('code')
    if (!code || code.length > 200) return pag('This link expired', ['Go back to DOG CITY and tap Join the Discord again.'], [VOLTAR], 400)
    const token = await trocarCodigo(cfg, code, urlDaVolta(e.h), busca)
    const u = token ? await quemSou(token, busca) : null
    if (!token || !u) return pag('Discord did not answer', ['Try again in a moment.'], [VOLTAR], 502)
    const r = (await d.rpc('dogcity_citizen_discord_link', { p_account: e.a, p_discord_id: u.id, p_name: u.nome })) as Record<string, unknown> | null
    if (r?.ok !== true) {
      if (r?.why === 'discord_in_use') return pag('Discord already linked', ['This Discord account is linked to another DOG CITY wallet. One Discord per citizen.'], [VOLTAR], 409)
      return pag('Something went wrong', ['Try again in a moment.'], [VOLTAR], 503)
    }
    const devido = r.due === true
    const entrou = await entrarNoServidor(cfg, u.id, token, devido, busca)
    let cargo: 'granted' | 'later' | 'failed' = 'later'
    if (devido && entrou.ok && !entrou.ja) {
      await d.rpc('dogcity_citizen_discord_role', { p_account: e.a, p_ok: true, p_error: null })
      cargo = 'granted'
    } else if (devido && entrou.ok) {
      cargo = (await darCargoDiscord(d, e.a).catch(() => null))?.role_state === 'granted' ? 'granted' : 'failed'
    } else if (devido && !entrou.ok) {
      await d.rpc('dogcity_citizen_discord_role', { p_account: e.a, p_ok: false, p_error: entrou.error })
      cargo = 'failed'
    }
    const abrir: [string, string] = ['Open Discord', `https://discord.com/channels/${cfg.guildId}`]
    if (!entrou.ok) {
      const linhas = [`Linked as ${u.nome}. We could not add you to the DOG CITY server automatically.`]
      if (cfg.invite) linhas.push('Join with the invite below; your Citizen role follows you.')
      return pag('Discord linked', linhas, cfg.invite ? [['Join the server', cfg.invite], VOLTAR] : [VOLTAR])
    }
    const papel =
      cargo === 'granted'
        ? 'Your Citizen role is on.'
        : cargo === 'failed'
          ? 'Your Citizen role is on its way: the bot tries again when you open the Citizen screen.'
          : 'Your Citizen role arrives the moment you become a DOG CITY Citizen: land, licence and the missions in the DOG Phone.'
    return pag("You're in the DOG CITY Discord", [`Linked as ${u.nome}.`, papel, 'You can close this tab and go back to the city.'], [abrir, VOLTAR])
  })
}

// ── X (063, 08/12): conectar o X antes das missões, o filtro contra conta duplicada ─────────────────────────────────

/**
 * GET /api/dogcity/citizen/x: com a sessão da carteira, manda para o X (OAuth 2.0 + PKCE) com um `state` assinado (a conta, o
 * host e um nonce) e um cookie de uso único com o nonce e o code_verifier. Sem as chaves do X: 404.
 */
export function comecarX(req: Request, d: CitizenDeps, porta: PortaHttp, cfg: X.XConfig | null): Promise<Response> {
  return protegido(async () => {
    if (!cfg) return recusa('not_found')
    if (await porta.freioIp(req, 'citizen-x', TETOS_IP.x)) return freio()
    const host = hostDaVolta(req, hostsPermitidos())
    const endereco = await porta.sessao(req)
    if (!endereco) return pagina('Sign in first', ['Open DOG CITY, connect your wallet and sign in. Then tap Connect X again in the DOG Phone.'], [VOLTAR], 401)
    const conta = await d.rpc('dogcity_phone_account_of', { p_address: endereco, p_create: true })
    if (typeof conta !== 'string') return pagina('Something went wrong', ['Try again in a moment.'], [VOLTAR], 503)
    const nonce = X.novoNonce()
    const verificador = X.novoVerificador()
    const state = X.assinarEstado(cfg.clientSecret, { a: conta, h: host, n: nonce, e: d.agora() + X.PRAZO_MS })
    return new Response(null, {
      status: 302,
      headers: { ...NO_STORE, Location: X.urlDeAutorizacao(cfg, X.urlDaVolta(host), state, verificador), 'Set-Cookie': X.cookieDoInicio(nonce, verificador, host, X.PRAZO_MS / 1000), 'Referrer-Policy': 'no-referrer' },
    })
  })
}

/**
 * GET /api/dogcity/citizen/x/callback?code&state: confere o state (assinatura, prazo e o cookie do mesmo navegador), troca o
 * código (com o code_verifier do cookie), lê quem é (uma leitura paga) e vincula à conta. Um X serve a UMA conta, para sempre.
 */
export function voltaDoX(req: Request, d: CitizenDeps, porta: PortaHttp, cfg: X.XConfig | null, busca: Busca = fetch): Promise<Response> {
  return protegido(async () => {
    if (!cfg) return recusa('not_found')
    if (await porta.freioIp(req, 'citizen-x', TETOS_IP.x)) return freio()
    const q = new URL(req.url).searchParams
    const e = X.lerEstado(cfg.clientSecret, q.get('state'), d.agora())
    const host = e?.h ?? hostDaVolta(req, hostsPermitidos())
    const limpa = { 'Set-Cookie': X.apagarCookie(host) }
    const pag = (titulo: string, linhas: string[], links: Array<[string, string]>, status = 200) => pagina(titulo, linhas, links, status, limpa)
    const ck = X.lerCookieInicio(lerCookie(req, X.COOKIE))
    if (!e || !ck || ck.nonce !== e.n) return pag('This link expired', ['It was opened too late or in another browser. Go back to DOG CITY and tap Connect X again.'], [VOLTAR], 400)
    if (q.get('error')) return pag('X not connected', ['The X window was closed before access was allowed. Nothing changed.'], [VOLTAR])
    const code = q.get('code')
    if (!code || code.length > 600) return pag('This link expired', ['Go back to DOG CITY and tap Connect X again.'], [VOLTAR], 400)
    const token = await X.trocarCodigo(cfg, code, X.urlDaVolta(e.h), ck.verificador, busca)
    const u = token ? await X.quemSou(token, busca) : null
    if (!token || !u) return pag('X did not answer', ['Try again in a moment.'], [VOLTAR], 502)
    const r = (await d.rpc('dogcity_citizen_x_bind', { p_account: e.a, p_x_id: u.id, p_handle: u.handle, p_created_at: u.criadaEm, p_followers: u.seguidores })) as Record<string, unknown> | null
    if (r?.ok !== true) {
      if (r?.why === 'x_in_use') return pag('X already linked', ['This X account is linked to another DOG CITY wallet. One X account per citizen.'], [VOLTAR], 409)
      if (r?.why === 'x_already_linked') return pag('Another X is linked', [`This wallet is already linked to @${String(r.handle ?? '')}. One X account per citizen; to change it, ask DOG CITY support.`], [VOLTAR], 409)
      return pag('Something went wrong', ['Try again in a moment.'], [VOLTAR], 503)
    }
    const regra = await regraDoX(d)
    const dias = X.idadeEmDias(u.criadaEm, d.agora())
    if (regra.min_age_days > 0 && dias < regra.min_age_days) {
      return pag('X connected, but too new', [`Linked as @${u.handle}.`, `This X account is ${dias} days old. DOG Citizen needs an X account at least ${regra.min_age_days} days old.`], [VOLTAR])
    }
    return pag('X connected', [`Linked as @${u.handle}.`, 'You can close this tab, go back to the city and join DOG Citizen.'], [VOLTAR])
  })
}
