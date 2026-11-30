// DOG Citizen, pagamento: o VERIFICADOR. Roda antes da assinatura (sobre a PSBT) e antes do envio (sobre a transação
// assinada), e não reaproveita nada do construtor: parte dos BYTES da transação, da lista de destinatários APROVADA, da
// política aprovada e dos fatos frescos dos UTXOs (Bitcoin Core para valor e script, indexador para Runes e inscrições).
//
// O node aceitar a transação NÃO prova que a transferência de Runes está certa: são dois níveis, e este arquivo é o segundo.
import { hex, POEIRA, scriptDoEndereco, tipoDoScript, type Rede, type TxLida } from './bitcoin'
import type { UtxoFato } from './lote'
import { alocar, decifrar, idTexto, lerIdRune, OP_RETURN_PADRAO } from './runestone'

export interface Politica {
  rede: Rede
  /** o que a campanha espera (840000:3) e o que o INDEXADOR devolveu agora para esse id */
  runeEsperada: string
  runeIndexada: { id: string; divisibility: number } | null
  /** a divisibilidade gravada no manifesto */
  divisibilidade: number
  amountDog: bigint
  /** os destinatários aprovados, na ordem das saídas */
  destinatarios: ReadonlyArray<{ address: string }>
  enderecoTroco: string
  postagemSats: number
  maxTaxaSats: number
  maxTaxaSatVb: number
  /** vbytes a usar na conta da taxa por vbyte: o estimado (PSBT) ou o real (assinada) */
  vsize: number
}

export interface Conferencia {
  ok: boolean
  erros: string[]
  resumo: {
    txid: string
    n: number
    rune_in: string
    rune_por_destinatario: string
    rune_troco: string
    rune_queimado: string
    sats_in: string
    sats_out: string
    taxa_sats: string
    taxa_sat_vb: number
  }
}

/**
 * Confere a transação inteira. `fatos` tem de trazer UM fato por entrada da transação (o que o node e o indexador dizem
 * de cada outpoint AGORA). Devolve todos os erros de uma vez; `ok` só com zero erros.
 */
