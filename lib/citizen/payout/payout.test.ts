// Rodar: npx tsx --test lib/citizen/payout/payout.test.ts
// O construtor e o verificador do lote, sem rede e sem DOG de verdade: chaves de teste geradas na hora, rede regtest,
// e uma Rune de teste. Conferências cruzadas com implementações independentes:
//   - endereço -> script e a PSBT: contra o bitcoinjs-lib;
//   - o runestone que o construtor grava: decifrado pelo scripts/runestone.py da casa (medido igual ao `ord decode`).
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as bitcoin from 'bitcoinjs-lib'
import * as ecc from '@bitcoinerlab/secp256k1'
import { ECPairFactory } from 'ecpair'
import { deHex, hex, lerTx, POEIRA, scriptDoEndereco, serializar, tipoDoScript, txDaPsbt, txidDe, type Rede, type Tx } from './bitcoin'
import { canonico, hashManifesto, montarLote, outpoint, RecusaLote, splitfileOrd, unidades, type PedidoLote, type UtxoFato } from './lote'
import { alocar, codificar, decifrar, leb128, OP_RETURN_PADRAO } from './runestone'
import { conferirAssinada, verificarLote, type Politica } from './verificar'

bitcoin.initEccLib(ecc)
const ECPair = ECPairFactory(ecc)
const AQUI = dirname(fileURLToPath(import.meta.url))
const REDE: Rede = 'regtest'
const NET = bitcoin.networks.regtest
const RUNE = { id: '840000:3', name: 'TEST•RUNE•FOR•DOG•CITIZEN', divisibility: 5 }
const CADA = unidades(10_000n, 5)

const chave = ECPair.makeRandom({ network: NET })
const carteira = bitcoin.payments.p2wpkh({ pubkey: Buffer.from(chave.publicKey), network: NET })
const CAMPANHA = carteira.address!
const SCRIPT_CAMPANHA = hex(Uint8Array.from(carteira.output!))

/** endereços de destinatário de tipos variados (taproot, segwit v0, legado e p2sh), todos de teste */
function destinatario(i: number): string {
  const k = ECPair.makeRandom({ network: NET })
  const pub = Buffer.from(k.publicKey)
  if (i % 4 === 0) return bitcoin.payments.p2tr({ internalPubkey: pub.subarray(1, 33), network: NET }).address!
  if (i % 4 === 1) return bitcoin.payments.p2wpkh({ pubkey: pub, network: NET }).address!
  if (i % 4 === 2) return bitcoin.payments.p2pkh({ pubkey: pub, network: NET }).address!
  return bitcoin.payments.p2sh({ redeem: bitcoin.payments.p2wpkh({ pubkey: pub, network: NET }), network: NET }).address!
}
const txidFalso = (n: number): string => n.toString(16).padStart(64, '0')
const utxo = (n: number, sats: bigint, rune = 0n, extra: Partial<UtxoFato> = {}): UtxoFato => ({
  txid: txidFalso(n),
  vout: 0,
  sats,
  script: SCRIPT_CAMPANHA,
  confirmacoes: 6,
  runes: rune > 0n ? { [RUNE.id]: rune } : {},
  inscricoes: [],
  ...extra,
})

function pedido(n: number, extra: Partial<PedidoLote> = {}): PedidoLote {
  return {
    campanha: 'founding_s01',
    rede: REDE,
    rune: RUNE,
    amountDog: 10_000n,
    destinatarios: Array.from({ length: n }, (_, i) => ({ allocation: `aloc-${i}`, address: destinatario(i) })),
    utxos: [utxo(1, 10_000n, unidades(1_000_000n, 5)), utxo(2, 200_000n), utxo(3, 150_000n)],
    travados: new Set(),
    enderecoTroco: CAMPANHA,
    postagemSats: 546,
    taxaSatVb: 2,
    maxTaxaSats: 20_000,
    maxTaxaSatVb: 5,
    minConfirmacoes: 1,
    node: { altura: 900_000, hash: 'ab'.repeat(32), alturaOrd: 900_000 },
    criadoEm: '2026-12-01T12:00:00.000Z',
    ...extra,
  }
}
function politica(p: PedidoLote, vsize: number, extra: Partial<Politica> = {}): Politica {
  return {
    rede: p.rede,
    runeEsperada: RUNE.id,
    runeIndexada: { id: RUNE.id, divisibility: 5 },
    divisibilidade: 5,
    amountDog: p.amountDog,
    destinatarios: p.destinatarios,
    enderecoTroco: p.enderecoTroco,
    postagemSats: p.postagemSats,
    maxTaxaSats: p.maxTaxaSats,
    maxTaxaSatVb: p.maxTaxaSatVb,
    vsize,
    ...extra,
  }
}
const fatosDe = (p: PedidoLote): Map<string, UtxoFato> => new Map(p.utxos.map((u) => [outpoint(u), u]))
/** relê a transação a partir dos BYTES (como o verificador faz na vida real) */
const reler = (tx: Tx) => lerTx(serializar(tx))

