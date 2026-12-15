// DOG Citizen: o serviço. Recebe o endereço da SESSÃO (carteira assinada), resolve a conta interna do DOG Phone e chama
// as funções atômicas da migração 055. Nada aqui confia no corpo do pedido para identidade, progresso, valor ou estado.
//
// Os fios (banco, assinatura, registro de lotes) chegam por `CitizenDeps`: as rotas ligam os de verdade (deps.ts) e os
// testes ligam o Postgres em memória (sql-local.ts) com as mesmas funções SQL.
import {
  abreviar,
  CAMPAIGN_ID,
  creditarBatida,
  etapaDe,
  juntarRastro,
  lerMissoes,
  lerPontos,
  lerRegras,
  lerTrechos,
  mensagemDeProva,
  naJanela,
  normalizarEndereco,
  pendencias,
  presencaNaZona,
  PROVA_TETO_HORA,
  PROVA_TTL_S,
  videoCompleto,
  type Amostra,
  type Etapa,
  type Intervalo,
  type LandSource,
  type LicenceTier,
  type MissionDef,
  type Rules,
} from './rules'

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>

export class SemTabela extends Error {}

/** o que o registro REAL da cidade diz de uma carteira (lib/dog/licence-lot-service.ts standingDaCarteira, só leitura) */
export interface Posse {
  /** de onde veio a lista: 'mint' = lote mintado que a carteira guarda agora; 'snapshot' = lote atribuído no registro selado */
  lotsFrom: LandSource | null
  lots: Array<{ lot: string; tier: LicenceTier | null }>
}

export interface CitizenDeps {
  rpc: Rpc
  campaign?: string
  /** CAMPAIGN_ENABLED: com false, nada do programa aceita escrita de jogador (a tela mostra "not open") */
  enabled: boolean
  /** o domínio que aparece na mensagem assinada */
  dominio: string
  agora(): number
  nonce(): string
  assinaturaValida(p: { address: string; message: string; signature: string; protocol: string; publicKey?: string }): boolean | Promise<boolean>
  /** null = não se sabe agora (registro fora): a missão não é concluída nem negada */
  posse(endereco: string): Promise<Posse | null>
  /** saldo de DOG (inteiro) do endereço no bloco de referência; null = não se sabe. Só usado com holder.required = true */
  saldoDog?(endereco: string, bloco: number): Promise<bigint | null>
  /** o bot do Discord (063): dá o cargo Citizen a uma conta do Discord. Ausente/null = o Discord não está ligado */
  discord?: { darCargo(discordId: string): Promise<{ ok: true } | { ok: false; error: string }> } | null
  /** o login com X está ligado (X_CLIENT_ID + X_CLIENT_SECRET, lib/citizen/x.ts)? Ausente = não */
  xLigado?: boolean
}

/** o vínculo com o Discord de uma conta (dogcity_citizen_discord_of, 063) */
export interface DiscordDaConta {
  linked: boolean
  name: string | null
  role_state: 'none' | 'granted' | 'failed'
  role_error: string | null
  due: boolean
}
/** depois de uma falha, o cargo só é tentado de novo a partir de tanto tempo (o Discord tem freio, e a tela relê a cada visita) */
export const DISCORD_REPETIR_MS = 10 * 60 * 1000

export type Recusa = { ok: false; why: string; extra?: Record<string, unknown> }
const nao = (why: string, extra?: Record<string, unknown>): Recusa => ({ ok: false, why, ...(extra ? { extra } : {}) })
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const RE_CID = /^[A-Za-z0-9_-]{8,64}$/
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

interface Setup {
  campaign: { id: string; name: string; state: string; reward_dog: number; reward_dc?: number; max_slots: number; pool_dog: number; rune_id: string; rune_name: string; opened_at: string | null }
  rules: Rules
  missions: MissionDef[]
}

const campanha = (d: CitizenDeps): string => d.campaign ?? CAMPAIGN_ID

async function setup(d: CitizenDeps): Promise<Setup | null> {
  const s = obj(await d.rpc('dogcity_citizen_setup', { p_campaign: campanha(d) }))
  if (!s.campaign) return null
  return { campaign: s.campaign as Setup['campaign'], rules: lerRegras(s.rules), missions: lerMissoes(s.missions) }
}

/** aberta para o jogador: chave de ambiente ligada, campanha em 'open' e dentro da janela */
const aberta = (d: CitizenDeps, s: Setup): boolean => d.enabled && s.campaign.state === 'open' && naJanela(s.rules, d.agora())

interface Conta {
  id: string
  handle: string | null
}
async function contaDe(d: CitizenDeps, endereco: string, criar: boolean): Promise<Conta | null> {
  const id = await d.rpc('dogcity_phone_account_of', { p_address: endereco, p_create: criar })
  if (typeof id !== 'string') return null
  const cartao = obj(await d.rpc('dogcity_phone_card', { p_id: id }))
  return { id, handle: typeof cartao.handle === 'string' ? cartao.handle : null }
}

async function cidadaoDe(d: CitizenDeps, endereco: string): Promise<{ conta: Conta; cidadao: string } | null> {
  const conta = await contaDe(d, endereco, false)
  if (!conta) return null
  const c = await d.rpc('dogcity_citizen_of', { p_campaign: campanha(d), p_account: conta.id })
  return typeof c === 'string' ? { conta, cidadao: c } : null
}

// ── a visão do DOG Phone ─────────────────────────────────────────────────────────────────────────────────────────
export interface MissaoVista {
  id: string
  ord: number
  kind: string
  required: boolean
  zone: { x: number; z: number; r: number } | null
  /** id -> destino oficial. Público (são os links da própria missão); o REDIRECIONAMENTO é sempre o do servidor */
  links: Record<string, string>
  videos: Array<{ id: string; version: number; duration_s: number }>
  targets: string[]
  /** a missão não é verificável do jeito que está configurada (ex.: vídeo sem vídeo elegível): não se finge verificação */
  blocked: boolean
  done: boolean
  done_at: string | null
}

