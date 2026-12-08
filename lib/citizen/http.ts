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
  agirAdmin,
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
  xInicio,
  xRetorno,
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
export const TETOS_IP = { visao: 60, acao: 20, carteira: 12, presenca: 40, evento: 30, saida: 20, video: 60, admin: 60 } as const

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
  x_unavailable: [503, 'Sign in with X is not available right now.'],
  x_denied: [409, 'The X sign-in was cancelled.'],
  x_failed: [502, 'X did not confirm your account. Try again in a moment.'],
  x_in_use: [409, 'This X account is already linked to another citizen.'],
  x_already_linked: [409, 'Your citizen record is already linked to a different X account.'],
  x_too_new: [409, 'This X account is too new for the campaign rules.'],
  x_few_followers: [409, 'This X account has fewer followers than the campaign rules ask for.'],
  x_few_posts: [409, 'This X account has fewer posts than the campaign rules ask for.'],
  x_not_linked: [409, 'Link your X account first.'],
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

// ── a conta do X (migração 064) ──────────────────────────────────────────────────────────────────────────────────
// As duas rotas são navegação de página (uma aba aberta pelo jogo, e a volta do X), não fetch: respondem com redirecionamento
// ou uma página curta, nunca JSON. A volta vem de x.com (`sec-fetch-site: cross-site` é o normal aqui); o que a protege é o
// `state` preso ao cidadão da SESSÃO (cookie SameSite=Lax, que vai junto na navegação de volta), usado uma vez e no prazo.
const esc = (t: string): string => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
function pagina(titulo: string, texto: string, status: number): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(titulo)}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0f12;color:#ece6da;font:16px/1.5 system-ui,sans-serif}main{max-width:420px;padding:32px;text-align:center}h1{font-size:20px;letter-spacing:.04em;margin:0 0 12px;color:#f7931a}p{margin:0;color:#c9c2b4}</style></head><body><main><h1>${esc(titulo)}</h1><p>${esc(texto)}</p></main></body></html>`
  return new Response(html, { status, headers: { ...NO_STORE, 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" } })
}
const paginaRecusa = (why: string): Response => {
  const [s, m] = MSG[why] ?? [503, 'Something went wrong. Try again in a moment.']
  return pagina('DOG Citizen', `${m} You can close this tab and go back to the game.`, s)
}

/** o que `protegido` devolve em JSON (a 064 sem aplicar, uma falha) vira a página com a mesma mensagem */
async function comoPagina(resp: Response): Promise<Response> {
  if (!resp.headers.get('content-type')?.includes('json')) return resp
  const j = (await resp.json().catch(() => ({}))) as { why?: unknown }
  return paginaRecusa(typeof j.why === 'string' ? j.why : 'failed')
}

/** GET /api/dogcity/citizen/x/start: o jogo abre numa aba; com o cidadão da sessão, vai para a autorização do X */
export function xComecar(req: Request, d: CitizenDeps, porta: PortaHttp): Promise<Response> {
  return protegido(async () => {
    if (ehCrossSite(req)) return pagina('DOG Citizen', 'Open this from inside the game.', 403)
    if (await porta.freioIp(req, 'citizen-x', TETOS_IP.carteira)) return paginaRecusa('rate')
    const conta = await porta.sessao(req)
    if (!conta) return pagina('DOG Citizen', 'Connect your wallet in the game first, then try again.', 401)
    if (await porta.freioConta(`citizen-x:${conta}`, 3)) return paginaRecusa('rate')
    const r = await xInicio(d, conta)
    if (!r.ok) return paginaRecusa(r.why)
    return new Response(null, { status: 302, headers: { ...NO_STORE, Location: r.url, 'Referrer-Policy': 'no-referrer' } })
  }).then(comoPagina)
}

/** GET /api/dogcity/citizen/x/callback?code&state (ou ?error): a volta do X */
export function xVoltar(req: Request, d: CitizenDeps, porta: PortaHttp): Promise<Response> {
  return protegido(async () => {
    if (await porta.freioIp(req, 'citizen-x', TETOS_IP.carteira)) return paginaRecusa('rate')
    const conta = await porta.sessao(req)
    if (!conta) return pagina('DOG Citizen', 'Your game session was not found in this browser. Open the X step again from the game.', 401)
    const q = new URL(req.url).searchParams
    const r = await xRetorno(d, conta, { code: q.get('code'), state: q.get('state'), error: q.get('error') })
    if (!r.ok) return paginaRecusa(r.why)
    return pagina('X account linked', `@${r.username} is now linked to your DOG Citizen record. You can close this tab and go back to the game.`, 200)
  }).then(comoPagina)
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