export function verificarLote(tx: TxLida, p: Politica, fatos: ReadonlyMap<string, UtxoFato>): Conferencia {
  const erros: string[] = []
  const erro = (e: string): void => {
    erros.push(e)
  }
  const n = p.destinatarios.length
  const idEsperado = lerIdRune(p.runeEsperada)

  // 1. a Rune: o id esperado, confirmado pelo indexador, com a MESMA divisibilidade do manifesto
  if (!idEsperado) erro('rune: id esperado inválido')
  if (!p.runeIndexada) erro('rune: o indexador não confirmou a Rune')
  else {
    if (p.runeIndexada.id !== p.runeEsperada) erro(`rune: o indexador devolveu ${p.runeIndexada.id}, esperado ${p.runeEsperada}`)
    if (p.runeIndexada.divisibility !== p.divisibilidade) erro(`rune: divisibilidade ${p.divisibilidade} no manifesto, ${p.runeIndexada.divisibility} no indexador`)
  }
  const cada = p.amountDog * 10n ** BigInt(p.divisibilidade)

  // 2. a forma: N destinatários, o troco, o OP_RETURN, e nada mais
  if (tx.saidas.length !== n + 2) erro(`saídas: ${tx.saidas.length}, esperado ${n + 2}`)
  const troco = scriptDoEndereco(p.enderecoTroco, p.rede)
  if (!troco) erro('troco: endereço inválido para a rede')
  const vistos = new Set<string>()
  p.destinatarios.forEach((d, i) => {
    const s = scriptDoEndereco(d.address, p.rede)
    const saida = tx.saidas[i]
    if (!s) return erro(`destinatário ${i}: endereço ${d.address} inválido para ${p.rede}`)
    if (!saida) return erro(`destinatário ${i}: saída ausente`)
    if (hex(saida.script) !== hex(s)) erro(`destinatário ${i}: a saída não é o endereço aprovado ${d.address}`)
    if (vistos.has(hex(s))) erro(`destinatário ${i}: endereço repetido`)
    vistos.add(hex(s))
    if (troco && hex(s) === hex(troco)) erro(`destinatário ${i}: é a carteira da campanha`)
    const tipo = tipoDoScript(s)
    const piso = tipo in POEIRA ? POEIRA[tipo as keyof typeof POEIRA] : Infinity
    if (saida.sats !== BigInt(p.postagemSats)) erro(`destinatário ${i}: ${saida.sats} sats, a postagem aprovada é ${p.postagemSats}`)
    if (Number(saida.sats) < piso) erro(`destinatário ${i}: ${saida.sats} sats abaixo da poeira (${piso})`)
  })
  const saidaTroco = tx.saidas[n]
  if (troco && saidaTroco) {
    if (hex(saidaTroco.script) !== hex(troco)) erro('troco: a saída de troco não é o endereço da campanha')
    const tipo = tipoDoScript(troco)
    if (tipo !== 'p2wpkh' && tipo !== 'p2tr') erro('troco: tipo de endereço não suportado')
    else if (Number(saidaTroco.sats) < POEIRA[tipo]) erro(`troco: ${saidaTroco.sats} sats abaixo da poeira`)
  }
  const retorno = tx.saidas[n + 1]
  if (retorno) {
    if (tipoDoScript(retorno.script) !== 'op_return') erro('runestone: a última saída não é OP_RETURN')
    if (retorno.sats !== 0n) erro('runestone: o OP_RETURN leva valor')
    if (retorno.script.length > OP_RETURN_PADRAO) erro(`runestone: ${retorno.script.length} bytes, acima do padrão de ${OP_RETURN_PADRAO}`)
  }
  if (tx.saidas.filter((s) => tipoDoScript(s.script) === 'op_return').length !== 1) erro('runestone: tem de haver exatamente um OP_RETURN')

  // 3. as entradas: cada uma com fato fresco, não gasta, sem inscrição, sem Rune alheia
  const idsEntrada = new Set<string>()
  let satsIn = 0n
  const runeIn = new Map<string, bigint>()
  for (const e of tx.entradas) {
    const op = `${e.txid}:${e.vout}`
    if (idsEntrada.has(op)) erro(`entrada ${op}: repetida`)
    idsEntrada.add(op)
    const f = fatos.get(op)
    if (!f) {
      erro(`entrada ${op}: sem fato do node/indexador (gasta, desconhecida ou fora do conjunto do lote)`)
      continue
    }
    satsIn += f.sats
    if (f.inscricoes.length) erro(`entrada ${op}: tem inscrição (${f.inscricoes.length}); seria perdida ou movida`)
    for (const [k, v] of Object.entries(f.runes)) {
      if (k !== p.runeEsperada) erro(`entrada ${op}: guarda outra Rune (${k})`)
      runeIn.set(k, (runeIn.get(k) ?? 0n) + v)
    }
    const tipo = tipoDoScript(Uint8Array.from(Buffer.from(f.script, 'hex')))
    if (tipo !== 'p2wpkh' && tipo !== 'p2tr') erro(`entrada ${op}: tipo ${tipo} não suportado`)
    if (troco && f.script !== hex(troco)) erro(`entrada ${op}: não é da carteira da campanha`)
  }

  // 4. o runestone, decifrado dos bytes: sem cenotaph, UM edict, o ponteiro no troco
  const scripts = tx.saidas.map((s) => s.script)
  const d = decifrar(scripts)
  if (d.tipo === 'nenhum') erro('runestone: ausente')
  else if (d.tipo === 'cenotaph') erro(`runestone: CENOTAPH (${d.motivo}); as Runes das entradas seriam queimadas`)
  else {
    if (d.camposExtras?.length) erro(`runestone: campos fora do esperado (${d.camposExtras.join(', ')})`)
    if (d.edicts.length !== 1) erro(`runestone: ${d.edicts.length} edicts, esperado 1`)
    const e = d.edicts[0]
    if (e) {
      if (idTexto(e.id) !== p.runeEsperada) erro(`runestone: edict da Rune ${idTexto(e.id)}, esperado ${p.runeEsperada}`)
      if (e.amount !== cada) erro(`runestone: edict de ${e.amount} unidades, esperado ${cada}`)
      if (e.output !== tx.saidas.length) erro(`runestone: edict para a saída ${e.output}, esperado ${tx.saidas.length} (todas as saídas)`)
    }
    if (d.pointer !== n) erro(`runestone: ponteiro ${d.pointer}, esperado ${n} (o troco)`)
  }

  // 5. a alocação SIMULADA, saída por saída: é o que o indexador vai creditar
  const al = alocar(scripts, runeIn, d)
  const k = p.runeEsperada
  for (let i = 0; i < n; i++) {
    const recebe = al.porSaida[i]?.get(k) ?? 0n
    if (recebe !== cada) erro(`alocação: o destinatário ${i} receberia ${recebe} unidades, esperado ${cada}`)
    if ((al.porSaida[i]?.size ?? 0) > 1) erro(`alocação: o destinatário ${i} receberia outra Rune`)
  }
  const totalIn = runeIn.get(k) ?? 0n
  const queimado = [...al.queimado.values()].reduce((s, v) => s + v, 0n)
  if (queimado !== 0n) erro(`alocação: ${queimado} unidades iriam para queima`)
  const runeTroco = al.porSaida[n]?.get(k) ?? 0n
  if (totalIn < cada * BigInt(n)) erro(`alocação: as entradas têm ${totalIn} unidades, o lote precisa de ${cada * BigInt(n)}`)
  else if (runeTroco !== totalIn - cada * BigInt(n)) erro(`alocação: o troco receberia ${runeTroco}, esperado ${totalIn - cada * BigInt(n)}`)
  const distribuido = al.porSaida.reduce((s, m) => s + (m.get(k) ?? 0n), 0n)
  if (distribuido + queimado !== totalIn) erro(`alocação: ${distribuido} distribuído + ${queimado} queimado não fecha com ${totalIn} de entrada`)

  // 6. BTC: entradas = saídas + taxa, com a taxa dentro do que foi aprovado
  const satsOut = tx.saidas.reduce((s, x) => s + x.sats, 0n)
  const taxa = satsIn - satsOut
  if (taxa < 0n) erro('taxa: as saídas somam mais que as entradas')
  if (taxa > BigInt(p.maxTaxaSats)) erro(`taxa: ${taxa} sats, acima do limite aprovado de ${p.maxTaxaSats}`)
  const porVb = p.vsize > 0 ? Number(taxa) / p.vsize : Infinity
  if (porVb > p.maxTaxaSatVb + 1e-9) erro(`taxa: ${porVb.toFixed(2)} sat/vB, acima do limite aprovado de ${p.maxTaxaSatVb}`)
  if (porVb < 0.1) erro(`taxa: ${porVb.toFixed(3)} sat/vB não seria retransmitida`)
  if (tx.version !== 2 || tx.locktime !== 0) erro('transação: versão ou locktime fora do desenho')

  return {
    ok: erros.length === 0,
    erros,
    resumo: {
      txid: tx.txid,
      n,
      rune_in: totalIn.toString(),
      rune_por_destinatario: cada.toString(),
      rune_troco: runeTroco.toString(),
      rune_queimado: queimado.toString(),
      sats_in: satsIn.toString(),
      sats_out: satsOut.toString(),
      taxa_sats: taxa.toString(),
      taxa_sat_vb: Math.round(porVb * 100) / 100,
    },
  }
}

/**
 * A transação ASSINADA é a que foi construída e aprovada? O txid de uma transação com entradas segwit não muda com a
 * assinatura: se o txid bate e toda entrada tem testemunha, as entradas e as saídas são exatamente as aprovadas.
 */
export function conferirAssinada(assinada: TxLida, txidAprovado: string): string[] {
  const erros: string[] = []
  if (assinada.txid !== txidAprovado) erros.push(`assinada: txid ${assinada.txid}, o aprovado é ${txidAprovado} (entradas ou saídas mudaram)`)
  if (!assinada.assinada) erros.push('assinada: falta assinatura em alguma entrada')
  if (assinada.scriptSigs.some((s) => s.length > 0)) erros.push('assinada: scriptSig não vazio (entrada que não é segwit nativa: o txid dependeria da assinatura)')
  return erros
}