export interface Visao {
  open: boolean
  enabled: boolean
  /** o que quem se forma ganha (063): DOG, DC Points e se o cargo no Discord está ligado */
  rewards: { dog: number; dc: number; discord: boolean }
  /** 'manual' = o fundador paga e cola o txid (como os Drops); 'batch' = o lote em Runes da 055 */
  payout_mode: 'manual' | 'batch'
  campaign: Record<string, unknown>
  window: { starts_at: string | null; ends_at: string | null }
  requirements: { land: LandSource[] | null; licence: LicenceTier[] | null; holder: { required: boolean | null; min_dog: number | null; block: number | null } }
  /** o X (08/12): conectado ANTES de entrar, um por Citizen; `ok` = conectado e com a idade mínima (ou não exigido) */
  x: { enabled: boolean; required: boolean; min_age_days: number; linked: boolean; handle: string | null; age_days: number | null; ok: boolean }
  terms_version: string | null
  rules_url: string | null
  missions: MissaoVista[]
  me: null | {
    citizen: string
    handle: string | null
    stage: Etapa
    seq: number | null
    payout_address: string | null
    payout_short: string | null
    allocation: null | { slot: number; state: string; amount_dog: number; txid: string | null; confirmations: number | null; manual: boolean; paid_at: string | null }
    /** o DC já creditado como Citizen (0 = ainda não) */
    dc: number
    discord: DiscordDaConta
    credentials: string[]
    notes: Array<{ kind: string; reason: string; at: string; mine: boolean }>
    flags: string[]
    done_count: number
    required_count: number
  }
}

function vistaMissoes(s: Setup, feitas: Record<string, unknown>): MissaoVista[] {
  return s.missions
    .filter((m) => m.enabled)
    .map((m) => ({
      id: m.id,
      ord: m.ord,
      kind: m.kind,
      required: m.required,
      zone: m.config.zone ?? null,
      links: m.config.links ?? {},
      videos: m.config.videos ?? [],
      targets: m.config.targets ?? [],
      blocked: (m.kind === 'video' && !(m.config.videos ?? []).length) || (m.kind === 'link_out' && !Object.keys(m.config.links ?? {}).length),
      done: typeof feitas[m.id] === 'string',
      done_at: typeof feitas[m.id] === 'string' ? (feitas[m.id] as string) : null,
    }))
}

function lerDiscord(v: unknown): DiscordDaConta {
  const o = obj(v)
  const st = o.role_state === 'granted' || o.role_state === 'failed' ? o.role_state : 'none'
  return { linked: o.linked === true, name: typeof o.name === 'string' ? o.name : null, role_state: st, role_error: typeof o.role_error === 'string' ? o.role_error : null, due: o.due === true }
}

/** dá o cargo Citizen pelo bot e grava o resultado. Devolve o vínculo atualizado */
export async function darCargoDiscord(d: CitizenDeps, contaId: string): Promise<DiscordDaConta | null> {
  if (!d.discord) return null
  const v = obj(await d.rpc('dogcity_citizen_discord_of', { p_account: contaId }))
  if (v.linked !== true || v.due !== true || v.role_state === 'granted' || typeof v.discord_id !== 'string') return lerDiscord(v)
  const r = await d.discord.darCargo(v.discord_id).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message.slice(0, 120) : 'failed' }))
  await d.rpc('dogcity_citizen_discord_role', { p_account: contaId, p_ok: r.ok, p_error: r.ok ? null : r.error })
  return lerDiscord(await d.rpc('dogcity_citizen_discord_of', { p_account: contaId }))
}

/** na visita à tela: se o cargo é devido e ainda não foi dado (e a última falha já tem um tempo), tenta de novo */
async function cargoNaVisita(d: CitizenDeps, contaId: string, atual: DiscordDaConta): Promise<DiscordDaConta> {
  if (!d.discord || !atual.linked || !atual.due || atual.role_state === 'granted') return atual
  if (atual.role_state === 'failed') {
    const v = obj(await d.rpc('dogcity_citizen_discord_of', { p_account: contaId }))
    const quando = typeof v.role_at === 'string' ? Date.parse(v.role_at) : 0
    if (d.agora() - quando < DISCORD_REPETIR_MS) return atual
  }
  return (await darCargoDiscord(d, contaId).catch(() => null)) ?? atual
}

export async function visao(d: CitizenDeps, endereco: string | null): Promise<Visao | null> {
  const s = await setup(d)
  if (!s) return null
  const totais = obj(await d.rpc('dogcity_citizen_totals', { p_campaign: s.campaign.id }))
  let me: Visao['me'] = null
  let feitas: Record<string, unknown> = {}
  let xv: Visao['x'] = xDaVisao(d, s, null)
  if (endereco) {
    const conta = await contaDe(d, endereco, false)
    if (conta) xv = xDaVisao(d, s, obj(await d.rpc('dogcity_citizen_onboard_x_of', { p_account: conta.id })))
    const quem = await cidadaoDe(d, endereco)
    if (quem) {
      const e = obj(await d.rpc('dogcity_citizen_state', { p_citizen: quem.cidadao }))
      feitas = obj(e.done)
      const a = e.allocation ? obj(e.allocation) : null
      const obrig = s.missions.filter((m) => m.enabled && m.required)
      const feitasObrig = obrig.filter((m) => typeof feitas[m.id] === 'string').length
      const pronto = feitasObrig === obrig.length && typeof e.payout_address === 'string'
      me = {
        citizen: quem.cidadao,
        handle: quem.conta.handle,
        stage: etapaDe({ state: String(e.state), allocation: a ? { state: String(a.state) } : null }, pronto),
        seq: typeof e.seq === 'number' ? e.seq : null,
        payout_address: typeof e.payout_address === 'string' ? e.payout_address : null,
        payout_short: typeof e.payout_address === 'string' ? abreviar(e.payout_address) : null,
        allocation: a
          ? {
              slot: Number(a.slot),
              state: String(a.state),
              amount_dog: Number(a.amount_dog),
              txid: typeof a.txid === 'string' ? a.txid : null,
              confirmations: typeof a.confirmations === 'number' ? a.confirmations : null,
              manual: a.manual === true,
              paid_at: typeof a.paid_at === 'string' ? a.paid_at : null,
            }
          : null,
        dc: typeof e.dc === 'number' ? e.dc : 0,
        discord: await cargoNaVisita(d, quem.conta.id, lerDiscord(e.discord)),
        credentials: (Array.isArray(e.credentials) ? e.credentials : []).map((k) => String(obj(k).kind)),
        notes: (Array.isArray(e.notes) ? e.notes : []).map((n) => ({ kind: String(obj(n).kind), reason: String(obj(n).reason), at: String(obj(n).at), mine: obj(n).mine === true })),
        flags: (Array.isArray(e.flags) ? e.flags : []).map(String),
        done_count: feitasObrig,
        required_count: obrig.length,
      }
    }
  }
  return {
    open: aberta(d, s),
    enabled: d.enabled,
    rewards: { dog: s.campaign.reward_dog, dc: s.campaign.reward_dc ?? 0, discord: !!d.discord },
    payout_mode: s.rules.payout.mode,
    campaign: totais,
    window: { starts_at: s.rules.starts_at, ends_at: s.rules.ends_at },
    requirements: { land: s.rules.land.accept, licence: s.rules.licence.tiers, holder: s.rules.holder },
    x: xv,
    terms_version: s.rules.terms_version,
    rules_url: s.rules.review.rules_url,
    missions: vistaMissoes(s, feitas),
    me,
  }
}

