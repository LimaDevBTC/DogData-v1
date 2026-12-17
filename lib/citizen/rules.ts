// DOG Citizen: as regras PURAS (sem banco, sem rede, sem Next). O teste em rules.test.ts roda sozinho.
//
// O que mora aqui: a leitura da configuração da campanha (e o que ainda falta decidir), a plausibilidade do rastro de
// posição, a conta dos trechos de vídeo assistidos, a mensagem que a carteira assina e o rótulo de cada estado na tela.
// As invariantes de dinheiro (vagas, valor, um pagamento por alocação) NÃO moram aqui: são do SQL da migração 055.

export const CAMPAIGN_ID = 'founding_s01'
export const PROGRAM_NAME = 'DOG Citizen'

/** ids ESTÁVEIS das dez missões (a ordem da tela vem de `ord` na definição) */
export const MISSION_IDS = ['bitflow', 'kraken_hq', 'xverse', 'the_block', 'vincent_house', 'land', 'licence', 'dog_social', 'cathedral', 'sphere', 'satoshi_plaza', 'ord_museum', 'casino_palace', 'goal_arena', 'unisat'] as const
export type MissionId = (typeof MISSION_IDS)[number]
export type MissionKind = 'link_out' | 'video' | 'interact' | 'play_start' | 'asset_land' | 'asset_licence' | 'social_post'

export interface Zone {
  x: number
  z: number
  r: number
}
export interface VideoDef {
  id: string
  version: number
  duration_s: number
}
export interface MissionDef {
  id: string
  ord: number
  kind: MissionKind
  required: boolean
  enabled: boolean
  version: number
  config: { zone?: Zone; links?: Record<string, string>; targets?: string[]; videos?: VideoDef[]; place?: string }
}

export type LandSource = 'mint' | 'snapshot'
export type PayoutMode = 'manual' | 'batch'
export type LicenceTier = 'personal' | 'commercial' | 'patron'

export interface Rules {
  starts_at: string | null
  ends_at: string | null
  terms_version: string | null
  holder: { required: boolean | null; min_dog: number | null; block: number | null }
  land: { accept: LandSource[] | null; snapshot_block: number | null }
  licence: { tiers: LicenceTier[] | null; registry_version: string | null }
  campaign_wallet: { address: string | null }
  fees: { btc_reserve_sats: number | null; max_fee_sats_per_batch: number | null; max_fee_rate: number | null }
  selection: { criterion: string | null }
  /** auto_approve (063): a submissão limpa é aprovada na mesma transação */
  review: { contest_days: number | null; rules_url: string | null; auto_approve: boolean }
  /** mode (063): 'manual' = o admin paga e cola o txid (como os Drops); 'batch' = o lote em Runes da 055 */
  payout: { mode: PayoutMode; confirmations: number | null; postage_sats: number | null }
  presence: { dwell_s: number; fresh_s: number; max_speed_mps: number; max_gap_s: number }
  video: { min_coverage: number; max_rate: number; beat_max_s: number; resume_s: number; hidden_counts: boolean }
  social: { min_len: number; max_reports: number }
  /** x (063, 08/12): a conta do X conectada antes de entrar (um X por Citizen) e a idade mínima dela em dias */
  x: { required: boolean; min_age_days: number }
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const int = (v: unknown, min: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= min ? v : null)
const txt = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null)
const entre = (v: unknown, min: number, max: number, padrao: number): number => {
  const n = num(v)
  return n === null || n < min || n > max ? padrao : n
}
const lista = <T extends string>(v: unknown, validos: readonly T[]): T[] | null => {
  if (!Array.isArray(v) || v.length === 0) return null
  const out = [...new Set(v.filter((x): x is T => validos.includes(x as T)))]
  return out.length === v.length ? out : null
}
const data = (v: unknown): string | null => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null)

