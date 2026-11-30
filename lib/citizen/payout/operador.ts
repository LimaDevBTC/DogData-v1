// DOG Citizen, pagamento: o OPERADOR. Os quatro passos do serviço privado, cada um uma função que pode ser repetida sem
// criar um segundo pagamento:
//   preparar           lê as alocações aprovadas, confere node e indexador, monta e VERIFICA o lote, trava os UTXOs e grava
//                      o manifesto. Não assina e não transmite. O resultado vai para a aprovação do admin (hash do manifesto).
//   registrarAssinada  recebe a transação assinada pela carteira do operador, confere que é a aprovada (mesmo txid) e que os
//                      fatos não mudaram, testa a aceitação no node e GRAVA a transação antes de qualquer envio.
//   transmitir         grava 'broadcast_pending', envia, grava 'broadcast'. Se a resposta se perder, pergunta ao node pela
//                      MESMA transação; reenviar é sempre o mesmo hex. Em mainnet só com MAINNET_PAYOUTS_ENABLED.
//   monitorar          mempool, confirmações, reorganização, conflito, despejo e a conferência final no indexador. Só então
//                      'confirmed'. Qualquer dúvida para o lote em revisão manual, sem liberar vaga nem abrir outro pagamento.
//
// Este módulo não tem chave privada nem assina nada.
import { deHex, hex, lerTx, txDaPsbt, type Rede } from './bitcoin'
import { hashManifesto, montarLote, outpoint, RecusaLote, type Destinatario, type LoteMontado, type Manifesto, type UtxoFato } from './lote'
import { conferirSaude, type Indexador, type NoBitcoin, type Saude } from './node'
import { conferirAssinada, verificarLote, type Conferencia } from './verificar'
import { lerRegras, type Rules } from '../rules'
import type { Rpc } from '../service'

export interface OperadorDeps {
  rpc: Rpc
  no: NoBitcoin
  ord: Indexador
  campanha: string
  rede: Rede
  /** MAINNET_PAYOUTS_ENABLED */
  mainnetPayouts: boolean
  agora(): number
  /** blocos que o indexador pode estar atrás do node (padrão 0: os dois na mesma altura) */
  maxAtrasoOrd?: number
  /** alvo de confirmação para a estimativa de taxa do node, em blocos (padrão 6) */
  alvoTaxaBlocos?: number
  /** grava um arquivo local (manifesto, PSBT, transação assinada) ANTES de seguir; padrão: nada */
  guardar?(nome: string, conteudo: string): Promise<void>
  ator?: string
}