/** o X na visão: a regra da campanha + o vínculo da conta (null = sem conta ainda) */
function xDaVisao(d: CitizenDeps, s: Setup, v: Record<string, unknown> | null): Visao['x'] {
  const linked = v?.linked === true
  const idade = typeof v?.age_days === 'number' ? v.age_days : null
  const velha = idade !== null && idade >= s.rules.x.min_age_days
  return {
    enabled: !!d.xLigado,
    required: s.rules.x.required,
    min_age_days: s.rules.x.min_age_days,
    linked,
    handle: linked && typeof v?.handle === 'string' ? v.handle : null,
    age_days: linked ? idade : null,
    ok: !s.rules.x.required || (linked && velha),
  }
}

/** a regra do X da campanha (a página da volta do X diz se a conta é nova demais) */
export async function regraDoX(d: CitizenDeps): Promise<{ required: boolean; min_age_days: number }> {
  const s = await setup(d)
  return s ? s.rules.x : { required: false, min_age_days: 0 }
}

/** as credenciais vivas de uma conta, para o selo no perfil (não depende de campanha aberta) */
export async function credenciais(d: CitizenDeps, endereco: string): Promise<string[]> {
  const conta = await contaDe(d, endereco, false)
  if (!conta) return []
  const r = await d.rpc('dogcity_citizen_credentials', { p_account: conta.id })
  return (Array.isArray(r) ? r : []).map((k) => String(obj(k).kind))
}

// ── inscrição e endereço de recebimento ──────────────────────────────────────────────────────────────────────────
export async function inscrever(d: CitizenDeps, endereco: string, corpo: unknown): Promise<{ ok: true; citizen: string } | Recusa> {
  const s = await setup(d)
  if (!s || !aberta(d, s)) return nao('not_open')
  // os termos aceitos têm de ser a versão EM VIGOR (o cliente manda a que mostrou)
  if (obj(corpo).terms !== s.rules.terms_version) return nao('terms')
  const conta = await contaDe(d, endereco, true)
  if (!conta) return nao('failed')
  if (!conta.handle) return nao('no_handle')
  // o X (08/12): exigido pela regra, conectado ANTES de entrar e com a idade mínima; sem o X ligado no servidor, a inscrição
  // fica fechada em vez de aberta sem o filtro
  if (s.rules.x.required) {
    if (!d.xLigado) return nao('x_unavailable')
    const xv = obj(await d.rpc('dogcity_citizen_onboard_x_of', { p_account: conta.id }))
    if (xv.linked !== true) return nao('x_required')
    if (typeof xv.age_days !== 'number' || xv.age_days < s.rules.x.min_age_days) return nao('x_too_new')
  }
  const r = obj(await d.rpc('dogcity_citizen_enroll', { p_campaign: s.campaign.id, p_account: conta.id, p_address: endereco, p_terms: s.rules.terms_version }))
  if (r.ok !== true) return nao(String(r.why ?? 'failed'))
  // modo manual (063): o endereço de recebimento é a carteira da sessão (já assinou o login e é a que guarda o lote)
  if (s.rules.payout.mode === 'manual') await d.rpc('dogcity_citizen_payout_session', { p_citizen: String(r.citizen) })
  return { ok: true, citizen: String(r.citizen) }
}

export async function desafio(d: CitizenDeps, endereco: string, corpo: unknown): Promise<{ ok: true; nonce: string; message: string; address: string; expires_at: string } | Recusa> {
  const s = await setup(d)
  if (!s || !aberta(d, s)) return nao('not_open')
  const quem = await cidadaoDe(d, endereco)
  if (!quem) return nao('not_enrolled')
  const alvo = normalizarEndereco(obj(corpo).address)
  if (!alvo) return nao('invalid_address')
  // a carteira da campanha não é destino de ninguém
  if (s.rules.campaign_wallet.address && normalizarEndereco(s.rules.campaign_wallet.address) === alvo) return nao('invalid_address')
  const nonce = d.nonce()
  const emitida = new Date(d.agora())
  const expira = new Date(d.agora() + PROVA_TTL_S * 1000)
  const message = mensagemDeProva({
    dominio: d.dominio,
    endereco: alvo,
    cidadao: quem.cidadao,
    campanha: s.campaign.id,
    rune: s.campaign.rune_name,
    nonce,
    emitidaEm: emitida.toISOString(),
    expiraEm: expira.toISOString(),
  })
  const r = obj(await d.rpc('dogcity_citizen_proof_issue', { p_citizen: quem.cidadao, p_address: alvo, p_nonce: nonce, p_message: message, p_ttl_s: PROVA_TTL_S, p_cap_hour: PROVA_TETO_HORA }))
  if (r.ok !== true) return nao(String(r.why ?? 'failed'))
  return { ok: true, nonce, message, address: alvo, expires_at: expira.toISOString() }
}