/** A configuração conferida. O que não foi decidido (ou veio fora da forma) fica null e aparece em `pendencias`. */
export function lerRegras(config: unknown): Rules {
  const c = obj(config)
  const [h, l, li, w, f, s, r, p, pr, v, so, xx] = ['holder', 'land', 'licence', 'campaign_wallet', 'fees', 'selection', 'review', 'payout', 'presence', 'video', 'social', 'x'].map((k) => obj(c[k]))
  return {
    starts_at: data(c.starts_at),
    ends_at: data(c.ends_at),
    terms_version: txt(c.terms_version, 40),
    holder: { required: typeof h!.required === 'boolean' ? h!.required : null, min_dog: int(h!.min_dog, 1), block: int(h!.block, 840000) },
    land: { accept: lista(l!.accept, ['mint', 'snapshot'] as const), snapshot_block: int(l!.snapshot_block, 840000) },
    licence: { tiers: lista(li!.tiers, ['personal', 'commercial', 'patron'] as const), registry_version: txt(li!.registry_version, 80) },
    campaign_wallet: { address: txt(w!.address, 90) },
    fees: { btc_reserve_sats: int(f!.btc_reserve_sats, 1), max_fee_sats_per_batch: int(f!.max_fee_sats_per_batch, 1), max_fee_rate: num(f!.max_fee_rate) },
    selection: { criterion: txt(s!.criterion, 60) },
    review: { contest_days: int(r!.contest_days, 0), rules_url: txt(r!.rules_url, 300), auto_approve: r!.auto_approve === true },
    payout: { mode: p!.mode === 'manual' ? 'manual' : 'batch', confirmations: int(p!.confirmations, 1), postage_sats: int(p!.postage_sats, 1) },
    presence: {
      dwell_s: entre(pr!.dwell_s, 1, 600, 8),
      fresh_s: entre(pr!.fresh_s, 5, 120, 20),
      max_speed_mps: entre(pr!.max_speed_mps, 5, 400, 95),
      max_gap_s: entre(pr!.max_gap_s, 5, 300, 30),
    },
    video: {
      min_coverage: entre(v!.min_coverage, 0.5, 1, 0.97),
      max_rate: entre(v!.max_rate, 1, 2, 1.05),
      beat_max_s: entre(v!.beat_max_s, 5, 60, 15),
      resume_s: entre(v!.resume_s, 60, 86400, 7200),
      hidden_counts: v!.hidden_counts === true,
    },
    social: { min_len: entre(so!.min_len, 1, 500, 20), max_reports: entre(so!.max_reports, 0, 50, 0) },
    x: { required: xx!.required === true, min_age_days: entre(xx!.min_age_days, 0, 3650, 0) },
  }
}

/**
 * O que AINDA falta decidir para a campanha abrir. A mesma lista de dogcity_citizen_rules_pending (055, refeita na 063), com
 * as missões de vídeo. No modo de pagamento 'manual' (063) os parâmetros do lote em Runes não se aplicam e as datas são
 * opcionais; o bloco do snapshot só é pedido se o terreno do registro selado conta.
 */
export function pendencias(rules: Rules, missoes: readonly MissionDef[] = []): string[] {
  const p: string[] = []
  const falta = (nome: string, v: unknown): void => {
    if (v === null || v === undefined) p.push(nome)
  }
  const manual = rules.payout.mode === 'manual'
  if (!manual) {
    falta('starts_at', rules.starts_at)
    falta('ends_at', rules.ends_at)
  }
  falta('terms_version', rules.terms_version)
  falta('holder.required', rules.holder.required)
  if (rules.holder.required === true) {
    falta('holder.min_dog', rules.holder.min_dog)
    falta('holder.block', rules.holder.block)
  }
  falta('land.accept', rules.land.accept)
  if (!manual || (rules.land.accept ?? []).includes('snapshot')) falta('land.snapshot_block', rules.land.snapshot_block)
  falta('licence.tiers', rules.licence.tiers)
  falta('selection.criterion', rules.selection.criterion)
  falta('review.contest_days', rules.review.contest_days)
  if (!manual) {
    falta('licence.registry_version', rules.licence.registry_version)
    falta('campaign_wallet.address', rules.campaign_wallet.address)
    falta('fees.btc_reserve_sats', rules.fees.btc_reserve_sats)
    falta('fees.max_fee_sats_per_batch', rules.fees.max_fee_sats_per_batch)
    falta('fees.max_fee_rate', rules.fees.max_fee_rate)
    falta('review.rules_url', rules.review.rules_url)
    falta('payout.confirmations', rules.payout.confirmations)
    falta('payout.postage_sats', rules.payout.postage_sats)
  }
  if (rules.starts_at && rules.ends_at && Date.parse(rules.ends_at) <= Date.parse(rules.starts_at)) p.push('ends_at.after_starts_at')
  for (const m of missoes) if (m.enabled && m.kind === 'video' && !(m.config.videos ?? []).length) p.push(`mission.${m.id}.videos`)
  return p.sort()
}

