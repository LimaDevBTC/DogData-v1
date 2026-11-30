// DOG Citizen, pagamento: o CONSTRUTOR do lote. Monta UMA transação sem assinatura que paga `amount` da Rune a cada
// destinatário, e o manifesto que a descreve. Não assina, não transmite e não fala com a rede: recebe os fatos (UTXOs,
// divisibilidade, taxa) de quem chama e devolve bytes.
//
// O DESENHO DA TRANSAÇÃO (N destinatários):
//   entradas   UTXOs da carteira da campanha que guardam SÓ a Rune da campanha, até cobrir N x amount; depois UTXOs de BTC
//              limpos (sem Rune, sem inscrição) para a postagem e a taxa
//   saída 0..N-1   um destinatário cada, com a postagem aprovada (nunca abaixo da poeira do tipo de endereço)
//   saída N        o TROCO, no endereço da campanha: recebe o troco de BTC e todo o DOG que sobrar
//   saída N+1      OP_RETURN com o runestone: UM edict { rune, amount, output: N+2 } e Pointer = N
//
// POR QUE UM EDICT SÓ. Um edict com `output` igual ao número de saídas dá `amount` a cada saída não OP_RETURN, em ordem.
// O runestone fica com ~14 bytes para qualquer N, dentro do limite padrão de 83 bytes do OP_RETURN. A alternativa (um edict
// por destinatário, que é o que o `ord wallet split` grava) passa do limite com 10 destinatários e só segue com `--no-limit`,
// fora da política padrão de retransmissão.
//   Consequência que o verificador confere: a saída de troco também é "não OP_RETURN", então ela recebe o que sobrar do
//   DOG (até `amount` pelo edict, o resto pelo Pointer). Os destinatários vêm ANTES dela e recebem primeiro; se a entrada
//   tiver menos que N x amount, os últimos receberiam menos, e por isso o construtor recusa saldo insuficiente.
//
// As taxas e a postagem saem do BTC da reserva. Os 10.000 DOG de cada um não pagam nada.
import { hex, montarPsbt, POEIRA, scriptDoEndereco, sha256, tipoDoScript, txidDe, VB_ENTRADA, type Rede, type Tx } from './bitcoin'
import { codificar, lerIdRune, OP_RETURN_PADRAO } from './runestone'

export interface UtxoFato {
  txid: string
  vout: number
  sats: bigint
  /** scriptPubKey em hex (do Bitcoin Core) */
  script: string
  confirmacoes: number
  /** as Runes do outpoint segundo o indexador: id "bloco:tx" -> unidades. Vazio = nenhuma */
  runes: Record<string, bigint>
  /** inscrições no outpoint segundo o indexador */
  inscricoes: string[]
  tapInternalKey?: string
}
export const outpoint = (u: { txid: string; vout: number }): string => `${u.txid}:${u.vout}`

export interface Destinatario {
  allocation: string
  address: string
}

export interface PedidoLote {
  campanha: string
  rede: Rede
  rune: { id: string; name: string; divisibility: number }
  /** DOG inteiro por destinatário (10.000) */
  amountDog: bigint
  destinatarios: Destinatario[]
  /** todos os UTXOs do endereço da campanha, com o que o indexador diz de cada um */
  utxos: UtxoFato[]
  /** outpoints que outro lote vivo já segura */
  travados: ReadonlySet<string>
  enderecoTroco: string
  postagemSats: number
  /** sat/vB a usar (estimado pelo node), e os tetos APROVADOS */
  taxaSatVb: number
  maxTaxaSats: number
  maxTaxaSatVb: number
  minConfirmacoes: number
  node: { altura: number; hash: string; alturaOrd: number }
  criadoEm: string
}

export interface Manifesto {
  v: 1
  campaign: string
  network: Rede
  rune: { id: string; name: string; divisibility: number }
  amount_dog: string
  amount_units: string
  n: number
  recipients: Array<{ vout: number; allocation: string; address: string; amount_units: string; sats: number }>
  change: { vout: number; address: string; rune_units: string; sats: string }
  op_return: { vout: number; script: string }
  inputs: Array<{ outpoint: string; kind: 'rune' | 'btc'; sats: string; rune_units: string }>
  totals: { rune_in: string; rune_paid: string; rune_change: string; sats_in: string; sats_out: string }
  fee: { sats: number; rate: number; vsize_estimate: number; max_sats: number; max_rate: number }
  postage_sats: number
  txid: string
  chain: { height: number; hash: string; ord_height: number }
  created_at: string
}

export interface LoteMontado {
  tx: Tx
  txid: string
  psbt: string
  manifesto: Manifesto
  hash: string
  utxos: Array<{ outpoint: string; kind: 'rune' | 'btc' }>
}

export class RecusaLote extends Error {
  constructor(
    readonly motivo: string,
    detalhe?: string,
  ) {
    super(detalhe ? `${motivo}: ${detalhe}` : motivo)
  }
}