test('endereço -> script confere com o bitcoinjs-lib em todos os tipos, e recusa rede errada, soma errada e caixa misturada', () => {
  for (const [rede, net] of [['regtest', bitcoin.networks.regtest], ['mainnet', bitcoin.networks.bitcoin], ['testnet', bitcoin.networks.testnet]] as const) {
    const k = ECPair.makeRandom({ network: net })
    const pub = Buffer.from(k.publicKey)
    const pagamentos = [
      bitcoin.payments.p2wpkh({ pubkey: pub, network: net }),
      bitcoin.payments.p2tr({ internalPubkey: pub.subarray(1, 33), network: net }),
      bitcoin.payments.p2pkh({ pubkey: pub, network: net }),
      bitcoin.payments.p2sh({ redeem: bitcoin.payments.p2wpkh({ pubkey: pub, network: net }), network: net }),
      bitcoin.payments.p2wsh({ redeem: bitcoin.payments.p2pk({ pubkey: pub, network: net }), network: net }),
    ]
    for (const pg of pagamentos) {
      const s = scriptDoEndereco(pg.address!, rede)
      assert.ok(s, `${rede} ${pg.address}`)
      assert.equal(hex(s), hex(Uint8Array.from(pg.output!)), pg.address)
      assert.ok(tipoDoScript(s) in POEIRA)
    }
  }
  const main = bitcoin.payments.p2wpkh({ pubkey: Buffer.from(ECPair.makeRandom().publicKey) }).address!
  assert.equal(scriptDoEndereco(main, 'regtest'), null, 'endereço de mainnet não vale em regtest')
  assert.equal(scriptDoEndereco(CAMPANHA, 'mainnet'), null, 'endereço de regtest não vale em mainnet')
  assert.equal(scriptDoEndereco(main.slice(0, -1) + (main.endsWith('q') ? 'p' : 'q'), 'mainnet'), null, 'soma de verificação errada')
  assert.equal(scriptDoEndereco(main.slice(0, 10).toUpperCase() + main.slice(10), 'mainnet'), null, 'caixa misturada')
  assert.ok(scriptDoEndereco(main.toUpperCase(), 'mainnet'), 'tudo maiúsculo é válido (QR)')
  // vetores do BIP-350: taproot em bech32 (não bech32m) é inválido; v1 de mainnet válido
  assert.equal(scriptDoEndereco('bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqh2y7hd', 'mainnet'), null)
  assert.equal(hex(scriptDoEndereco('bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0', 'mainnet')!), '512079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798')
  assert.equal(scriptDoEndereco('1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', 'mainnet') !== null, true)
  assert.equal(scriptDoEndereco('1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN3', 'mainnet'), null)
})