/** dentro da janela da campanha (com as duas datas decididas) */
export function naJanela(rules: Rules, agoraMs: number): boolean {
  // modo manual (063): sem starts_at vale desde que a campanha abriu; sem ends_at, até fechar
  if (rules.payout.mode === 'manual') {
    if (rules.starts_at && agoraMs < Date.parse(rules.starts_at)) return false
    return !(rules.ends_at && agoraMs >= Date.parse(rules.ends_at))
  }
  if (!rules.starts_at || !rules.ends_at) return false
  return agoraMs >= Date.parse(rules.starts_at) && agoraMs < Date.parse(rules.ends_at)
}

export function lerMissoes(v: unknown): MissionDef[] {
  if (!Array.isArray(v)) return []
  const out: MissionDef[] = []
  for (const bruto of v) {
    const m = obj(bruto)
    const c = obj(m.config)
    const z = obj(c.zone)
    const zone = num(z.x) !== null && num(z.z) !== null && num(z.r) !== null && (z.r as number) > 0 ? { x: z.x as number, z: z.z as number, r: z.r as number } : undefined
    const links: Record<string, string> = {}
    for (const [k, u] of Object.entries(obj(c.links))) if (/^[a-z0-9_]{1,24}$/.test(k) && typeof u === 'string' && /^https:\/\/[a-z0-9.-]+(\/[^\s]*)?$/i.test(u)) links[k] = u
    const videos: VideoDef[] = []
    if (Array.isArray(c.videos))
      for (const vb of c.videos) {
        const vd = obj(vb)
        if (typeof vd.id === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(vd.id) && int(vd.version, 1) && num(vd.duration_s) && (vd.duration_s as number) >= 1)
          videos.push({ id: vd.id, version: vd.version as number, duration_s: vd.duration_s as number })
      }
    if (typeof m.id !== 'string' || typeof m.kind !== 'string') continue
    out.push({
      id: m.id,
      ord: int(m.ord, 0) ?? 0,
      kind: m.kind as MissionKind,
      required: m.required !== false,
      enabled: m.enabled !== false,
      version: int(m.version, 1) ?? 1,
      config: { zone, links, videos, targets: Array.isArray(c.targets) ? c.targets.filter((t): t is string => typeof t === 'string') : [], place: txt(c.place, 24) ?? undefined },
    })
  }
  return out.sort((a, b) => a.ord - b.ord)
}

// ── presença ─────────────────────────────────────────────────────────────────────────────────────────────────────
// A cidade NÃO tem posição autoritativa: o multijogador (Supabase Realtime) só repassa a pose que cada cliente diz ter.
// O que o servidor consegue é conferir se o que o cliente informou é PLAUSÍVEL: relógio do servidor, velocidade entre
// amostras e permanência na zona. Um cliente adulterado ainda pode forjar um caminho plausível; o que isto barra é o
// pedido solto ("estou no Kraken") sem rastro, o teletransporte e a conclusão em dois lugares ao mesmo tempo.

/** uma amostra: x, z (m) e t (ms do RELÓGIO DO SERVIDOR) */
export type Amostra = [number, number, number]
export const TETO_RASTRO = 48
export const TETO_AMOSTRAS_PEDIDO = 12
const MUNDO_M = 6000