export async function provar(d: CitizenDeps, endereco: string, corpo: unknown): Promise<{ ok: true; address: string; short: string; approval_dropped: boolean } | Recusa> {
  const s = await setup(d)
  if (!s || !aberta(d, s)) return nao('not_open')
  const quem = await cidadaoDe(d, endereco)
  if (!quem) return nao('not_enrolled')
  const b = obj(corpo)
  const { nonce, signature, protocol } = b
  if (typeof nonce !== 'string' || !/^[a-f0-9]{32,64}$/.test(nonce)) return nao('invalid')
  if (typeof signature !== 'string' || signature.length < 16 || signature.length > 4096) return nao('invalid')
  if (protocol !== 'bip322' && protocol !== 'ecdsa' && protocol !== 'bip340-schnorr') return nao('invalid')
  const publicKey = typeof b.publicKey === 'string' && /^(0x)?[0-9a-fA-F]{2,132}$/.test(b.publicKey) ? b.publicKey : undefined
  // o desafio é o GUARDADO (endereço e texto), nunca o que o cliente manda de volta
  const pr = obj(await d.rpc('dogcity_citizen_proof_get', { p_citizen: quem.cidadao, p_nonce: nonce }))
  if (pr.live !== true || typeof pr.address !== 'string' || typeof pr.message !== 'string') return nao('challenge_gone')
  let valida = false
  try {
    valida = await d.assinaturaValida({ address: pr.address, message: pr.message, signature, protocol, publicKey })
  } catch {
    valida = false
  }
  if (!valida) return nao('bad_signature')
  try {
    const r = obj(await d.rpc('dogcity_citizen_proof_consume', { p_citizen: quem.cidadao, p_nonce: nonce, p_protocol: protocol, p_signature: signature }))
    if (r.ok !== true) return nao(String(r.why ?? 'failed'))
    return { ok: true, address: String(r.address), short: abreviar(String(r.address)), approval_dropped: r.approval_dropped === true }
  } catch (e) {
    if (e instanceof Error && e.message.includes('address_in_use')) return nao('address_in_use')
    throw e
  }
}

// ── presença ─────────────────────────────────────────────────────────────────────────────────────────────────────
interface Presenca {
  version: number
  trace: Amostra[]
  jumps: number
}
async function lerPresenca(d: CitizenDeps, cidadao: string): Promise<Presenca> {
  const p = obj(await d.rpc('dogcity_citizen_presence_get', { p_citizen: cidadao }))
  const trace = Array.isArray(p.trace) ? (p.trace as unknown[]).filter((a): a is Amostra => Array.isArray(a) && a.length === 3 && a.every((n) => typeof n === 'number')) : []
  return { version: typeof p.version === 'number' ? p.version : 0, trace, jumps: typeof p.jumps === 'number' ? p.jumps : 0 }
}

export async function presenca(d: CitizenDeps, endereco: string, corpo: unknown): Promise<{ ok: true; zone: string | null } | Recusa> {
  const s = await setup(d)
  if (!s || !aberta(d, s)) return nao('not_open')
  const quem = await cidadaoDe(d, endereco)
  if (!quem) return nao('not_enrolled')
  const pts = lerPontos(obj(corpo).pts)
  if (!pts) return nao('invalid')
  // troca condicional: duas abas mandando ao mesmo tempo não embaralham o rastro (a que perde tenta de novo uma vez)
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const p = await lerPresenca(d, quem.cidadao)
    const agora = d.agora()
    const { rastro, saltos } = juntarRastro(p.trace, pts, agora, s.rules.presence)
    const ultima = rastro[rastro.length - 1]!
    const zona = s.missions.find((m) => m.enabled && m.config.zone && Math.hypot(ultima[0] - m.config.zone.x, ultima[1] - m.config.zone.z) <= m.config.zone.r)
    const gravou = await d.rpc('dogcity_citizen_presence_save', {
      p_citizen: quem.cidadao,
      p_version: p.version,
      p_trace: rastro,
      p_zone: zona?.id ?? null,
      p_zone_since: null,
      p_jumps: p.jumps + saltos,
    })
    if (gravou === true) return { ok: true, zone: zona?.id ?? null }
  }
  return nao('busy')
}

async function naZonaDa(d: CitizenDeps, s: Setup, cidadao: string, m: MissionDef): Promise<{ ok: true } | { ok: false; why: string }> {
  if (!m.config.zone) return { ok: false, why: 'no_zone' }
  const p = await lerPresenca(d, cidadao)
  const r = presencaNaZona(p.trace, m.config.zone, d.agora(), s.rules.presence)
  return r.ok ? { ok: true } : { ok: false, why: `presence_${r.why}` }
}

// ── eventos de interação ─────────────────────────────────────────────────────────────────────────────────────────
export type ResultadoEvento = { ok: true; done: boolean; counted: boolean; why?: string } | Recusa

async function registrar(
  d: CitizenDeps,
  cidadao: string,
  m: MissionDef,
  kind: string,
  cid: string,
  payload: Record<string, unknown>,
  completa: boolean,
  sinais: string[],
): Promise<ResultadoEvento> {
  const r = obj(
    await d.rpc('dogcity_citizen_event', {
      p_citizen: cidadao,
      p_mission: m.id,
      p_kind: kind,
      p_cid: cid,
      p_payload: payload,
      p_flags: sinais,
      p_complete: completa,
      p_evidence: completa ? payload : null,
    }),
  )
  if (r.ok !== true) return nao(String(r.why ?? 'failed'))
  return { ok: true, done: r.done === true, counted: completa && r.fresh === true, ...(sinais.length ? { why: sinais[0] } : {}) }
}

