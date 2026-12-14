// ═══════════════════════════════════════════════════════════════════════════
// DROP PAGO (14/12/2026, fundador: "boto a TX, sinalizo como pago e o resto acontece sozinho").
//
// O fundador paga o drop fora daqui (a carteira dele assina e transmite) e cola o txid no botão Pago da caixaforte.
// Esta peça faz o resto, nesta ordem:
//   1. confere a transação num explorador público: o runestone manda pelo menos o prêmio, em DOG (840000:3), para a
//      saída cujo script é a carteira do ganhador. Sem runestone, cenotaph, campo além do ponteiro ou edict de DOG com
//      quantidade 0 ("todo o saldo", que não dá para medir) recusam;
//   2. marca o drop como pago (paid_txid, paid_at), só se ele ainda não estava pago;
//   3. abre a issue `drop-pago` no dogcity-mundo, atribuída ao fundador, que o Grok Bot responde no X.
//
// Uma transação pode pagar vários drops (uma saída por ganhador; a mesma carteira em dois drops precisa da soma).
// Repetir o pedido com o mesmo txid é seguro: não marca de novo e só abre a issue que ainda faltar (o clique duplo, a
// issue que falhou na primeira vez). Drop já pago com OUTRO txid recusa: corrigir é à mão, com o motivo.
//
// O que NÃO é conferido: o saldo de DOG das entradas. O explorador não indexa Runes, e a transação na fila ainda nem
// chegou a um indexador. A conferência protege contra o erro de colar (txid errado, drop errado), não contra quem tem
// a chave de gravar: essa pessoa é o próprio fundador.
// ═══════════════════════════════════════════════════════════════════════════
import { deHex, hex, scriptDoEndereco, tipoDoScript } from '@/lib/citizen/payout/bitcoin'
import { decifrar, idTexto } from '@/lib/citizen/payout/runestone'
import { carteiraCurta } from './service'
import type { ClaimRow, DropStore } from './store'

export const RUNE_DOG = '840000:3'
export const DOG_DIVISIBILIDADE = 5
/** quantos drops um pedido marca de uma vez (uma transação que paga vários ganhadores) */
export const SLOTS_MAX = 4
/** o cartão do drop promete o pagamento em 24 h */
export const PRAZO_MS = 24 * 60 * 60 * 1000
export const EXPLORADOR_TX = 'https://dogcity.space/tx/bitcoin/'

const RE_SLOT = /^\d{4}-\d{2}-\d{2}-(noon|midnight)$/
const RE_TXID = /^[0-9a-f]{64}$/
const RE_POST = /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/[A-Za-z0-9_]{1,15}\/status\/\d{1,25}$/

// ── o pedido ────────────────────────────────────────────────────────────────

export interface PedidoPago {
  slots: string[]
  txid: string
  /** o post do X a responder, quando o fundador souber */
  postAlvo: string | null
}

export type LeituraPedido = { ok: true; pedido: PedidoPago } | { ok: false; why: 'invalid'; campo: 'corpo' | 'slots' | 'txid' | 'post_alvo' }