export interface PontoCliente {
  x: number
  z: number
  /** há quantos ms antes do envio a amostra foi tirada (>= 0). O relógio do cliente não vale como hora: só o intervalo */
  ago: number
}

export function lerPontos(v: unknown): PontoCliente[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > TETO_AMOSTRAS_PEDIDO) return null
  const out: PontoCliente[] = []
  for (const b of v) {
    const p = obj(b)
    const x = num(p.x)
    const z = num(p.z)
    const ago = num(p.ago)
    if (x === null || z === null || ago === null || Math.abs(x) > MUNDO_M || Math.abs(z) > MUNDO_M || ago < 0 || ago > 120_000) return null
    out.push({ x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, ago })
  }
  return out
}

/**
 * Junta as amostras novas ao rastro. A hora de cada uma é a do servidor menos o `ago` informado, nunca antes da última
 * amostra já guardada (o cliente não consegue "inventar passado"). Um trecho mais rápido que o teto conta como SALTO:
 * o rastro recomeça ali (a permanência na zona zera) e o salto fica contado para a revisão. Não é rejeição: a cidade tem
 * teletransporte legítimo (link de chegada, reboque do carro, elevador).
 */
export function juntarRastro(rastro: readonly Amostra[], novas: readonly PontoCliente[], agoraMs: number, r: Rules['presence']): { rastro: Amostra[]; saltos: number } {
  let out: Amostra[] = rastro.filter((a) => agoraMs - a[2] <= 10 * 60_000)
  let saltos = 0
  const ordenadas = [...novas].sort((a, b) => b.ago - a.ago)
  for (const p of ordenadas) {
    const ultima = out[out.length - 1]
    let t = agoraMs - p.ago
    if (ultima && t <= ultima[2]) t = ultima[2] + 1
    if (t > agoraMs) t = agoraMs
    if (ultima) {
      const dt = (t - ultima[2]) / 1000
      const d = Math.hypot(p.x - ultima[0], p.z - ultima[1])
      // 15 m de folga: amostras quase no mesmo instante não viram velocidade infinita
      if (d > r.max_speed_mps * Math.max(dt, 0.001) + 15) {
        saltos++
        out = []
      }
    }
    out.push([p.x, p.z, t])
  }
  if (out.length > TETO_RASTRO) out = out.slice(out.length - TETO_RASTRO)
  return { rastro: out, saltos }
}

export const naZona = (a: Amostra, z: Zone): boolean => Math.hypot(a[0] - z.x, a[1] - z.z) <= z.r

export type MotivoPresenca = 'no_trace' | 'stale' | 'outside' | 'short'
/**
 * O cidadão está NA ZONA agora, segundo o rastro? Pede: amostra recente (fresh_s), dentro da zona, e um trecho contínuo
 * dentro dela de pelo menos dwell_s, sem buraco maior que max_gap_s.
 */
export function presencaNaZona(rastro: readonly Amostra[], z: Zone, agoraMs: number, r: Rules['presence']): { ok: true; desdeMs: number } | { ok: false; why: MotivoPresenca } {
  const ultima = rastro[rastro.length - 1]
  if (!ultima) return { ok: false, why: 'no_trace' }
  if (agoraMs - ultima[2] > r.fresh_s * 1000) return { ok: false, why: 'stale' }
  if (!naZona(ultima, z)) return { ok: false, why: 'outside' }
  let desde = ultima[2]
  for (let i = rastro.length - 2; i >= 0; i--) {
    const a = rastro[i]!
    if (!naZona(a, z) || desde - a[2] > r.max_gap_s * 1000) break
    desde = a[2]
  }
  if (ultima[2] - desde < r.dwell_s * 1000) return { ok: false, why: 'short' }
  return { ok: true, desdeMs: desde }
}