/** Interagir com um alvo da missão (painel da Xverse, conteúdo do Block, ponto de visita da Catedral) ou confirmar o início do player (Casa do Vincent). */
export async function evento(d: CitizenDeps, endereco: string, corpo: unknown): Promise<ResultadoEvento> {
  const s = await setup(d)
  if (!s || !aberta(d, s)) return nao('not_open')
  const quem = await cidadaoDe(d, endereco)
  if (!quem) return nao('not_enrolled')
  const b = obj(corpo)
  const m = s.missions.find((x) => x.enabled && x.id === b.mission)
  if (!m || (m.kind !== 'interact' && m.kind !== 'play_start')) return nao('unknown_mission')
  if (typeof b.cid !== 'string' || !RE_CID.test(b.cid)) return nao('invalid')
  const alvo = typeof b.target === 'string' ? b.target : ''
  if (!(m.config.targets ?? []).includes(alvo)) return nao('unknown_target')
  const esperado = m.kind === 'play_start' ? 'play_start' : 'interact'
  if (b.kind !== esperado) return nao('invalid')
  const zona = await naZonaDa(d, s, quem.cidadao, m)
  // fora da zona o evento FICA registrado (com o sinal), mas não conclui a missão
  return registrar(d, quem.cidadao, m, esperado, b.cid, { target: alvo }, zona.ok, zona.ok ? [] : [zona.why])
}

/**
 * O endpoint de saída autorizado (missão Bitflow): registra a abertura de um link oficial e devolve o destino, que só
 * pode ser um da lista da missão (nunca um redirecionamento aberto). Prova o CLIQUE dentro da área, não o uso do site.
 * Sem sessão, sem inscrição ou fora da zona: o destino volta do mesmo jeito (a pessoa quer chegar lá), só não conta.
 */
export async function saida(d: CitizenDeps, endereco: string | null, q: { mission: unknown; link: unknown; cid: unknown }): Promise<{ url: string | null; counted: boolean; why?: string }> {
  const s = await setup(d)
  if (!s) return { url: null, counted: false, why: 'not_open' }
  const m = s.missions.find((x) => x.enabled && x.kind === 'link_out' && x.id === q.mission)
  const url = m && typeof q.link === 'string' ? (m.config.links ?? {})[q.link] ?? null : null
  if (!m || !url) return { url: null, counted: false, why: 'unknown_link' }
  if (!endereco || !aberta(d, s)) return { url, counted: false, why: endereco ? 'not_open' : 'no_session' }
  if (typeof q.cid !== 'string' || !RE_CID.test(q.cid)) return { url, counted: false, why: 'invalid' }
  const quem = await cidadaoDe(d, endereco)
  if (!quem) return { url, counted: false, why: 'not_enrolled' }
  const zona = await naZonaDa(d, s, quem.cidadao, m)
  const r = await registrar(d, quem.cidadao, m, 'link_out', q.cid, { link: q.link }, zona.ok, zona.ok ? [] : [zona.why])
  return { url, counted: r.ok && r.counted, ...(r.ok ? (r.why ? { why: r.why } : {}) : { why: r.why }) }
}

// ── vídeo ────────────────────────────────────────────────────────────────────────────────────────────────────────
export type ResultadoVideo =
  | { ok: true; session: string; seq: number; watched_ms: number; duration_ms: number; done: boolean; signal?: string; resumed?: boolean; watched?: Intervalo[] }
  | Recusa

export async function video(d: CitizenDeps, endereco: string, corpo: unknown): Promise<ResultadoVideo> {
  const s = await setup(d)
  if (!s || !aberta(d, s)) return nao('not_open')
  const quem = await cidadaoDe(d, endereco)
  if (!quem) return nao('not_enrolled')
  const b = obj(corpo)

  if (b.action === 'start') {
    const m = s.missions.find((x) => x.enabled && x.kind === 'video' && x.id === b.mission)
    if (!m) return nao('unknown_mission')
    const v = (m.config.videos ?? []).find((x) => x.id === b.video)
    // vídeo fora da lista elegível (ou lista vazia): a missão está bloqueada para este conteúdo
    if (!v) return nao('video_not_eligible')
    const zona = await naZonaDa(d, s, quem.cidadao, m)
    if (!zona.ok) return nao(zona.why)
    const ses = obj(
      await d.rpc('dogcity_citizen_video_start', {
        p_citizen: quem.cidadao,
        p_mission: m.id,
        p_video: v.id,
        p_video_version: v.version,
        p_duration_ms: Math.round(v.duration_s * 1000),
        p_resume_s: s.rules.video.resume_s,
      }),
    )
    if (typeof ses.id !== 'string') return nao('failed')
    return {
      ok: true,
      session: ses.id,
      seq: Number(ses.last_seq),
      watched_ms: Number(ses.watched_ms),
      duration_ms: Number(ses.duration_ms),
      done: false,
      resumed: ses.resumed === true,
      watched: Array.isArray(ses.watched) ? (ses.watched as Intervalo[]) : [],
    }
  }

  if (b.action !== 'beat' && b.action !== 'finish') return nao('unknown_action')
  if (typeof b.session !== 'string' || !RE_UUID.test(b.session)) return nao('invalid')
  const ses = obj(await d.rpc('dogcity_citizen_video_get', { p_citizen: quem.cidadao, p_session: b.session }))
  if (typeof ses.id !== 'string') return nao('not_found')
  if (ses.state !== 'active') return nao(ses.state === 'completed' ? 'already_done' : 'superseded')
  const m = s.missions.find((x) => x.enabled && x.kind === 'video' && x.id === ses.mission)
  if (!m) return nao('unknown_mission')
  const duracao = Number(ses.duration_ms)
  let assistido: Intervalo[] = Array.isArray(ses.watched) ? (ses.watched as Intervalo[]) : []
  let assistidoMs = Number(ses.watched_ms)
  const sinais: string[] = Array.isArray(ses.flags) ? (ses.flags as unknown[]).map(String) : []
  let seq = Number(ses.last_seq)
  let sinal: string | undefined

  if (b.action === 'beat') {
    const novoSeq = typeof b.seq === 'number' && Number.isInteger(b.seq) ? b.seq : -1
    // batida velha, repetida ou de uma aba que perdeu a vez: não conta e não muda nada
    if (novoSeq <= seq) return { ok: true, session: ses.id, seq, watched_ms: assistidoMs, duration_ms: duracao, done: false, signal: 'stale' }
    const trechos = lerTrechos(b.segs, duracao)
    const rate = typeof b.rate === 'number' ? b.rate : NaN
    if (!trechos || !Number.isFinite(rate)) return nao('invalid')
    const zona = await naZonaDa(d, s, quem.cidadao, m)
    const c = creditarBatida(assistido, { trechos, rate, hidden: b.hidden === true }, Number(ses.age_ms), zona.ok, s.rules.video)
    assistido = c.assistido
    assistidoMs += c.creditadoMs
    seq = novoSeq
    if (c.sinal) {
      sinal = c.sinal
      // cada tipo de sinal fica uma vez na sessão (a revisão vê que houve, sem a lista crescer sem teto)
      if (!sinais.includes(c.sinal)) sinais.push(c.sinal)
    }
  }

  const completo = b.action === 'finish' && videoCompleto(assistidoMs, duracao, s.rules.video)
  const gravou = await d.rpc('dogcity_citizen_video_save', {
    p_session: ses.id,
    p_version: Number(ses.version),
    p_seq: seq,
    p_watched: assistido,
    p_watched_ms: assistidoMs,
    p_flags: sinais,
    p_state: completo ? 'completed' : 'active',
  })
  // outra batida (outra aba) gravou no meio: esta não conta, o cliente manda a próxima
  if (gravou !== true) return nao('busy')
  let feita = false
  if (completo) {
    const r = await registrar(
      d,
      quem.cidadao,
      m,
      'video_complete',
      `vid-${ses.id}`,
      { session: ses.id, video: ses.video, video_version: ses.video_version, watched_ms: assistidoMs, duration_ms: duracao, signals: sinais },
      true,
      [],
    )
    feita = r.ok && r.done
  }
  if (b.action === 'finish' && !completo) sinal = 'incomplete'
  return { ok: true, session: ses.id, seq, watched_ms: assistidoMs, duration_ms: duracao, done: feita, ...(sinal ? { signal: sinal } : {}) }
}