/** `{ slot }` ou `{ slots: [...] }`, `txid` e o opcional `post_alvo` (ou `postAlvo`) */
export function lerPedidoPago(corpo: unknown): LeituraPedido {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return { ok: false, why: 'invalid', campo: 'corpo' }
  const c = corpo as Record<string, unknown>
  const brutos = Array.isArray(c.slots) ? c.slots : typeof c.slot === 'string' ? [c.slot] : null
  if (!brutos || brutos.length === 0 || brutos.length > SLOTS_MAX) return { ok: false, why: 'invalid', campo: 'slots' }
  const slots: string[] = []
  for (const s of brutos) {
    if (typeof s !== 'string' || !RE_SLOT.test(s.trim())) return { ok: false, why: 'invalid', campo: 'slots' }
    if (!slots.includes(s.trim())) slots.push(s.trim())
  }
  const txid = typeof c.txid === 'string' ? c.txid.trim().toLowerCase() : ''
  if (!RE_TXID.test(txid)) return { ok: false, why: 'invalid', campo: 'txid' }
  const bruto = c.post_alvo ?? c.postAlvo
  let postAlvo: string | null = null
  if (bruto !== undefined && bruto !== null && bruto !== '') {
    if (typeof bruto !== 'string') return { ok: false, why: 'invalid', campo: 'post_alvo' }
    const semConsulta = bruto.trim().split(/[?#]/)[0]!
    if (!RE_POST.test(semConsulta)) return { ok: false, why: 'invalid', campo: 'post_alvo' }
    postAlvo = semConsulta
  }
  return { ok: true, pedido: { slots, txid, postAlvo } }
}

// ── a transação, como o explorador (API Esplora) devolve ────────────────────

export interface TxEsplora {
  txid: string
  vout: Array<{ scriptpubkey: string; value: number }>
  status: { confirmed: boolean; block_height?: number; block_time?: number }
}

/** lê com desconfiança: forma inesperada vira null (a rota trata como explorador fora) */
export function txEsploraDe(v: unknown, txid: string): TxEsplora | null {
  if (!v || typeof v !== 'object') return null
  const t = v as Record<string, unknown>
  if (t.txid !== txid || !Array.isArray(t.vout) || !t.status || typeof t.status !== 'object') return null
  const vout: TxEsplora['vout'] = []
  for (const o of t.vout as unknown[]) {
    const s = (o as Record<string, unknown> | null)?.scriptpubkey
    const valor = (o as Record<string, unknown> | null)?.value
    if (typeof s !== 'string' || !/^([0-9a-f]{2})*$/.test(s) || typeof valor !== 'number') return null
    vout.push({ scriptpubkey: s, value: valor })
  }
  const st = t.status as Record<string, unknown>
  if (typeof st.confirmed !== 'boolean') return null
  return {
    txid,
    vout,
    status: {
      confirmed: st.confirmed,
      ...(typeof st.block_height === 'number' ? { block_height: st.block_height } : {}),
      ...(typeof st.block_time === 'number' ? { block_time: st.block_time } : {}),
    },
  }
}

// ── a conferência ───────────────────────────────────────────────────────────

export interface AlvoPago {
  slot: string
  wallet: string
  /** o prêmio em DOG inteiros (10.000) */
  amount: number
}

export interface ConferenciaPago {
  ok: boolean
  erros: string[]
  /** por carteira: as unidades de DOG que os edicts mandam para ela e as que os drops pedem (em texto, para o JSON) */
  porCarteira: Array<{ wallet: string; slots: string[]; recebe: string; pede: string }>
}

export function conferirTransacao(tx: TxEsplora, alvos: readonly AlvoPago[]): ConferenciaPago {
  const erros: string[] = []
  const scripts = tx.vout.map((o) => deHex(o.scriptpubkey))
  const d = decifrar(scripts)
  const porCarteira: ConferenciaPago['porCarteira'] = []
  if (d.tipo === 'nenhum') erros.push('a transação não tem runestone: não transfere DOG')
  else if (d.tipo === 'cenotaph') erros.push(`o runestone é inválido (cenotaph: ${d.motivo}): os DOG seriam queimados`)
  else if (d.camposExtras?.length) erros.push(`o runestone tem campos além do ponteiro (${d.camposExtras.join(', ')}): não é uma transferência simples`)
  const edicts = d.tipo === 'runestone' ? d.edicts.filter((e) => idTexto(e.id) === RUNE_DOG) : []
  if (d.tipo === 'runestone' && !d.camposExtras?.length) {
    if (edicts.length === 0) erros.push('o runestone não manda DOG (840000:3) para ninguém')
    if (edicts.some((e) => e.amount === 0n)) erros.push('um edict de DOG manda "todo o saldo" (quantidade 0): não dá para conferir o valor')
  }
  const naoRetorno = scripts.map((s, i) => (tipoDoScript(s) === 'op_return' ? -1 : i)).filter((i) => i >= 0)
  const unidade = 10n ** BigInt(DOG_DIVISIBILIDADE)
  const grupos = new Map<string, AlvoPago[]>()
  for (const a of alvos) grupos.set(a.wallet, [...(grupos.get(a.wallet) ?? []), a])
  for (const [wallet, lista] of grupos) {
    const pede = lista.reduce((s, a) => s + BigInt(a.amount) * unidade, 0n)
    const script = scriptDoEndereco(wallet, 'mainnet')
    let recebe = 0n
    if (!script) erros.push(`a carteira do ganhador (${carteiraCurta(wallet)}) não é um endereço da mainnet`)
    else {
      const minhas = new Set(scripts.map((s, i) => (hex(s) === hex(script) ? i : -1)).filter((i) => i >= 0))
      for (const e of edicts) {
        if (e.output === scripts.length) recebe += e.amount * BigInt(naoRetorno.filter((i) => minhas.has(i)).length)
        else if (minhas.has(e.output)) recebe += e.amount
      }
      if (minhas.size === 0) erros.push(`nenhuma saída da transação vai para a carteira do ganhador (${carteiraCurta(wallet)})`)
      else if (recebe < pede) erros.push(`a carteira ${carteiraCurta(wallet)} recebe ${dogTexto(recebe)} DOG; o drop pede ${dogTexto(pede)}`)
    }
    porCarteira.push({ wallet, slots: lista.map((a) => a.slot), recebe: recebe.toString(), pede: pede.toString() })
  }
  return { ok: erros.length === 0, erros, porCarteira }
}

const dogTexto = (unidades: bigint): string => {
  const u = 10n ** BigInt(DOG_DIVISIBILIDADE)
  const inteiro = (unidades / u).toLocaleString('en-US')
  const resto = unidades % u
  return resto === 0n ? inteiro : `${inteiro}.${resto.toString().padStart(DOG_DIVISIBILIDADE, '0').replace(/0+$/, '')}`
}

// ── a issue do Grok ─────────────────────────────────────────────────────────

export interface DadosIssue {
  slot: string
  kind: 'noon' | 'midnight'
  /** o nome no jogo, sem @; sem handle, a carteira curta */
  ganhador: string
  /** o @ do X vinculado e verificado; ainda não existe o vínculo, então vazio */
  xVerificado: string | null
  amount: number
  txid: string
  atrasado: boolean
  postAlvo: string | null
}

export const semArroba = (h: string): string => h.trim().replace(/^@+/, '')

export function tituloIssue(d: DadosIssue): string {
  return `Drop pago: ${d.slot.slice(0, 10)} ${d.kind} · ${d.ganhador} · ${d.amount.toLocaleString('en-US')} $DOG`
}

/** o bloco que o Grok lê: uma linha por campo, sempre na mesma ordem (combinado com o fundador em 14/12) */
export function corpoIssue(d: DadosIssue): string {
  return [
    'Drop pago, conferido pelo servidor do DogData (botão Pago da caixaforte). Grok Bot: responder no X pelo modelo combinado.',
    '',
    '```',
    `slot: ${d.slot}`,
    `turno: ${d.kind}`,
    `ganhador_jogo: ${d.ganhador}`,
    `x_verificado: ${d.xVerificado ?? ''}`,
    `valor: ${d.amount}`,
    `txid: ${d.txid}`,
    `link: ${EXPLORADOR_TX}${d.txid}`,
    `atrasado: ${d.atrasado ? 'sim' : 'não'}`,
    `post_alvo: ${d.postAlvo ?? ''}`,
    '```',
    '',
  ].join('\n')
}

/** a issue de um slot, achada pelo corpo (a linha `slot:` é única por drop) */
export const issueEhDoSlot = (corpo: string | null | undefined, slot: string): boolean =>
  typeof corpo === 'string' && corpo.split('\n').some((l) => l.trim() === `slot: ${slot}`)

// ── o serviço ───────────────────────────────────────────────────────────────

export interface GithubDropPago {
  /** sem o token, a marcação acontece e a issue volta `github_unconfigured` */
  configurado: boolean
  /** o link da issue que já existe para o slot, ou null */
  issueDoSlot(slot: string): Promise<string | null>
  /** abre a issue (labels grok-bot e drop-pago, atribuída ao fundador) e devolve o link */
  abrir(titulo: string, corpo: string): Promise<string>
}

export interface DepsPago {
  store: Pick<DropStore, 'claimOf' | 'handlesOf' | 'markPaid'>
  /** a transação no explorador; null = nenhum explorador conhece o txid; lança = explorador fora do ar */
  tx(txid: string): Promise<TxEsplora | null>
  github: GithubDropPago
  agora(): number
}

export type IssueResultado = { ok: true; url: string; nova: boolean } | { ok: false; why: 'github_unconfigured' | 'github_failed' }

export interface RespostaPago {
  status: number
  body: Record<string, unknown>
}

export async function marcarDropPago(d: DepsPago, corpo: unknown): Promise<RespostaPago> {
  const lido = lerPedidoPago(corpo)
  if (!lido.ok) return { status: 400, body: { ok: false, why: 'invalid', campo: lido.campo } }
  const { slots, txid, postAlvo } = lido.pedido

  let claims: ClaimRow[]
  try {
    const lidos = await Promise.all(slots.map((s) => d.store.claimOf(s)))
    const falta = slots.find((_, i) => !lidos[i])
    if (falta) return { status: 404, body: { ok: false, why: 'not_found', slot: falta } }
    claims = lidos as ClaimRow[]
  } catch {
    return { status: 503, body: { ok: false, why: 'db_unavailable' } }
  }
  const outro = claims.find((c) => c.paidTxid && c.paidTxid !== txid)
  if (outro) return { status: 409, body: { ok: false, why: 'already_paid', slot: outro.slot, paidTxid: outro.paidTxid } }

  let tx: TxEsplora | null
  try {
    tx = await d.tx(txid)
  } catch {
    return { status: 502, body: { ok: false, why: 'explorer_unavailable' } }
  }
  if (!tx) return { status: 422, body: { ok: false, why: 'tx_not_found' } }
  const conf = conferirTransacao(tx, claims.map((c) => ({ slot: c.slot, wallet: c.wallet, amount: c.amount })))
  if (!conf.ok) return { status: 422, body: { ok: false, why: 'tx_mismatch', erros: conf.erros, porCarteira: conf.porCarteira } }

  const confirmado = tx.status.confirmed
  const pagoEm = confirmado && tx.status.block_time ? tx.status.block_time * 1000 : d.agora()
  let handles = new Map<string, string>()
  try {
    handles = await d.store.handlesOf(claims.map((c) => c.wallet))
  } catch {
    // sem os nomes a issue sai com a carteira curta; a marcação não depende disso
  }

  const drops: Array<Record<string, unknown>> = []
  for (const c of claims) {
    let marcado: 'agora' | 'ja'
    if (c.paidTxid === txid) marcado = 'ja'
    else {
      try {
        if (await d.store.markPaid(c.slot, txid, pagoEm)) marcado = 'agora'
        else {
          const depois = await d.store.claimOf(c.slot)
          if (depois?.paidTxid !== txid) {
            return { status: 409, body: { ok: false, why: 'already_paid', slot: c.slot, paidTxid: depois?.paidTxid ?? null, drops } }
          }
          marcado = 'ja'
        }
      } catch {
        return { status: 503, body: { ok: false, why: 'db_unavailable', slot: c.slot, drops } }
      }
    }
    const handle = handles.get(c.wallet)
    const dados: DadosIssue = {
      slot: c.slot,
      kind: c.kind,
      ganhador: handle ? semArroba(handle) : carteiraCurta(c.wallet),
      xVerificado: null,
      amount: c.amount,
      txid,
      atrasado: pagoEm - c.at > PRAZO_MS,
      postAlvo,
    }
    let issue: IssueResultado
    if (!d.github.configurado) issue = { ok: false, why: 'github_unconfigured' }
    else {
      try {
        const existe = await d.github.issueDoSlot(c.slot)
        issue = existe ? { ok: true, url: existe, nova: false } : { ok: true, url: await d.github.abrir(tituloIssue(dados), corpoIssue(dados)), nova: true }
      } catch {
        issue = { ok: false, why: 'github_failed' }
      }
    }
    drops.push({ slot: c.slot, ganhador: dados.ganhador, amount: c.amount, atrasado: dados.atrasado, marcado, issue })
  }
  return {
    status: 200,
    body: { ok: true, txid, link: `${EXPLORADOR_TX}${txid}`, confirmado, bloco: tx.status.block_height ?? null, pagoEm: new Date(pagoEm).toISOString(), drops },
  }
}