test('runestone: o que o construtor grava é o que a casa (scripts/runestone.py) e o decifrador independente leem', () => {
  // 840000 em LEB128 é c0 a2 33: o prefixo que toda transferência de DOG real carrega no corpo
  assert.deepEqual(leb128(840000n), [0xc0, 0xa2, 0x33])
  assert.deepEqual(leb128(0n), [0])
  assert.deepEqual(leb128(127n), [0x7f])
  assert.deepEqual(leb128(128n), [0x80, 0x01])
  const script = codificar({ edicts: [{ id: { block: 840000n, tx: 3n }, amount: CADA, output: 102 }], pointer: 100 })
  assert.equal(hex(script), '6a5d' + '0d' + '16' + '64' + '00' + 'c0a233' + '03' + hex(Uint8Array.from(leb128(CADA))) + '66')
  assert.equal(script.length, 16, 'o runestone inteiro tem 16 bytes, para qualquer número de destinatários abaixo de 127')
  assert.ok(script.length <= OP_RETURN_PADRAO, `${script.length} bytes`)
  const saidas = [...Array.from({ length: 101 }, () => deHex('0014' + '11'.repeat(20))), script]
  const meu = decifrar(saidas)
  assert.deepEqual(meu, { tipo: 'runestone', edicts: [{ id: { block: 840000n, tx: 3n }, amount: CADA, output: 102 }], pointer: 100 })
  // a leitura da casa: o mesmo edict, o mesmo ponteiro, sem cenotaph
  const py = spawnSync('python3', ['-c', 'import sys, json; sys.path.insert(0, sys.argv[1]); import runestone; print(json.dumps(runestone.decode_runestone(json.load(sys.stdin))))', join(AQUI, '..', '..', '..', 'scripts')], {
    input: JSON.stringify({ vout: saidas.map((s) => ({ scriptPubKey: { hex: hex(s) } })) }),
    encoding: 'utf8',
  })
  assert.equal(py.status, 0, py.stderr)
  const casa = JSON.parse(py.stdout) as { edicts: Array<[[number, number], number, number]>; pointer: number | null; cenotaph: boolean; mint: boolean }
  assert.deepEqual(casa, { edicts: [[[840000, 3], Number(CADA), 102]], pointer: 100, cenotaph: false, mint: false })
})

test('decifrador: cada defeito de formato vira cenotaph (e cenotaph queima as entradas)', () => {
  const dest = deHex('0014' + '11'.repeat(20))
  const com = (payload: number[]): Uint8Array[] => [dest, dest, Uint8Array.from([0x6a, 0x5d, payload.length, ...payload])]
  const corpo = [0, 0xc0, 0xa2, 0x33, 3]
  assert.equal(decifrar([dest]).tipo, 'nenhum')
  assert.deepEqual(decifrar(com([...corpo, 100, 1])), { tipo: 'runestone', edicts: [{ id: { block: 840000n, tx: 3n }, amount: 100n, output: 1 }], pointer: null })
  const ruins: Array<[string, Uint8Array[]]> = [
    ['inteiros sobrando', com([...corpo, 100])],
    ['saída além das saídas', com([...corpo, 100, 4])],
    ['tag par desconhecida', com([24, 1, ...corpo, 100, 1])],
    ['campo sem valor', com([22])],
    ['ponteiro além das saídas', com([22, 3, ...corpo, 100, 1])],
    ['varint truncado', com([0, 0x80])],
    ['id de rune inválido', com([0, 0, 5, 100, 1])],
    ['opcode que não é push', [dest, Uint8Array.from([0x6a, 0x5d, 0x51])]],
    ['push truncado', [dest, Uint8Array.from([0x6a, 0x5d, 0x05, 0x00])]],
  ]
  for (const [nome, saidas] of ruins) {
    const d = decifrar(saidas)
    assert.equal(d.tipo, 'cenotaph', nome)
    const al = alocar(saidas, new Map([['840000:3', 1000n]]), d)
    assert.equal(al.queimado.get('840000:3'), 1000n, `${nome}: tudo queimado`)
  }
  // saída do edict igual ao número de saídas é o "todas as saídas", não erro
  assert.equal(decifrar(com([...corpo, 100, 3])).tipo, 'runestone')
})