// ── terreno, licença e Social City (conferidos NO SERVIDOR, contra o registro real) ──────────────────────────────
interface Ativos {
  land: string | null
  licence: string | null
  posse: Posse | null
}

/** o primeiro lote que serve para o terreno e o primeiro com licença elegível, pelos critérios da campanha */
export function escolherAtivos(posse: Posse | null, rules: Rules): { land: string | null; licence: string | null } {
  if (!posse || !posse.lotsFrom) return { land: null, licence: null }
  const lotes = [...posse.lots].sort((a, b) => a.lot.localeCompare(b.lot))
  const terrenoServe = (rules.land.accept ?? []).includes(posse.lotsFrom)
  const land = terrenoServe && lotes[0] ? `lot:${lotes[0].lot}` : null
  // a licença é do LOTE (migração 037): conta a de um lote que a carteira guarda agora, de uma categoria aceita
  const comLicenca = terrenoServe ? lotes.find((l) => l.tier && (rules.licence.tiers ?? []).includes(l.tier)) : undefined
  return { land, licence: comLicenca ? `licence:${comLicenca.lot}` : null }
}

async function lerAtivos(d: CitizenDeps, s: Setup, cidadao: string, endereco: string, fase: 'mission' | 'submission' | 'review'): Promise<Ativos> {
  const posse = await d.posse(endereco).catch(() => null)
  const { land, licence } = escolherAtivos(posse, s.rules)
  if (posse) {
    const observado = { lotsFrom: posse.lotsFrom, lots: posse.lots }
    const fonte = posse.lotsFrom === 'mint' ? 'mint_holder_now' : posse.lotsFrom === 'snapshot' ? 'sealed_registry' : 'none'
    for (const [kind, asset, registro] of [
      ['land', land, null],
      ['licence', licence, s.rules.licence.registry_version],
    ] as const) {
      await d.rpc('dogcity_citizen_snapshot_add', {
        p_campaign: s.campaign.id,
        p_citizen: cidadao,
        p_kind: kind,
        p_asset: asset,
        p_phase: fase,
        p_source: fonte,
        p_block: s.rules.land.snapshot_block,
        p_registry: registro,
        p_ok: asset !== null,
        p_observed: observado,
      })
    }
  }
  return { land, licence, posse }
}

/** "Check now" das três missões que o servidor confere sozinho: terreno, licença e post no Social City. */
export async function conferir(d: CitizenDeps, endereco: string, corpo: unknown): Promise<{ ok: true; land: boolean; licence: boolean; dog_social: boolean; unknown: boolean } | Recusa> {
  const s = await setup(d)
  if (!s || !aberta(d, s)) return nao('not_open')
  const quem = await cidadaoDe(d, endereco)
  if (!quem) return nao('not_enrolled')
  const cid = obj(corpo).cid
  if (typeof cid !== 'string' || !RE_CID.test(cid)) return nao('invalid')
  const a = await lerAtivos(d, s, quem.cidadao, endereco, 'mission')
  const out = { land: false, licence: false, dog_social: false }
  for (const m of s.missions.filter((x) => x.enabled)) {
    if (m.kind === 'asset_land' && a.land) {
      const r = await registrar(d, quem.cidadao, m, 'asset_check', `${cid}-l`, { asset: a.land, source: a.posse?.lotsFrom }, true, [])
      out.land = r.ok && r.done
    } else if (m.kind === 'asset_licence' && a.licence) {
      const r = await registrar(d, quem.cidadao, m, 'asset_check', `${cid}-c`, { asset: a.licence }, true, [])
      out.licence = r.ok && r.done
    } else if (m.kind === 'social_post') {
      // só post escrito DEPOIS da inscrição conta: histórico anterior não é aproveitado
      const e = obj(await d.rpc('dogcity_citizen_state', { p_citizen: quem.cidadao }))
      const desde = typeof e.enrolled_at === 'string' ? e.enrolled_at : s.rules.starts_at
      const post = obj(await d.rpc('dogcity_citizen_social_post', { p_account: quem.conta.id, p_since: desde, p_min_len: s.rules.social.min_len, p_max_reports: s.rules.social.max_reports }))
      if (typeof post.post === 'number' || typeof post.post === 'string') {
        const r = await registrar(d, quem.cidadao, m, 'social_post', `social-post-${post.post}`, { post: post.post }, true, [])
        out.dog_social = r.ok && r.done
      } else out.dog_social = typeof obj(e.done)[m.id] === 'string'
    }
  }
  return { ok: true, ...out, unknown: a.posse === null }
}