// ── vídeo ────────────────────────────────────────────────────────────────────────────────────────────────────────
// O que se comprova: sinais de reprodução (trechos do vídeo tocados, medidos contra o relógio do servidor, com o cidadão
// na zona). NÃO se comprova atenção humana. Regras documentadas:
//   - só conta trecho tocado de verdade: pausa, espera de rede (buffering) e trecho pulado não entram;
//   - cada batida credita no máximo o tempo que passou NO SERVIDOR desde a anterior (vezes max_rate, mais uma folga);
//   - trecho repetido não conta duas vezes (união de intervalos);
//   - aba oculta não conta (hidden_counts = false): o navegador segura os temporizadores e o vídeo de uma aba escondida;
//   - velocidade acima de max_rate não conta;
//   - fora da zona não conta; ao voltar, a contagem continua de onde parou;
//   - a sessão sobrevive a queda de conexão por resume_s; `ended` do player não vale nada sozinho.

export type Intervalo = [number, number]
export const FOLGA_BATIDA_MS = 750
export const TETO_TRECHOS = 6

/** união de intervalos (ms), ordenada e sem sobreposição */
export function unir(base: readonly Intervalo[], novos: readonly Intervalo[]): Intervalo[] {
  const todos = [...base, ...novos].filter((i) => i[1] > i[0]).sort((a, b) => a[0] - b[0])
  const out: Intervalo[] = []
  for (const [de, ate] of todos) {
    const u = out[out.length - 1]
    if (u && de <= u[1]) u[1] = Math.max(u[1], ate)
    else out.push([de, ate])
  }
  return out
}
export const coberto = (i: readonly Intervalo[]): number => i.reduce((s, [de, ate]) => s + (ate - de), 0)

export function lerTrechos(v: unknown, duracaoMs: number): Intervalo[] | null {
  if (!Array.isArray(v) || v.length > TETO_TRECHOS) return null
  const out: Intervalo[] = []
  for (const b of v) {
    if (!Array.isArray(b) || b.length !== 2) return null
    const de = num(b[0])
    const ate = num(b[1])
    if (de === null || ate === null || de < 0 || ate <= de) return null
    // meio segundo de tolerância no fim: o currentTime final passa um pouco da duração declarada
    if (ate > duracaoMs + 500) return null
    out.push([Math.round(de), Math.min(Math.round(ate), duracaoMs)])
  }
  return out
}

export interface Batida {
  trechos: Intervalo[]
  rate: number
  hidden: boolean
}
export type SinalVideo = 'hidden' | 'rate' | 'out_of_zone' | 'overclaim'

/**
 * Credita uma batida. `decorridoMs` é o tempo do SERVIDOR desde a batida anterior. Devolve os intervalos unidos e o
 * sinal (se algum) do porquê de nada, ou de só parte, ter contado.
 */
export function creditarBatida(
  assistido: readonly Intervalo[],
  b: Batida,
  decorridoMs: number,
  naZonaAgora: boolean,
  r: Rules['video'],
): { assistido: Intervalo[]; creditadoMs: number; sinal: SinalVideo | null } {
  const nada = (sinal: SinalVideo) => ({ assistido: unir(assistido, []), creditadoMs: 0, sinal })
  if (b.hidden && !r.hidden_counts) return nada('hidden')
  if (!(b.rate > 0) || b.rate > r.max_rate) return nada('rate')
  if (!naZonaAgora) return nada('out_of_zone')
  const teto = Math.max(0, Math.min(decorridoMs * r.max_rate + FOLGA_BATIDA_MS, r.beat_max_s * 1000))
  let resta = teto
  const aceitos: Intervalo[] = []
  let cortou = false
  for (const [de, ate] of b.trechos) {
    const tam = ate - de
    if (resta <= 0) {
      cortou = true
      break
    }
    if (tam > resta) {
      aceitos.push([de, de + Math.floor(resta)])
      resta = 0
      cortou = true
    } else {
      aceitos.push([de, ate])
      resta -= tam
    }
  }
  const antes = coberto(assistido)
  const novo = unir(assistido, aceitos)
  return { assistido: novo, creditadoMs: coberto(novo) - antes, sinal: cortou ? 'overclaim' : null }
}