test('alocação: o edict de todas as saídas paga em ordem, o resto segue o ponteiro, OP_RETURN é queima', () => {
  const a = deHex('0014' + '11'.repeat(20))
  const b = deHex('0014' + '22'.repeat(20))
  const c = deHex('0014' + '33'.repeat(20))
  const rs = (edicts: Array<[bigint, number]>, pointer: number | null, n: number) => codificar({ edicts: edicts.map(([amount, output]) => ({ id: { block: 840000n, tx: 3n }, amount, output })), pointer })
  const roda = (saidas: Uint8Array[], entra: bigint) => {
    const al = alocar(saidas, new Map([['840000:3', entra]]), decifrar(saidas))
    return [al.porSaida.map((m) => m.get('840000:3') ?? 0n), al.queimado.get('840000:3') ?? 0n] as const
  }
  // dois destinatários, troco, runestone: 250 de entrada, 100 para cada
  let s = [a, b, c, rs([[100n, 4]], 2, 4)]
  assert.deepEqual(roda(s, 250n), [[100n, 100n, 50n, 0n], 0n])
  // entrada EXATA: o troco fica sem Rune
  assert.deepEqual(roda(s, 200n), [[100n, 100n, 0n, 0n], 0n])
  // entrada curta: o SEGUNDO recebe menos (é o que o construtor recusa e o verificador acusa)
  assert.deepEqual(roda(s, 150n), [[100n, 50n, 0n, 0n], 0n])
  // sem ponteiro, a sobra iria para a primeira saída (um destinatário): por isso o ponteiro é obrigatório
  s = [a, b, c, rs([[100n, 4]], null, 4)]
  assert.deepEqual(roda(s, 350n), [[150n, 100n, 100n, 0n], 0n])
  // edict apontando para o OP_RETURN: queima
  s = [a, b, c, rs([[100n, 3]], 2, 4)]
  assert.deepEqual(roda(s, 250n), [[0n, 0n, 150n, 0n], 100n])
  // sem runestone nenhum, tudo vai para a primeira saída
  assert.deepEqual(roda([a, b], 250n), [[250n, 0n], 0n])
  // amount 0 em todas as saídas: divide por igual, o resto para as primeiras
  s = [a, b, c, rs([[0n, 4]], null, 4)]
  assert.deepEqual(roda(s, 100n), [[34n, 33n, 33n, 0n], 0n])
})

test('lote de 100: uma transação, 10.000 para cada, troco de DOG e de BTC preservado, OP_RETURN dentro do padrão', () => {
  const p = pedido(100)
  const l = montarLote(p)
  assert.equal(l.tx.saidas.length, 102)
  assert.equal(l.tx.saidas[101]!.script.length <= OP_RETURN_PADRAO, true)
  assert.equal(l.manifesto.n, 100)
  assert.deepEqual(l.manifesto.totals, { rune_in: unidades(1_000_000n, 5).toString(), rune_paid: (CADA * 100n).toString(), rune_change: '0', sats_in: '210000', sats_out: (210_000 - l.manifesto.fee.sats).toString() })
  assert.equal(l.manifesto.recipients.every((r) => r.amount_units === '1000000000' && r.sats === 546), true)
  assert.equal(BigInt(l.manifesto.change.sats), 210_000n - 54_600n - BigInt(l.manifesto.fee.sats))
  assert.equal(l.manifesto.fee.sats, Math.ceil(l.manifesto.fee.vsize_estimate * 2))
  assert.deepEqual(l.utxos.map((u) => u.kind), ['rune', 'btc'], 'só os UTXOs necessários entram (e ficam travados)')
  // o manifesto tem hash estável, e qualquer mudança (um destinatário, a taxa) muda o hash
  assert.equal(l.hash, hashManifesto(JSON.parse(canonico(l.manifesto))))
  assert.notEqual(l.hash, hashManifesto({ ...l.manifesto, fee: { ...l.manifesto.fee, sats: l.manifesto.fee.sats + 1 } }))
  // a PSBT é lida pelo bitcoinjs-lib e carrega a MESMA transação, com o witness_utxo de cada entrada
  const psbt = bitcoin.Psbt.fromBase64(l.psbt, { network: NET })
  assert.equal(psbt.txInputs.length, 2)
  assert.equal(psbt.txOutputs.length, 102)
  assert.equal(Buffer.from(psbt.data.globalMap.unsignedTx.toBuffer()).toString('hex'), hex(serializar(l.tx)))
  assert.equal(psbt.data.inputs.every((i) => i.witnessUtxo && hex(Uint8Array.from(i.witnessUtxo.script)) === SCRIPT_CAMPANHA), true)
  assert.equal(txDaPsbt(l.psbt).txid, l.txid)
  assert.equal(txidDe(l.tx), l.txid)
  // o verificador independente, a partir dos bytes
  const v = verificarLote(reler(l.tx), politica(p, l.manifesto.fee.vsize_estimate), fatosDe(p))
  assert.deepEqual(v.erros, [])
  assert.equal(v.resumo.rune_troco, '0')
  assert.equal(v.resumo.rune_queimado, '0')
  // a rota alternativa (ord wallet split): o splitfile do mesmo lote, no formato da documentação do ord
  const yaml = splitfileOrd(l.manifesto)
  assert.ok(yaml.startsWith(`outputs:\n- address: ${p.destinatarios[0]!.address}\n  value: 546 sat\n  runes:\n    ${RUNE.name}: 10000\n`))
  assert.equal(yaml.split('- address: ').length - 1, 100)
})