// ── "Solicitar verificação" ──────────────────────────────────────────────────────────────────────────────────────
export async function solicitar(d: CitizenDeps, endereco: string): Promise<{ ok: true; seq: number; state: string; slot: number | null; approved: boolean; dc: number; why?: string } | Recusa> {
  const s = await setup(d)
  if (!s || !aberta(d, s)) return nao('not_open')
  const quem = await cidadaoDe(d, endereco)
  if (!quem) return nao('not_enrolled')
  // REVALIDAÇÃO na submissão: o terreno e a licença têm de estar com a carteira AGORA, não só quando a missão foi marcada
  const a = await lerAtivos(d, s, quem.cidadao, endereco, 'submission')
  if (!a.posse) return nao('registry_unavailable')
  if (!a.land) return nao('land_not_held')
  if (!a.licence) return nao('licence_not_held')
  if (s.rules.holder.required === true) {
    const saldo = d.saldoDog ? await d.saldoDog(endereco, s.rules.holder.block!).catch(() => null) : null
    await d.rpc('dogcity_citizen_snapshot_add', {
      p_campaign: s.campaign.id,
      p_citizen: quem.cidadao,
      p_kind: 'holder',
      p_asset: null,
      p_phase: 'submission',
      p_source: 'holder_balance',
      p_block: s.rules.holder.block,
      p_registry: null,
      p_ok: saldo !== null && saldo >= BigInt(s.rules.holder.min_dog!),
      p_observed: { balance: saldo === null ? null : saldo.toString(), min: s.rules.holder.min_dog },
    })
    if (saldo === null) return nao('holder_unavailable')
    if (saldo < BigInt(s.rules.holder.min_dog!)) return nao('holder_below_minimum')
  }
  if (s.rules.payout.mode === 'manual') {
    const ps = obj(await d.rpc('dogcity_citizen_payout_session', { p_citizen: quem.cidadao }))
    if (ps.ok !== true && ps.why === 'address_in_use') return nao('address_in_use')
  }
  // a submissão da 063: a da 055 e, na mesma transação, a aprovação automática (se a campanha pede e nada foi sinalizado)
  const r = obj(await d.rpc('dogcity_citizen_submit_onboard', { p_citizen: quem.cidadao, p_land: a.land, p_licence: a.licence }))
  if (r.ok !== true) return nao(String(r.why ?? 'failed'), typeof r.missing === 'number' ? { missing: r.missing } : undefined)
  const aprovado = r.approved === true
  if (aprovado) await darCargoDiscord(d, quem.conta.id).catch(() => null)
  return {
    ok: true,
    seq: Number(r.seq),
    state: String(r.state),
    slot: typeof r.slot === 'number' ? r.slot : null,
    approved: aprovado,
    dc: typeof r.dc === 'number' ? r.dc : 0,
    ...(typeof r.why === 'string' ? { why: r.why } : {}),
  }
}

export async function contestar(d: CitizenDeps, endereco: string, corpo: unknown): Promise<{ ok: true } | Recusa> {
  const quem = await cidadaoDe(d, endereco)
  if (!quem) return nao('not_enrolled')
  const texto = obj(corpo).text
  if (typeof texto !== 'string' || texto.trim().length < 10 || texto.length > 1500) return nao('invalid_text')
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(texto)) return nao('invalid_text')
  const r = obj(await d.rpc('dogcity_citizen_review_add', { p_citizen: quem.cidadao, p_kind: 'contest', p_author: 'citizen', p_reason: texto.trim(), p_evidence: {}, p_cap_day: 3 }))
  return r.ok === true ? { ok: true } : nao(String(r.why ?? 'failed'))
}

// ── administração ────────────────────────────────────────────────────────────────────────────────────────────────
export interface AdminDeps extends CitizenDeps {
  /** MAINNET_PAYOUTS_ENABLED: só para o painel MOSTRAR. Quem obedece à chave é o serviço privado, na hora de transmitir */
  mainnetPayouts: boolean
}

export async function painel(d: AdminDeps): Promise<Record<string, unknown> | null> {
  const s = await setup(d)
  if (!s) return null
  const o = obj(await d.rpc('dogcity_citizen_admin_overview', { p_campaign: s.campaign.id }))
  const pagar = obj(await d.rpc('dogcity_citizen_to_pay', { p_campaign: s.campaign.id }))
  const devidos = await d.rpc('dogcity_citizen_discord_due', { p_limit: 50 })
  return {
    ...o,
    payout_mode: s.rules.payout.mode,
    auto_approve: s.rules.review.auto_approve,
    to_pay: Array.isArray(pagar.to_pay) ? pagar.to_pay : [],
    paid_manual: Array.isArray(pagar.paid) ? pagar.paid : [],
    discord: { enabled: !!d.discord, due: Array.isArray(devidos) ? devidos : [] },
    flags: { CAMPAIGN_ENABLED: d.enabled, MAINNET_PAYOUTS_ENABLED: d.mainnetPayouts },
    pending: pendencias(s.rules, s.missions),
    in_window: naJanela(s.rules, d.agora()),
  }
}

/** tenta o cargo de quem tem direito e ainda não tem (painel e aprovação do admin) */
export async function cargosDevidos(d: CitizenDeps, limite: number): Promise<{ tried: number; granted: number; failed: number }> {
  if (!d.discord) return { tried: 0, granted: 0, failed: 0 }
  const lista = await d.rpc('dogcity_citizen_discord_due', { p_limit: limite })
  let granted = 0
  let failed = 0
  for (const item of Array.isArray(lista) ? lista : []) {
    const conta = obj(item).account
    if (typeof conta !== 'string') continue
    const v = await darCargoDiscord(d, conta).catch(() => null)
    if (v?.role_state === 'granted') granted++
    else failed++
  }
  return { tried: granted + failed, granted, failed }
}