export const videoCompleto = (assistidoMs: number, duracaoMs: number, r: Rules['video']): boolean => duracaoMs > 0 && assistidoMs / duracaoMs >= r.min_coverage

// ── a prova de controle do endereço de recebimento ───────────────────────────────────────────────────────────────
export const PROVA_TTL_S = 300
export const PROVA_TETO_HORA = 8

// Mainnet: bech32/bech32m (bc1...) ou base58 (1..., 3...). A posse é provada por assinatura, o que já exclui endereço de
// depósito de corretora (ninguém assina por ele).
const RE_BECH32 = /^bc1[ac-hj-np-z02-9]{11,87}$/
const RE_BASE58 = /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/
/** bech32 em minúsculas (a carteira pode devolver em maiúsculas), base58 intacto; null = não é endereço de mainnet */
export function normalizarEndereco(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const a = v.trim()
  const baixo = a.toLowerCase()
  if (RE_BECH32.test(baixo)) return baixo
  return RE_BASE58.test(a) ? a : null
}

export interface DadosProva {
  dominio: string
  endereco: string
  cidadao: string
  campanha: string
  rune: string
  nonce: string
  emitidaEm: string
  expiraEm: string
}

/**
 * O texto que a carteira mostra e assina. É TELA (inglês): domínio, finalidade, nonce de uso único e validade. O servidor
 * guarda esta string e confere a assinatura contra ela; o nonce some no primeiro uso.
 */
export function mensagemDeProva(d: DadosProva): string {
  return [
    'DOG CITY · DOG Citizen',
    '',
    `Sign to prove you control this address and choose it to RECEIVE ${d.rune} (Runes).`,
    'It is free, it moves no coins and it grants no spending permission.',
    'Nobody from DOG CITY will ever ask for your seed phrase or for a deposit.',
    '',
    `URI: https://${d.dominio}`,
    'Purpose: runes-receive-address',
    `Campaign: ${d.campanha}`,
    `Citizen: ${d.cidadao}`,
    `Address: ${d.endereco}`,
    `Nonce: ${d.nonce}`,
    `Issued: ${d.emitidaEm}`,
    `Expires: ${d.expiraEm}`,
  ].join('\n')
}

/** o endereço na tela: nunca inteiro fora do painel de admin e do próprio dono */
export const abreviar = (a: string): string => (a.length <= 16 ? a : `${a.slice(0, 8)}…${a.slice(-6)}`)

// ── o que a tela diz em cada estado ──────────────────────────────────────────────────────────────────────────────
export type Etapa =
  | 'not_enrolled' // ainda não entrou no programa
  | 'in_progress' // faltam missões, endereço ou ativos
  | 'ready' // tudo feito: o botão "Request verification"
  | 'in_review' // vaga reservada, em revisão
  | 'waitlist' // qualificado, sem vaga: lista de espera na sua posição
  | 'awaiting_distribution' // aprovado: "Awaiting distribution"
  | 'sent' // transmitida: "Transaction sent, awaiting confirmation"
  | 'received' // confirmada na rede E conferida pelo indexador: "10,000 DOG received"
  | 'manual_review' // pagamento em revisão manual
  | 'rejected'

/**
 * A etapa do cidadão. "received" só existe com a alocação em 'confirmed', que o serviço privado só grava depois das
 * confirmações pedidas E da conferência do indexador (ord) da saída de cada destinatário. Um txid sozinho nunca é "recebido".
 */
export function etapaDe(e: { state: string; allocation: { state: string } | null } | null, pronto: boolean): Etapa {
  if (!e) return 'not_enrolled'
  if (e.state === 'rejected') return 'rejected'
  if (e.state === 'waitlisted') return 'waitlist'
  const a = e.allocation?.state
  if (!a) return pronto ? 'ready' : 'in_progress'
  if (a === 'rejected') return 'rejected'
  if (a === 'reserved' || a === 'reviewed') return 'in_review'
  if (a === 'confirmed') return 'received'
  if (a === 'broadcast') return 'sent'
  if (a === 'manual_review') return 'manual_review'
  return 'awaiting_distribution'
}