/** JSON canônico (chaves em ordem) e o SHA-256 dele: é ESTE hash que o admin aprova */
export function canonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonico(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v)
}
export const hashManifesto = (m: Manifesto): string => hex(sha256(new TextEncoder().encode(canonico(m))))

export const unidades = (dog: bigint, divisibilidade: number): bigint => dog * 10n ** BigInt(divisibilidade)

/** vbytes estimados da transação assinada (entradas segwit da campanha) */
export function estimarVsize(scriptsEntrada: readonly Uint8Array[], scriptsSaida: readonly Uint8Array[]): number {
  let v = 10.5
  for (const s of scriptsEntrada) {
    const vb = VB_ENTRADA[tipoDoScript(s)]
    if (vb === undefined) throw new RecusaLote('input_type', 'a carteira da campanha tem de ser segwit (bc1q ou bc1p)')
    v += vb
  }
  for (const s of scriptsSaida) v += 8 + (s.length < 0xfd ? 1 : 3) + s.length
  return Math.ceil(v)
}

/** só hex de script válido vira bytes */
const scriptDe = (h: string): Uint8Array => Uint8Array.from(Buffer.from(h, 'hex'))

export function montarLote(p: PedidoLote): LoteMontado {
  const id = lerIdRune(p.rune.id)
  if (!id) throw new RecusaLote('rune_id')
  if (!Number.isInteger(p.rune.divisibility) || p.rune.divisibility < 0 || p.rune.divisibility > 38) throw new RecusaLote('divisibility')
  const n = p.destinatarios.length
  if (n < 1) throw new RecusaLote('empty')
  const cada = unidades(p.amountDog, p.rune.divisibility)
  const precisa = cada * BigInt(n)

  // destinatários: endereço válido NESTA rede, sem repetição, postagem em ou acima da poeira do tipo de cada um
  const troco = scriptDoEndereco(p.enderecoTroco, p.rede)
  if (!troco) throw new RecusaLote('change_address')
  const vistos = new Set<string>()
  const saidasDest = p.destinatarios.map((d) => {
    const s = scriptDoEndereco(d.address, p.rede)
    if (!s) throw new RecusaLote('recipient_address', d.address)
    const chave = hex(s)
    if (vistos.has(chave)) throw new RecusaLote('recipient_repeated', d.address)
    if (chave === hex(troco)) throw new RecusaLote('recipient_is_campaign_wallet', d.address)
    vistos.add(chave)
    const tipo = tipoDoScript(s) as keyof typeof POEIRA
    if (p.postagemSats < POEIRA[tipo]) throw new RecusaLote('postage_below_dust', `${d.address}: ${p.postagemSats} < ${POEIRA[tipo]}`)
    return s
  })
  const tipoTroco = tipoDoScript(troco)
  if (tipoTroco !== 'p2wpkh' && tipoTroco !== 'p2tr') throw new RecusaLote('change_address', 'o troco tem de ser bc1q ou bc1p')

  // seleção: só UTXO confirmado, livre de outro lote, sem inscrição e sem Rune que não seja a da campanha
  const livres = p.utxos.filter((u) => !p.travados.has(outpoint(u)) && u.confirmacoes >= p.minConfirmacoes && u.inscricoes.length === 0)
  const soCampanha = (u: UtxoFato): boolean => Object.keys(u.runes).every((k) => k === p.rune.id)
  const deRune = livres
    .filter((u) => (u.runes[p.rune.id] ?? 0n) > 0n && soCampanha(u))
    .sort((a, b) => (b.runes[p.rune.id]! > a.runes[p.rune.id]! ? 1 : b.runes[p.rune.id]! < a.runes[p.rune.id]! ? -1 : outpoint(a).localeCompare(outpoint(b))))
  const deBtc = livres.filter((u) => Object.keys(u.runes).length === 0).sort((a, b) => (b.sats > a.sats ? 1 : b.sats < a.sats ? -1 : outpoint(a).localeCompare(outpoint(b))))

  const entradas: Array<{ u: UtxoFato; kind: 'rune' | 'btc' }> = []
  let runeIn = 0n
  for (const u of deRune) {
    if (runeIn >= precisa) break
    entradas.push({ u, kind: 'rune' })
    runeIn += u.runes[p.rune.id]!
  }
  if (runeIn < precisa) throw new RecusaLote('insufficient_rune', `tem ${runeIn}, precisa de ${precisa} unidades`)

  const runestone = codificar({ edicts: [{ id, amount: cada, output: n + 2 }], pointer: n })
  if (runestone.length > OP_RETURN_PADRAO) throw new RecusaLote('op_return_size')
  const scriptsSaida = [...saidasDest, troco, runestone]
  if (!(p.taxaSatVb > 0) || p.taxaSatVb > p.maxTaxaSatVb) throw new RecusaLote('fee_rate_above_limit', `${p.taxaSatVb} > ${p.maxTaxaSatVb} sat/vB`)

  // BTC: junta UTXOs limpos até pagar a postagem de todos, a taxa e deixar o troco acima da poeira
  const postagemTotal = BigInt(p.postagemSats) * BigInt(n)
  const poeiraTroco = BigInt(POEIRA[tipoTroco])
  let satsIn = entradas.reduce((s, e) => s + e.u.sats, 0n)
  let taxa = 0
  let vsize = 0
  const fecha = (): boolean => {
    vsize = estimarVsize(entradas.map((e) => scriptDe(e.u.script)), scriptsSaida)
    taxa = Math.ceil(vsize * p.taxaSatVb)
    return satsIn >= postagemTotal + BigInt(taxa) + poeiraTroco
  }
  for (const u of deBtc) {
    if (fecha()) break
    entradas.push({ u, kind: 'btc' })
    satsIn += u.sats
  }
  // sem BTC bastante o lote PARA: não se tira DOG da recompensa nem se manda saída abaixo da poeira
  if (!fecha()) throw new RecusaLote('insufficient_btc', `tem ${satsIn} sats, precisa de ${postagemTotal + BigInt(taxa) + poeiraTroco}`)
  if (taxa > p.maxTaxaSats) throw new RecusaLote('fee_above_limit', `${taxa} > ${p.maxTaxaSats} sats`)
  const satsTroco = satsIn - postagemTotal - BigInt(taxa)

  const tx: Tx = {
    version: 2,
    locktime: 0,
    // sequência que sinaliza RBF: se a taxa ficar baixa, existe o caminho de substituição (com nova aprovação)
    entradas: entradas.map((e) => ({ txid: e.u.txid, vout: e.u.vout, sequence: 0xfffffffd })),
    saidas: [...saidasDest.map((s) => ({ sats: BigInt(p.postagemSats), script: s })), { sats: satsTroco, script: troco }, { sats: 0n, script: runestone }],
  }
  const txid = txidDe(tx)
  const runeTroco = runeIn - precisa
  const manifesto: Manifesto = {
    v: 1,
    campaign: p.campanha,
    network: p.rede,
    rune: p.rune,
    amount_dog: p.amountDog.toString(),
    amount_units: cada.toString(),
    n,
    recipients: p.destinatarios.map((d, i) => ({ vout: i, allocation: d.allocation, address: d.address, amount_units: cada.toString(), sats: p.postagemSats })),
    change: { vout: n, address: p.enderecoTroco, rune_units: runeTroco.toString(), sats: satsTroco.toString() },
    op_return: { vout: n + 1, script: hex(runestone) },
    inputs: entradas.map((e) => ({ outpoint: outpoint(e.u), kind: e.kind, sats: e.u.sats.toString(), rune_units: (e.u.runes[p.rune.id] ?? 0n).toString() })),
    totals: { rune_in: runeIn.toString(), rune_paid: precisa.toString(), rune_change: runeTroco.toString(), sats_in: satsIn.toString(), sats_out: (satsIn - BigInt(taxa)).toString() },
    fee: { sats: taxa, rate: p.taxaSatVb, vsize_estimate: vsize, max_sats: p.maxTaxaSats, max_rate: p.maxTaxaSatVb },
    postage_sats: p.postagemSats,
    txid,
    chain: { height: p.node.altura, hash: p.node.hash, ord_height: p.node.alturaOrd },
    created_at: p.criadoEm,
  }
  return {
    tx,
    txid,
    psbt: montarPsbt(tx, entradas.map((e) => ({ sats: e.u.sats, script: scriptDe(e.u.script), tapInternalKey: e.u.tapInternalKey }))),
    manifesto,
    hash: hashManifesto(manifesto),
    utxos: entradas.map((e) => ({ outpoint: outpoint(e.u), kind: e.kind })),
  }
}

/** O splitfile do `ord wallet split` equivalente a este lote (docs.ordinals.com/guides/splitting.html), para a ROTA ALTERNATIVA
 *  em que o operador prefere a ferramenta do ord. Só gera o texto: quem roda, com `--dry-run` primeiro, é o operador. */
export function splitfileOrd(m: Manifesto): string {
  const escala = 10n ** BigInt(m.rune.divisibility)
  const decimal = (u: string): string => {
    const v = BigInt(u)
    const frac = (v % escala).toString().padStart(m.rune.divisibility, '0').replace(/0+$/, '')
    return frac ? `${v / escala}.${frac}` : `${v / escala}`
  }
  return ['outputs:', ...m.recipients.flatMap((r) => [`- address: ${r.address}`, `  value: ${r.sats} sat`, '  runes:', `    ${m.rune.name}: ${decimal(r.amount_units)}`])].join('\n') + '\n'
}