export async function fila(d: AdminDeps, limite: number, salto: number): Promise<unknown[]> {
  const r = await d.rpc('dogcity_citizen_admin_queue', { p_campaign: campanha(d), p_limit: limite, p_offset: salto })
  return Array.isArray(r) ? r : []
}

/** Todas as ações do painel. `admin` é o endereço PROVADO de quem age (lib/admin/gate.ts); nunca vem do corpo. */
export async function agirAdmin(d: AdminDeps, admin: string, corpo: unknown): Promise<Record<string, unknown>> {
  const b = obj(corpo)
  const id = campanha(d)
  const texto = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
  switch (b.action) {
    case 'campaign_state': {
      if (b.to !== 'open' && b.to !== 'paused' && b.to !== 'closed') return nao('invalid')
      // abrir exige a chave de ambiente ligada E nenhuma pendência (o SQL confere de novo)
      if (b.to === 'open' && !d.enabled) return nao('campaign_disabled')
      return obj(await d.rpc('dogcity_citizen_campaign_state', { p_campaign: id, p_to: b.to, p_actor: `admin:${admin}`, p_reason: texto(b.reason) || null }))
    }
    case 'rules_set': {
      if (!b.config || typeof b.config !== 'object') return nao('invalid')
      return obj(await d.rpc('dogcity_citizen_rules_set', { p_campaign: id, p_config: b.config, p_actor: `admin:${admin}`, p_note: texto(b.note) || null }))
    }
    case 'mission_set': {
      if (typeof b.mission !== 'string') return nao('invalid')
      return obj(
        await d.rpc('dogcity_citizen_mission_set', {
          p_campaign: id,
          p_id: b.mission,
          p_config: b.config && typeof b.config === 'object' ? b.config : null,
          p_enabled: typeof b.enabled === 'boolean' ? b.enabled : null,
          p_required: typeof b.required === 'boolean' ? b.required : null,
          p_actor: `admin:${admin}`,
        }),
      )
    }
    case 'review': {
      if (typeof b.allocation !== 'string' || !RE_UUID.test(b.allocation)) return nao('invalid')
      if (b.to !== 'reviewed' && b.to !== 'approved' && b.to !== 'rejected' && b.to !== 'reserved') return nao('invalid')
      const r = obj(await d.rpc('dogcity_citizen_alloc_review', { p_alloc: b.allocation, p_to: b.to, p_admin: admin, p_reason: texto(b.reason) }))
      // aprovado pelo admin: o cargo do Discord de quem já vinculou sai agora (e quem falhar fica para a próxima visita)
      if (r.ok === true && b.to === 'approved') await cargosDevidos(d, 20).catch(() => null)
      return r
    }
    case 'paid': {
      // pagamento manual (063): o admin enviou da carteira dele e cola o txid (vários cidadãos podem estar na mesma transação)
      if (typeof b.allocation !== 'string' || !RE_UUID.test(b.allocation) || typeof b.txid !== 'string') return nao('invalid')
      return obj(await d.rpc('dogcity_citizen_paid_manual', { p_alloc: b.allocation, p_txid: b.txid, p_admin: admin, p_reason: texto(b.reason) || null }))
    }
    case 'capacity': {
      const vagas = Number(b.max_slots)
      const pote = Number(b.pool_dog)
      if (!Number.isInteger(vagas) || !Number.isInteger(pote)) return nao('invalid')
      const r = obj(await d.rpc('dogcity_citizen_capacity', { p_campaign: id, p_slots: vagas, p_pool: pote, p_admin: admin }))
      if (r.ok === true && Number(r.approved) > 0) await cargosDevidos(d, 50).catch(() => null)
      return r
    }
    case 'discord_retry':
      return { ok: true, ...(await cargosDevidos(d, 50)) }
    case 'note':
    case 'contest_reply': {
      if (typeof b.citizen !== 'string' || !RE_UUID.test(b.citizen) || texto(b.reason).length < 3) return nao('invalid')
      return obj(await d.rpc('dogcity_citizen_review_add', { p_citizen: b.citizen, p_kind: b.action, p_author: `admin:${admin}`, p_reason: texto(b.reason), p_evidence: {}, p_cap_day: 1000 }))
    }
    case 'batch_approve': {
      if (typeof b.batch !== 'string' || !RE_UUID.test(b.batch) || typeof b.hash !== 'string' || !/^[a-f0-9]{64}$/.test(b.hash)) return nao('invalid')
      return obj(await d.rpc('dogcity_citizen_batch_approve', { p_batch: b.batch, p_hash: b.hash, p_admin: admin }))
    }
    case 'batch_cancel': {
      if (typeof b.batch !== 'string' || !RE_UUID.test(b.batch)) return nao('invalid')
      return obj(await d.rpc('dogcity_citizen_batch_cancel', { p_batch: b.batch, p_admin: admin, p_reason: texto(b.reason) }))
    }
    case 'batch_hold': {
      if (typeof b.batch !== 'string' || !RE_UUID.test(b.batch) || texto(b.reason).length < 3) return nao('invalid')
      return obj(await d.rpc('dogcity_citizen_batch_hold', { p_batch: b.batch, p_actor: `admin:${admin}`, p_reason: texto(b.reason) }))
    }
    case 'batch_resume': {
      if (typeof b.batch !== 'string' || !RE_UUID.test(b.batch) || typeof b.to !== 'string') return nao('invalid')
      return obj(await d.rpc('dogcity_citizen_batch_resume', { p_batch: b.batch, p_to: b.to, p_admin: admin, p_reason: texto(b.reason) }))
    }
    case 'batch_get': {
      if (typeof b.batch !== 'string' || !RE_UUID.test(b.batch)) return nao('invalid')
      const lote = await d.rpc('dogcity_citizen_batch_get', { p_batch: b.batch })
      return lote ? { ok: true, batch: lote } : nao('not_found')
    }
    default:
      return nao('unknown_action')
  }
}