test('lote parcial: o troco de DOG volta para a carteira da campanha pela saída de troco', () => {
  const p = pedido(25)
  const l = montarLote(p)
  const v = verificarLote(reler(l.tx), politica(p, l.manifesto.fee.vsize_estimate), fatosDe(p))
  assert.deepEqual(v.erros, [])
  assert.equal(v.resumo.rune_troco, unidades(750_000n, 5).toString())
  assert.equal(l.manifesto.change.rune_units, unidades(750_000n, 5).toString())
})

test('o construtor PARA em vez de improvisar: saldo, BTC, poeira, taxa, travas, inscrição', () => {
  const recusa = (p: PedidoLote, motivo: string): void => {
    assert.throws(() => montarLote(p), (e: unknown) => e instanceof RecusaLote && e.motivo === motivo, motivo)
  }
  // DOG insuficiente
  recusa(pedido(3, { utxos: [utxo(1, 10_000n, CADA * 2n), utxo(2, 200_000n)] }), 'insufficient_rune')
  // BTC insuficiente: NÃO desconta DOG do destinatário nem reduz a postagem
  recusa(pedido(100, { utxos: [utxo(1, 10_000n, unidades(1_000_000n, 5)), utxo(2, 20_000n)] }), 'insufficient_btc')
  // postagem abaixo da poeira de algum tipo de endereço do lote (legado pede 546)
  recusa(pedido(4, { postagemSats: 330 }), 'postage_below_dust')
  // taxa por vbyte acima do limite aprovado, e taxa total acima do limite aprovado
  recusa(pedido(4, { taxaSatVb: 9 }), 'fee_rate_above_limit')
  recusa(pedido(100, { maxTaxaSats: 500 }), 'fee_above_limit')
  // UTXO travado por outro lote não é selecionado
  recusa(pedido(2, { travados: new Set([`${txidFalso(1)}:0`]) }), 'insufficient_rune')
  // UTXO com inscrição, com outra Rune misturada ou sem confirmação fica de fora
  recusa(pedido(2, { utxos: [utxo(1, 10_000n, unidades(1_000_000n, 5), { inscricoes: ['abci0'] }), utxo(2, 200_000n)] }), 'insufficient_rune')
  recusa(pedido(2, { utxos: [utxo(1, 10_000n, unidades(1_000_000n, 5), { runes: { [RUNE.id]: unidades(1_000_000n, 5), '840000:35': 5n } }), utxo(2, 200_000n)] }), 'insufficient_rune')
  recusa(pedido(2, { utxos: [utxo(1, 10_000n, unidades(1_000_000n, 5), { confirmacoes: 0 }), utxo(2, 200_000n)] }), 'insufficient_rune')
  recusa(pedido(2, { utxos: [utxo(1, 600n, unidades(1_000_000n, 5)), utxo(2, 200_000n, 0n, { inscricoes: ['x'] })] }), 'insufficient_btc')
  // destinatário repetido, endereço de outra rede, a própria carteira da campanha
  const p = pedido(2)
  recusa({ ...p, destinatarios: [p.destinatarios[0]!, { allocation: 'x', address: p.destinatarios[0]!.address }] }, 'recipient_repeated')
  recusa({ ...p, destinatarios: [{ allocation: 'x', address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' }] }, 'recipient_address')
  recusa({ ...p, destinatarios: [{ allocation: 'x', address: CAMPANHA }] }, 'recipient_is_campaign_wallet')
})

test('o verificador acusa cada adulteração: destinatário, valor, runestone, queima, inscrição, troco, taxa', () => {
  const p = pedido(5)
  const l = montarLote(p)
  const base = politica(p, l.manifesto.fee.vsize_estimate)
  const fatos = fatosDe(p)
  const acusa = (tx: Tx, parte: string, pol: Politica = base, f: Map<string, UtxoFato> = fatos): void => {
    const v = verificarLote(reler(tx), pol, f)
    assert.equal(v.ok, false, parte)
    assert.ok(v.erros.some((e) => e.includes(parte)), `${parte}: ${v.erros.join(' | ')}`)
  }
  const com = (mexe: (t: Tx) => void): Tx => {
    const t: Tx = { ...l.tx, entradas: l.tx.entradas.map((e) => ({ ...e })), saidas: l.tx.saidas.map((s) => ({ sats: s.sats, script: s.script.slice() })) }
    mexe(t)
    return t
  }
  const novoRs = (r: Parameters<typeof codificar>[0]) => (t: Tx): void => {
    t.saidas[6]!.script = codificar(r)
  }
  const id = { block: 840000n, tx: 3n }
  assert.deepEqual(verificarLote(reler(l.tx), base, fatos).erros, [])

  // saída com endereço incorreto, e destinatários fora da ordem aprovada
  acusa(com((t) => (t.saidas[2]!.script = scriptDoEndereco(destinatario(1), REDE)!)), 'destinatário 2: a saída não é o endereço aprovado')
  acusa(com((t) => ([t.saidas[0], t.saidas[1]] = [t.saidas[1]!, t.saidas[0]!])), 'destinatário 0: a saída não é o endereço aprovado')
  // a lista aprovada mudou depois de o lote ser montado
  acusa(l.tx, 'destinatário 4', { ...base, destinatarios: [...p.destinatarios.slice(0, 4), { address: destinatario(0) }] })
  acusa(l.tx, 'saídas: 7, esperado 8', { ...base, destinatarios: [...p.destinatarios, { address: destinatario(0) }] })
  // runestone malformado, cenotaph, valor errado, Rune errada, ponteiro num destinatário, edict por saída, queima
  acusa(com((t) => (t.saidas[6]!.script = Uint8Array.from([0x6a, 0x5d, 0x02, 0x00, 0x80]))), 'CENOTAPH')
  acusa(com(novoRs({ edicts: [{ id, amount: CADA, output: 7 }, { id: { block: 840000n, tx: 35n }, amount: 1n, output: 9 }], pointer: 5 })), 'saídas')
  acusa(com(novoRs({ edicts: [{ id, amount: CADA + 1n, output: 7 }], pointer: 5 })), 'edict de 1000000001 unidades')
  acusa(com(novoRs({ edicts: [{ id, amount: CADA / 10n, output: 7 }], pointer: 5 })), 'receberia 100000000 unidades')
  acusa(com(novoRs({ edicts: [{ id: { block: 840000n, tx: 35n }, amount: CADA, output: 7 }], pointer: 5 })), 'edict da Rune 840000:35')
  acusa(com(novoRs({ edicts: [{ id, amount: CADA, output: 7 }], pointer: 0 })), 'ponteiro 0, esperado 5')
  acusa(com(novoRs({ edicts: [{ id, amount: CADA, output: 7 }], pointer: null })), 'ponteiro null')
  acusa(com(novoRs({ edicts: [{ id, amount: CADA, output: 6 }], pointer: 5 })), 'iriam para queima')
  acusa(com(novoRs({ edicts: [], pointer: 5 })), '0 edicts')
  acusa(com((t) => (t.saidas[6]!.script = scriptDoEndereco(destinatario(1), REDE)!)), 'runestone: ausente')
  // troco de Runes incorreto: a saída de troco não é a carteira da campanha
  acusa(com((t) => (t.saidas[5]!.script = scriptDoEndereco(destinatario(1), REDE)!)), 'troco: a saída de troco não é o endereço da campanha')
  // postagem diferente da aprovada, saída extra, taxa acima do limite
  acusa(com((t) => (t.saidas[1]!.sats = 5000n)), 'a postagem aprovada é 546')
  acusa(com((t) => t.saidas.splice(5, 0, { sats: 1000n, script: scriptDoEndereco(destinatario(1), REDE)! })), 'saídas: 8, esperado 7')
  acusa(com((t) => (t.saidas[5]!.sats -= 2000n)), 'acima do limite aprovado de 1000', { ...base, maxTaxaSats: 1000 })
  // valor negativo ou acima de 21 milhões de BTC nem vira bytes
  assert.throws(() => serializar(com((t) => (t.saidas[5]!.sats = -1n))), /fora da faixa/)
  acusa(l.tx, 'sat/vB, acima do limite aprovado', { ...base, maxTaxaSatVb: 1 })
  // os fatos mudaram entre montar e conferir: inscrição apareceu, outra Rune, entrada gasta, saldo menor
  const mudar = (extra: Partial<UtxoFato>): Map<string, UtxoFato> => new Map([...fatos].map(([k, u]) => [k, u.txid === txidFalso(1) ? { ...u, ...extra } : u]))
  acusa(l.tx, 'tem inscrição', base, mudar({ inscricoes: ['abc...i0'] }))
  acusa(l.tx, 'guarda outra Rune (840000:35)', base, mudar({ runes: { [RUNE.id]: unidades(1_000_000n, 5), '840000:35': 9n } }))
  acusa(l.tx, 'o lote precisa de', base, mudar({ runes: { [RUNE.id]: CADA * 4n } }))
  acusa(l.tx, 'sem fato do node/indexador', base, new Map([...fatos].filter(([k]) => !k.startsWith(txidFalso(1)))))
  acusa(l.tx, 'não é da carteira da campanha', base, mudar({ script: '0014' + '77'.repeat(20) }))
  // o indexador não confirma a Rune, ou devolve outra divisibilidade: nada é construído nem enviado
  acusa(l.tx, 'o indexador não confirmou a Rune', { ...base, runeIndexada: null })
  acusa(l.tx, 'divisibilidade 5 no manifesto, 8 no indexador', { ...base, runeIndexada: { id: RUNE.id, divisibility: 8 } })
  acusa(l.tx, 'o indexador devolveu 840000:35', { ...base, runeIndexada: { id: '840000:35', divisibility: 5 } })
  // rede errada: o mesmo lote conferido como mainnet não tem um endereço válido
  acusa(l.tx, 'inválido para mainnet', { ...base, rede: 'mainnet' })
})

test('a transação assinada é a aprovada: mesmo txid, toda entrada com testemunha; qualquer troca muda o txid', () => {
  const p = pedido(3)
  const l = montarLote(p)
  const psbt = bitcoin.Psbt.fromBase64(l.psbt, { network: NET })
  const assinador = { publicKey: Buffer.from(chave.publicKey), sign: (h: Buffer) => Buffer.from(chave.sign(h)) }
  psbt.signAllInputs(assinador)
  psbt.finalizeAllInputs()
  const assinada = lerTx(Uint8Array.from(psbt.extractTransaction().toBuffer()))
  assert.deepEqual(conferirAssinada(assinada, l.txid), [])
  assert.equal(assinada.txid, psbt.extractTransaction().getId(), 'o txid calculado aqui é o do bitcoinjs-lib')
  // o tamanho real fica dentro da estimativa usada para a taxa (a estimativa nunca subestima em mais de 2 vB)
  assert.ok(Math.abs(assinada.vsize - l.manifesto.fee.vsize_estimate) <= 2, `${assinada.vsize} real, ${l.manifesto.fee.vsize_estimate} estimado`)
  const v = verificarLote(assinada, politica(p, assinada.vsize), fatosDe(p))
  assert.deepEqual(v.erros, [])
  // sem assinatura, ou outra transação (um destinatário trocado) assinada pela mesma chave
  assert.ok(conferirAssinada(lerTx(serializar(l.tx)), l.txid).some((e) => e.includes('falta assinatura')))
  const p2 = { ...p, destinatarios: [...p.destinatarios.slice(0, 2), { allocation: 'x', address: destinatario(0) }] }
  const outra = bitcoin.Psbt.fromBase64(montarLote(p2).psbt, { network: NET })
  outra.signAllInputs(assinador)
  outra.finalizeAllInputs()
  assert.ok(conferirAssinada(lerTx(Uint8Array.from(outra.extractTransaction().toBuffer())), l.txid).some((e) => e.includes('o aprovado é')))
})