export class Parada extends Error {
  constructor(
    readonly motivo: string,
    readonly detalhes: string[] = [],
  ) {
    super(detalhes.length ? `${motivo}: ${detalhes.join(' | ')}` : motivo)
  }
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const ator = (d: OperadorDeps): string => d.ator ?? 'payout-service'

interface Campanha {
  id: string
  rune_id: string
  rune_name: string
  reward_dog: number
  state: string
}
async function ler(d: OperadorDeps): Promise<{ campanha: Campanha; regras: Rules }> {
  const s = obj(await d.rpc('dogcity_citizen_setup', { p_campaign: d.campanha }))
  if (!s.campaign) throw new Parada('campaign_not_found')
  return { campanha: s.campaign as Campanha, regras: lerRegras(s.rules) }
}

/** os parâmetros de pagamento que TÊM de estar aprovados nas regras: sem eles nada é montado */
function politicaAprovada(r: Rules): { carteira: string; postagem: number; maxTaxaSats: number; maxTaxaSatVb: number; confirmacoes: number } {
  const falta: string[] = []
  if (!r.campaign_wallet.address) falta.push('campaign_wallet.address')
  if (!r.payout.postage_sats) falta.push('payout.postage_sats')
  if (!r.payout.confirmations) falta.push('payout.confirmations')
  if (!r.fees.max_fee_sats_per_batch) falta.push('fees.max_fee_sats_per_batch')
  if (!r.fees.max_fee_rate) falta.push('fees.max_fee_rate')
  if (falta.length) throw new Parada('pending_decisions', falta)
  return { carteira: r.campaign_wallet.address!, postagem: r.payout.postage_sats!, maxTaxaSats: r.fees.max_fee_sats_per_batch!, maxTaxaSatVb: r.fees.max_fee_rate!, confirmacoes: r.payout.confirmations! }
}

export async function saude(d: OperadorDeps): Promise<Saude> {
  const s = await conferirSaude(d.no, d.ord, d.rede, d.maxAtrasoOrd ?? 0, d.agora())
  await d.rpc('dogcity_citizen_health_set', { p_report: s }).catch(() => undefined)
  return s
}
async function exigirSaude(d: OperadorDeps): Promise<Saude> {
  const s = await saude(d)
  if (!s.ok) throw new Parada('node_or_indexer_unhealthy', s.problemas)
  return s
}

/** A Rune da campanha, CONFIRMADA pelo indexador: id, nome e divisibilidade. Sem isso nenhuma transação é construída. */
async function runeConfirmada(d: OperadorDeps, c: Campanha): Promise<{ id: string; name: string; divisibility: number }> {
  const r = await d.ord.rune(c.rune_id)
  if (!r) throw new Parada('rune_not_indexed', [c.rune_id])
  if (r.id !== c.rune_id) throw new Parada('rune_id_mismatch', [`indexador ${r.id}`, `campanha ${c.rune_id}`])
  if (r.nome !== c.rune_name) throw new Parada('rune_name_mismatch', [`indexador ${r.nome}`, `campanha ${c.rune_name}`])
  return { id: r.id, name: r.nome, divisibility: r.divisibility }
}

/** Junta o que o node diz (valor, script, confirmações) com o que o indexador diz (Runes, inscrições) de cada outpoint. */
async function fatos(d: OperadorDeps, saidas: Array<{ txid: string; vout: number; sats: bigint; script: string; confirmacoes: number }>, rune: { id: string; name: string }): Promise<UtxoFato[]> {
  const doOrd = await d.ord.saidas(saidas.map(outpoint))
  const out: UtxoFato[] = []
  for (const s of saidas) {
    const o = doOrd.get(outpoint(s))
    // outpoint que o indexador ainda não conhece (ou já dá como gasto) não é selecionável nem conferível
    if (!o || o.gasto) continue
    const runes: Record<string, bigint> = {}
    for (const [nome, q] of Object.entries(o.runes)) runes[nome === rune.name ? rune.id : `outra:${nome}`] = q
    out.push({ ...s, runes, inscricoes: o.inscricoes })
  }
  return out
}

export interface Saldo {
  carteira: string
  rune: { id: string; name: string; divisibility: number }
  /** unidades da Rune em UTXOs CONFIRMADOS e limpos (sem inscrição, sem outra Rune) */
  rune_units: string
  rune_dog: string
  /** sats em UTXOs confirmados sem Rune e sem inscrição: a reserva de taxas e postagem */
  btc_limpo_sats: string
  utxos: number
  utxos_fora: number
  travados: string[]
}

export async function saldo(d: OperadorDeps): Promise<Saldo> {
  const { campanha, regras } = await ler(d)
  if (!regras.campaign_wallet.address) throw new Parada('pending_decisions', ['campaign_wallet.address'])
  await exigirSaude(d)
  const rune = await runeConfirmada(d, campanha)
  const doNode = await d.no.utxosDoEndereco(regras.campaign_wallet.address)
  const f = await fatos(d, doNode, rune)
  const confirmados = f.filter((u) => u.confirmacoes >= 1 && u.inscricoes.length === 0)
  const deRune = confirmados.filter((u) => Object.keys(u.runes).length === 1 && (u.runes[rune.id] ?? 0n) > 0n)
  const limpos = confirmados.filter((u) => Object.keys(u.runes).length === 0)
  const total = deRune.reduce((s, u) => s + u.runes[rune.id]!, 0n)
  const travados = (await d.rpc('dogcity_citizen_utxo_locked', { p_outpoints: f.map(outpoint) })) as string[]
  return {
    carteira: regras.campaign_wallet.address,
    rune,
    rune_units: total.toString(),
    rune_dog: (total / 10n ** BigInt(rune.divisibility)).toString(),
    btc_limpo_sats: limpos.reduce((s, u) => s + u.sats, 0n).toString(),
    utxos: f.length,
    utxos_fora: doNode.length - deRune.length - limpos.length,
    travados: Array.isArray(travados) ? travados : [],
  }
}

export interface Preparado {
  lote: string
  hash: string
  txid: string
  manifesto: Manifesto
  psbt: string
  conferencia: Conferencia
}

/** Monta, verifica e grava um lote com as alocações aprovadas (até `limite`). NÃO assina e NÃO transmite. */
export async function preparar(d: OperadorDeps, limite = 100): Promise<Preparado> {
  const { campanha, regras } = await ler(d)
  const pol = politicaAprovada(regras)
  const s = await exigirSaude(d)
  const rune = await runeConfirmada(d, campanha)
  const aprovadas = (await d.rpc('dogcity_citizen_approved', { p_campaign: campanha.id, p_limit: limite })) as Array<{ allocation: string; address: string; amount_dog: number }>
  if (!Array.isArray(aprovadas) || aprovadas.length === 0) throw new Parada('nothing_approved')
  if (aprovadas.some((a) => a.amount_dog !== campanha.reward_dog)) throw new Parada('amount_mismatch')
  const destinatarios: Destinatario[] = aprovadas.map((a) => ({ allocation: a.allocation, address: a.address }))

  const f = await fatos(d, await d.no.utxosDoEndereco(pol.carteira), rune)
  const travados = new Set((await d.rpc('dogcity_citizen_utxo_locked', { p_outpoints: f.map(outpoint) })) as string[])
  // a taxa vem da estimativa do NODE, nunca de um número fixo; acima do teto aprovado, o lote para e o custo é apresentado
  const taxa = await d.no.taxaEstimada(d.alvoTaxaBlocos ?? 6)
  if (taxa === null) throw new Parada('fee_estimate_unavailable')
  if (taxa > pol.maxTaxaSatVb) throw new Parada('fee_rate_above_limit', [`estimada ${taxa} sat/vB`, `limite aprovado ${pol.maxTaxaSatVb} sat/vB`])

  let l: LoteMontado
  try {
    l = montarLote({
      campanha: campanha.id,
      rede: d.rede,
      rune,
      amountDog: BigInt(campanha.reward_dog),
      destinatarios,
      utxos: f,
      travados,
      enderecoTroco: pol.carteira,
      postagemSats: pol.postagem,
      taxaSatVb: taxa,
      maxTaxaSats: pol.maxTaxaSats,
      maxTaxaSatVb: pol.maxTaxaSatVb,
      minConfirmacoes: 1,
      node: { altura: s.node!.blocks, hash: s.node!.hash, alturaOrd: s.ord!.altura },
      criadoEm: new Date(d.agora()).toISOString(),
    })
  } catch (e) {
    if (e instanceof RecusaLote) throw new Parada(e.motivo, [e.message])
    throw e
  }
  // verificação independente ANTES de gravar: a partir dos bytes da PSBT, não do que o construtor quis fazer
  const conferencia = verificarLote(
    txDaPsbt(l.psbt),
    {
      rede: d.rede,
      runeEsperada: campanha.rune_id,
      runeIndexada: { id: rune.id, divisibility: rune.divisibility },
      divisibilidade: l.manifesto.rune.divisibility,
      amountDog: BigInt(campanha.reward_dog),
      destinatarios,
      enderecoTroco: pol.carteira,
      postagemSats: pol.postagem,
      maxTaxaSats: pol.maxTaxaSats,
      maxTaxaSatVb: pol.maxTaxaSatVb,
      vsize: l.manifesto.fee.vsize_estimate,
    },
    new Map(f.map((u) => [outpoint(u), u])),
  )
  if (!conferencia.ok) throw new Parada('verification_failed', conferencia.erros)

  await d.guardar?.(`lote-${l.hash.slice(0, 16)}-manifesto.json`, JSON.stringify(l.manifesto, null, 2))
  await d.guardar?.(`lote-${l.hash.slice(0, 16)}.psbt`, l.psbt)
  const r = obj(
    await d.rpc('dogcity_citizen_batch_create', {
      p_campaign: campanha.id,
      p_network: d.rede,
      p_manifest: l.manifesto,
      p_hash: l.hash,
      p_items: l.manifesto.recipients.map((x) => ({ allocation: x.allocation, vout: x.vout, address: x.address, amount_units: x.amount_units })),
      p_utxos: l.utxos,
      p_txid: l.txid,
      p_psbt: l.psbt,
      p_fee: l.manifesto.fee.sats,
      p_vsize: l.manifesto.fee.vsize_estimate,
      p_actor: ator(d),
    }),
  )
  if (r.ok !== true) throw new Parada(String(r.why ?? 'batch_create_failed'), r.detail ? [String(r.detail)] : [])
  return { lote: String(r.batch), hash: l.hash, txid: l.txid, manifesto: l.manifesto, psbt: l.psbt, conferencia }
}

interface LoteGravado {
  id: string
  campaign_id: string
  network: Rede
  state: string
  manifest: Manifesto
  manifest_hash: string
  approved_hash: string | null
  items: Array<{ allocation: string; vout: number; address: string; amount_units: string | number; active: boolean }>
  attempts: Array<{ txid: string; state: string; raw_hex: string | null; block_hash: string | null; block_height: number | null }>
}
async function lerLote(d: OperadorDeps, id: string): Promise<LoteGravado> {
  const b = (await d.rpc('dogcity_citizen_batch_get', { p_batch: id })) as LoteGravado | null
  if (!b) throw new Parada('batch_not_found')
  return b
}
const tentativaViva = (b: LoteGravado) => [...b.attempts].reverse().find((t) => t.state !== 'replaced' && t.state !== 'dropped' && t.state !== 'conflicted') ?? b.attempts[b.attempts.length - 1]

/** Reconfere a transação (bytes) contra a lista do BANCO, as regras aprovadas e os fatos frescos das entradas. */
async function reconferir(d: OperadorDeps, b: LoteGravado, tx: ReturnType<typeof lerTx>, vsize: number): Promise<Conferencia> {
  const { campanha, regras } = await ler(d)
  const pol = politicaAprovada(regras)
  const rune = await runeConfirmada(d, campanha)
  // o manifesto gravado é o aprovado, e os itens do banco são os destinatários dele, na mesma ordem
  if (hashManifesto(b.manifest) !== b.manifest_hash) throw new Parada('manifest_hash_mismatch')
  const itens = b.items.filter((i) => i.active).sort((x, y) => x.vout - y.vout)
  if (itens.length !== b.manifest.recipients.length || itens.some((i, k) => i.address !== b.manifest.recipients[k]!.address || String(i.amount_units) !== b.manifest.recipients[k]!.amount_units)) {
    throw new Parada('items_differ_from_manifest')
  }
  const saidas: Array<{ txid: string; vout: number; sats: bigint; script: string; confirmacoes: number }> = []
  for (const e of tx.entradas) {
    const s = await d.no.saida(e.txid, e.vout)
    if (s) saidas.push({ txid: e.txid, vout: e.vout, ...s })
  }
  const f = await fatos(d, saidas, rune)
  return verificarLote(
    tx,
    {
      rede: b.network,
      runeEsperada: campanha.rune_id,
      runeIndexada: { id: rune.id, divisibility: rune.divisibility },
      divisibilidade: b.manifest.rune.divisibility,
      amountDog: BigInt(campanha.reward_dog),
      destinatarios: itens.map((i) => ({ address: i.address })),
      enderecoTroco: pol.carteira,
      postagemSats: pol.postagem,
      maxTaxaSats: pol.maxTaxaSats,
      maxTaxaSatVb: pol.maxTaxaSatVb,
      vsize,
    },
    new Map(f.map((u) => [outpoint(u), u])),
  )
}

/** Recebe a transação ASSINADA (hex), confere e grava. Não transmite. */
export async function registrarAssinada(d: OperadorDeps, lote: string, rawHex: string): Promise<{ txid: string; vsize: number; conferencia: Conferencia }> {
  const b = await lerLote(d, lote)
  if (b.network !== d.rede) throw new Parada('network_mismatch', [`lote ${b.network}`, `serviço ${d.rede}`])
  if (b.state !== 'awaiting_signature') throw new Parada('not_awaiting_signature', [b.state])
  if (!b.approved_hash || b.approved_hash !== b.manifest_hash) throw new Parada('not_approved')
  const t = tentativaViva(b)
  if (!t) throw new Parada('no_attempt')
  let tx: ReturnType<typeof lerTx>
  try {
    tx = lerTx(deHex(rawHex.trim().toLowerCase()))
  } catch (e) {
    throw new Parada('signed_tx_unreadable', [e instanceof Error ? e.message : String(e)])
  }
  const erros = conferirAssinada(tx, t.txid)
  if (erros.length) throw new Parada('signed_tx_differs', erros)
  await exigirSaude(d)
  const conferencia = await reconferir(d, b, tx, tx.vsize)
  if (!conferencia.ok) throw new Parada('verification_failed', conferencia.erros)
  // o node aceitaria? (política de poeira, taxa mínima, assinaturas). Isto NÃO transmite
  const teste = await d.no.aceitaria(hex(deHex(rawHex.trim().toLowerCase())))
  if (!teste.aceita) throw new Parada('node_would_reject', [teste.motivo ?? 'sem motivo'])
  await d.guardar?.(`lote-${b.manifest_hash.slice(0, 16)}-assinada.hex`, rawHex.trim().toLowerCase())
  const r = obj(await d.rpc('dogcity_citizen_batch_signed', { p_batch: lote, p_txid: tx.txid, p_raw_hex: rawHex.trim().toLowerCase(), p_actor: ator(d) }))
  if (r.ok !== true) throw new Parada(String(r.why ?? 'failed'))
  return { txid: tx.txid, vsize: tx.vsize, conferencia }
}

const passo = async (d: OperadorDeps, lote: string, txid: string, to: string, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
  obj(await d.rpc('dogcity_citizen_batch_tx', { p_batch: lote, p_txid: txid, p_to: to, p_block_hash: null, p_height: null, p_confs: null, p_actor: ator(d), p_note: null, ...extra }))

export type Transmissao = { estado: 'broadcast'; txid: string; reenviada: boolean } | { estado: 'broadcast_pending'; txid: string; erro: string }

/**
 * Transmite a transação assinada e gravada. Pode ser chamada de novo depois de uma queda ou de um timeout: ela pergunta ao
 * node pela MESMA transação antes de reenviar, e o que reenvia é o mesmo hex. Nunca monta outra.
 */
export async function transmitir(d: OperadorDeps, lote: string): Promise<Transmissao> {
  // a chave de mainnet: desligada por padrão, e nada em mainnet sai sem ela (conferida antes de qualquer leitura)
  if (d.rede === 'mainnet' && !d.mainnetPayouts) throw new Parada('mainnet_payouts_disabled')
  const b = await lerLote(d, lote)
  if (b.network !== d.rede) throw new Parada('network_mismatch', [`lote ${b.network}`, `serviço ${d.rede}`])
  if (b.state !== 'signed' && b.state !== 'broadcast_pending') throw new Parada('not_ready_to_broadcast', [b.state])
  if (!b.approved_hash || b.approved_hash !== b.manifest_hash) throw new Parada('not_approved')
  const t = tentativaViva(b)
  if (!t?.raw_hex) throw new Parada('signed_tx_not_stored')
  const s = await exigirSaude(d)
  const desde = Math.max(0, b.manifest.chain.height - 1)

  // o node já conhece esta transação (um envio anterior chegou e a resposta se perdeu)?
  let onde = await d.no.transacao(t.txid, desde)
  if (onde.estado === 'desconhecida') {
    // ainda não saiu: os fatos têm de continuar os aprovados
    const tx = lerTx(deHex(t.raw_hex))
    const erros = conferirAssinada(tx, t.txid)
    if (erros.length) throw new Parada('signed_tx_differs', erros)
    const conferencia = await reconferir(d, b, tx, tx.vsize)
    if (!conferencia.ok) throw new Parada('verification_failed', conferencia.erros)
  }
  // o estado 'broadcast_pending' é gravado ANTES de qualquer envio
  if (b.state === 'signed') {
    const r = await passo(d, lote, t.txid, 'broadcast_pending')
    if (r.ok !== true) throw new Parada(String(r.why ?? 'failed'))
  }
  let reenviada = false
  let erro = ''
  if (onde.estado === 'desconhecida') {
    reenviada = b.state === 'broadcast_pending'
    let envio: Awaited<ReturnType<NoBitcoin['enviar']>>
    try {
      envio = await d.no.enviar(t.raw_hex)
    } catch (e) {
      // timeout ou conexão caída: não se sabe se chegou. Quem responde é o node, pela mesma transação
      envio = { ok: false, jaConhecida: false, erro: e instanceof Error ? e.message : String(e) }
    }
    if (envio.ok && envio.txid !== t.txid) throw new Parada('node_returned_other_txid', [envio.txid])
    if (!envio.ok && !envio.jaConhecida) {
      erro = envio.erro
      onde = await d.no.transacao(t.txid, desde).catch(() => ({ estado: 'desconhecida' as const }))
      if (onde.estado === 'desconhecida') return { estado: 'broadcast_pending', txid: t.txid, erro }
    }
  }
  const r = await passo(d, lote, t.txid, 'broadcast', { p_note: `tip ${s.node!.blocks}${erro ? `; resposta do envio perdida: ${erro.slice(0, 120)}` : ''}` })
  if (r.ok !== true) throw new Parada(String(r.why ?? 'failed'))
  return { estado: 'broadcast', txid: t.txid, reenviada }
}

export interface Ronda {
  lote: string
  txid: string | null
  antes: string
  depois: string
  nota: string
}

/** Uma volta do monitor por todos os lotes vivos da campanha. Idempotente: rodar de novo não muda o que já está certo. */
export async function monitorar(d: OperadorDeps): Promise<Ronda[]> {
  const { campanha, regras } = await ler(d)
  const pol = politicaAprovada(regras)
  const vivos = (await d.rpc('dogcity_citizen_batches_live', { p_campaign: campanha.id })) as LoteGravado[]
  const rondas: Ronda[] = []
  const parar = async (b: LoteGravado, motivo: string): Promise<string> => {
    await d.rpc('dogcity_citizen_batch_hold', { p_batch: b.id, p_actor: ator(d), p_reason: motivo })
    return 'manual_review'
  }
  for (const b of Array.isArray(vivos) ? vivos : []) {
    const t = tentativaViva(b)
    const ronda: Ronda = { lote: b.id, txid: t?.txid ?? null, antes: b.state, depois: b.state, nota: '' }
    rondas.push(ronda)
    try {
      if (b.state === 'manual_review') {
        ronda.nota = 'em revisão manual: espera decisão de um admin'
        continue
      }
      if (b.state === 'signed' || !t?.raw_hex) {
        ronda.nota = 'assinada e gravada, ainda não transmitida'
        continue
      }
      const desde = Math.max(0, b.manifest.chain.height - 1)
      const onde = await d.no.transacao(t.txid, desde)

      if (b.state === 'confirmed') {
        // REORGANIZAÇÃO: o bloco da confirmação saiu da cadeia principal
        if (t.block_hash && !(await d.no.blocoNaCadeia(t.block_hash))) {
          await d.rpc('dogcity_citizen_tx_mark', { p_batch: b.id, p_txid: t.txid, p_state: 'broadcast', p_confs: 0, p_note: `reorg: bloco ${t.block_hash} fora da cadeia` })
          ronda.depois = await parar(b, `Reorganization: block ${t.block_hash} at height ${t.block_height} left the main chain. Transaction ${onde.estado}.`)
          ronda.nota = 'reorganização: o bloco da confirmação saiu da cadeia'
        } else ronda.nota = 'confirmada e ainda na cadeia'
        continue
      }

      if (b.state === 'broadcast_pending') {
        if (onde.estado === 'desconhecida') {
          ronda.nota = 'envio pendente: o node não conhece a transação (rodar `transmitir` reenvia a mesma)'
          continue
        }
        const r = await passo(d, b.id, t.txid, 'broadcast', { p_note: 'encontrada no node depois de um envio sem resposta' })
        if (r.ok === true) ronda.depois = 'broadcast'
        ronda.nota = 'o envio anterior tinha chegado: mesma transação, nenhum reenvio'
      }

      if (onde.estado === 'mempool') {
        ronda.nota ||= 'na mempool, aguardando bloco'
        continue
      }
      if (onde.estado === 'desconhecida') {
        // sumiu da mempool. Alguma entrada foi gasta por outra transação (conflito) ou ela foi só despejada?
        const gastas: string[] = []
        for (const e of lerTx(deHex(t.raw_hex)).entradas) if (!(await d.no.saida(e.txid, e.vout))) gastas.push(`${e.txid}:${e.vout}`)
        if (gastas.length) {
          await d.rpc('dogcity_citizen_tx_mark', { p_batch: b.id, p_txid: t.txid, p_state: 'conflicted', p_confs: 0, p_note: `entradas gastas: ${gastas.join(', ')}` })
          ronda.depois = await parar(b, `Conflict: transaction unknown to the node and inputs already spent (${gastas.join(', ')}).`)
          ronda.nota = 'CONFLITO: entrada gasta por outra transação'
          continue
        }
        // despejada (taxa baixa, mempool cheia): reenviar a MESMA transação é seguro; se o node recusar, para
        const envio = await d.no.enviar(t.raw_hex).catch((e) => ({ ok: false as const, jaConhecida: false, erro: e instanceof Error ? e.message : String(e) }))
        if (envio.ok || envio.jaConhecida) {
          ronda.nota = 'tinha saído da mempool: a mesma transação foi reenviada'
          continue
        }
        await d.rpc('dogcity_citizen_tx_mark', { p_batch: b.id, p_txid: t.txid, p_state: 'dropped', p_confs: 0, p_note: envio.erro.slice(0, 200) })
        ronda.depois = await parar(b, `Dropped from the mempool and the node refused the rebroadcast: ${envio.erro.slice(0, 200)}`)
        ronda.nota = 'despejada e recusada no reenvio'
        continue
      }

      // confirmada num bloco
      if (onde.confirmacoes < pol.confirmacoes) {
        ronda.nota = `${onde.confirmacoes} de ${pol.confirmacoes} confirmações`
        continue
      }
      // o segundo nível: o INDEXADOR, na mesma cadeia e já além do bloco, credita cada saída como esperado
      const s = await saude(d)
      if (!s.ok || !s.ord || s.ord.altura < onde.altura) {
        ronda.nota = `confirmada no bloco ${onde.altura}; indexador ainda não conferível (${s.problemas.join('; ') || `altura ${s.ord?.altura}`})`
        continue
      }
      const rune = await runeConfirmada(d, campanha)
      const itens = b.items.filter((i) => i.active).sort((x, y) => x.vout - y.vout)
      const pontos = [...itens.map((i) => `${t.txid}:${i.vout}`), `${t.txid}:${b.manifest.change.vout}`]
      const doOrd = await d.ord.saidas(pontos)
      const erros: string[] = []
      let conferidas = 0
      const olhar = (op: string, esperado: bigint, quem: string): void => {
        const o = doOrd.get(op)
        // saída já gasta pelo dono: o índice não guarda mais o saldo dela. Não é erro, mas não conta como conferida
        if (!o || o.gasto) return
        conferidas++
        const tem = o.runes[rune.name] ?? 0n
        if (tem !== esperado) erros.push(`${quem} (${op}): o indexador credita ${tem}, esperado ${esperado}`)
        if (Object.keys(o.runes).some((k) => k !== rune.name)) erros.push(`${quem} (${op}): outra Rune na saída`)
      }
      itens.forEach((i, k) => olhar(`${t.txid}:${i.vout}`, BigInt(String(i.amount_units)), `destinatário ${k}`))
      olhar(`${t.txid}:${b.manifest.change.vout}`, BigInt(b.manifest.change.rune_units), 'troco')
      if (erros.length) {
        ronda.depois = await parar(b, `Indexer does not match the approved allocation: ${erros.slice(0, 5).join(' | ')}`)
        ronda.nota = 'o indexador NÃO confere com a alocação aprovada'
        continue
      }
      if (conferidas === 0) {
        ronda.depois = await parar(b, 'Confirmed on chain, but every output is already spent: the indexer holds no balance to check. Manual check needed.')
        ronda.nota = 'confirmada, mas nenhuma saída conferível no indexador'
        continue
      }
      const r = await passo(d, b.id, t.txid, 'confirmed', {
        p_block_hash: onde.hash,
        p_height: onde.altura,
        p_confs: onde.confirmacoes,
        p_note: `indexer checked ${conferidas} of ${pontos.length} outputs at height ${s.ord.altura}`,
      })
      if (r.ok === true) ronda.depois = 'confirmed'
      ronda.nota = `confirmada (${onde.confirmacoes}) e conferida no indexador: ${conferidas} de ${pontos.length} saídas`
    } catch (e) {
      // erro de leitura (node fora, indexador fora): nada muda de estado; a próxima volta tenta de novo
      ronda.nota = `sem leitura nesta volta: ${e instanceof Error ? e.message : String(e)}`.slice(0, 240)
    }
  }
  return rondas
}
