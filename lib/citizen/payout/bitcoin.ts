// DOG Citizen, pagamento: o mínimo de Bitcoin que o lote precisa, escrito à mão e conferido contra o bitcoinjs-lib nos testes
// (payout.test.ts): endereço <-> script, poeira por tipo de saída, a transação crua (montar e ler) e a PSBT v0 sem assinatura.
//
// NENHUMA CHAVE PASSA POR AQUI. Este código monta e confere; quem assina é a carteira do operador, fora dele.
import { createHash } from 'node:crypto'

export type Rede = 'mainnet' | 'testnet' | 'signet' | 'regtest'
export type TipoScript = 'p2wpkh' | 'p2wsh' | 'p2tr' | 'p2pkh' | 'p2sh' | 'op_return' | 'outro'

const HRP: Record<Rede, string> = { mainnet: 'bc', testnet: 'tb', signet: 'tb', regtest: 'bcrt' }
const V_P2PKH: Record<Rede, number> = { mainnet: 0x00, testnet: 0x6f, signet: 0x6f, regtest: 0x6f }
const V_P2SH: Record<Rede, number> = { mainnet: 0x05, testnet: 0xc4, signet: 0xc4, regtest: 0xc4 }

export const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex')
export const deHex = (h: string): Uint8Array => {
  if (!/^([0-9a-f]{2})*$/i.test(h)) throw new Error('hex inválido')
  return Uint8Array.from(Buffer.from(h, 'hex'))
}
export const sha256 = (b: Uint8Array): Uint8Array => Uint8Array.from(createHash('sha256').update(b).digest())
export const sha256d = (b: Uint8Array): Uint8Array => sha256(sha256(b))
const junta = (...partes: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(partes.reduce((s, p) => s + p.length, 0))
  let o = 0
  for (const p of partes) {
    out.set(p, o)
    o += p.length
  }
  return out
}

// ── bech32 / bech32m (BIP-173 e BIP-350) ─────────────────────────────────────────────────────────────────────────
const ALFA = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const GER = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
function polymod(v: number[]): number {
  let chk = 1
  for (const x of v) {
    const topo = chk >>> 25
    chk = ((chk & 0x1ffffff) << 5) ^ x
    for (let i = 0; i < 5; i++) if ((topo >>> i) & 1) chk ^= GER[i]!
  }
  return chk >>> 0
}
const hrpExp = (hrp: string): number[] => [...[...hrp].map((c) => c.charCodeAt(0) >>> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)]
function bits(dados: number[], de: number, para: number, encher: boolean): number[] | null {
  let acc = 0
  let n = 0
  const out: number[] = []
  const max = (1 << para) - 1
  // o acumulador só guarda os bits que ainda não saíram (as operações de bit do JS são de 32 bits)
  const maxAcc = (1 << (de + para - 1)) - 1
  for (const v of dados) {
    if (v < 0 || v >> de) return null
    acc = ((acc << de) | v) & maxAcc
    n += de
    while (n >= para) {
      n -= para
      out.push((acc >> n) & max)
    }
  }
  if (encher) {
    if (n > 0) out.push((acc << (para - n)) & max)
  } else if (n >= de || (acc << (para - n)) & max) return null
  return out
}

function lerSegwit(endereco: string, rede: Rede): { versao: number; programa: Uint8Array } | null {
  if (endereco !== endereco.toLowerCase() && endereco !== endereco.toUpperCase()) return null
  const a = endereco.toLowerCase()
  const pos = a.lastIndexOf('1')
  if (pos < 1 || pos + 7 > a.length || a.length > 90) return null
  const hrp = a.slice(0, pos)
  if (hrp !== HRP[rede]) return null
  const dados: number[] = []
  for (const c of a.slice(pos + 1)) {
    const i = ALFA.indexOf(c)
    if (i < 0) return null
    dados.push(i)
  }
  const soma = polymod([...hrpExp(hrp), ...dados])
  const versao = dados[0]!
  // v0 é bech32 (constante 1); v1 em diante é bech32m (0x2bc830a3). O contrário é endereço inválido
  if (!((versao === 0 && soma === 1) || (versao > 0 && soma === 0x2bc830a3))) return null
  const prog = bits(dados.slice(1, -6), 5, 8, false)
  if (!prog) return null
  return { versao, programa: Uint8Array.from(prog) }
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
function lerBase58Check(s: string): Uint8Array | null {
  let n = 0n
  for (const c of s) {
    const i = B58.indexOf(c)
    if (i < 0) return null
    n = n * 58n + BigInt(i)
  }
  const corpo: number[] = []
  while (n > 0n) {
    corpo.unshift(Number(n & 0xffn))
    n >>= 8n
  }
  for (const c of s) {
    if (c !== '1') break
    corpo.unshift(0)
  }
  if (corpo.length !== 25) return null
  const b = Uint8Array.from(corpo)
  const soma = sha256d(b.slice(0, 21))
  for (let i = 0; i < 4; i++) if (soma[i] !== b[21 + i]) return null
  return b.slice(0, 21)
}

/** O scriptPubKey de um endereço NESTA rede, ou null. Só os tipos conhecidos: versão de testemunha futura é recusada. */
export function scriptDoEndereco(endereco: string, rede: Rede): Uint8Array | null {
  const s = lerSegwit(endereco, rede)
  if (s) {
    if (s.versao === 0 && (s.programa.length === 20 || s.programa.length === 32)) return junta(Uint8Array.of(0x00, s.programa.length), s.programa)
    if (s.versao === 1 && s.programa.length === 32) return junta(Uint8Array.of(0x51, 0x20), s.programa)
    return null
  }
  const b = lerBase58Check(endereco)
  if (!b) return null
  if (b[0] === V_P2PKH[rede]) return junta(Uint8Array.of(0x76, 0xa9, 0x14), b.slice(1), Uint8Array.of(0x88, 0xac))
  if (b[0] === V_P2SH[rede]) return junta(Uint8Array.of(0xa9, 0x14), b.slice(1), Uint8Array.of(0x87))
  return null
}

export function tipoDoScript(s: Uint8Array): TipoScript {
  if (s.length === 22 && s[0] === 0x00 && s[1] === 0x14) return 'p2wpkh'
  if (s.length === 34 && s[0] === 0x00 && s[1] === 0x20) return 'p2wsh'
  if (s.length === 34 && s[0] === 0x51 && s[1] === 0x20) return 'p2tr'
  if (s.length === 25 && s[0] === 0x76 && s[1] === 0xa9 && s[2] === 0x14 && s[23] === 0x88 && s[24] === 0xac) return 'p2pkh'
  if (s.length === 23 && s[0] === 0xa9 && s[1] === 0x14 && s[22] === 0x87) return 'p2sh'
  if (s.length >= 1 && s[0] === 0x6a) return 'op_return'
  return 'outro'
}

/**
 * O limite de poeira de cada tipo de saída na política padrão do Bitcoin Core (dustrelayfee de 3 sat/vB sobre o tamanho da
 * saída mais o da entrada que a gastaria). É o PISO: a postagem aprovada tem de ficar em ou acima dele, por saída.
 * Fonte da conta: GetDustThreshold em src/policy/policy.cpp. Um node com -dustrelayfee diferente tem outro piso: por isso
 * o lote assinado ainda passa por `testmempoolaccept` no node do operador antes de qualquer envio.
 */
export const POEIRA: Record<Exclude<TipoScript, 'op_return' | 'outro'>, number> = { p2wpkh: 294, p2wsh: 330, p2tr: 330, p2pkh: 546, p2sh: 540 }

/** vbytes de uma ENTRADA assinada, por tipo (só os que a carteira da campanha pode ter: segwit). Estimativa para a taxa. */
export const VB_ENTRADA: Partial<Record<TipoScript, number>> = { p2wpkh: 68, p2tr: 57.5 }

// ── transação ────────────────────────────────────────────────────────────────────────────────────────────────────
export interface Entrada {
  txid: string
  vout: number
  sequence: number
}
export interface Saida {
  sats: bigint
  script: Uint8Array
}
export interface Tx {
  version: number
  locktime: number
  entradas: Entrada[]
  saidas: Saida[]
}

export function varint(n: number): Uint8Array {
  if (n < 0xfd) return Uint8Array.of(n)
  if (n <= 0xffff) return Uint8Array.of(0xfd, n & 0xff, n >> 8)
  return Uint8Array.of(0xfe, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff)
}
const u32 = (n: number): Uint8Array => Uint8Array.of(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff)
const u64 = (n: bigint): Uint8Array => {
  const b = new Uint8Array(8)
  let v = n
  for (let i = 0; i < 8; i++) {
    b[i] = Number(v & 0xffn)
    v >>= 8n
  }
  return b
}
const invertido = (h: string): Uint8Array => deHex(h).reverse()

/** a transação SEM testemunha (é dela que sai o txid) */
export function serializar(tx: Tx): Uint8Array {
  const p: Uint8Array[] = [u32(tx.version), varint(tx.entradas.length)]
  for (const e of tx.entradas) p.push(invertido(e.txid), u32(e.vout), Uint8Array.of(0), u32(e.sequence))
  p.push(varint(tx.saidas.length))
  for (const s of tx.saidas) {
    if (s.sats < 0n || s.sats > 2_100_000_000_000_000n) throw new Error('valor de saída fora da faixa')
    p.push(u64(s.sats), varint(s.script.length), s.script)
  }
  p.push(u32(tx.locktime))
  return junta(...p)
}
export const txidDe = (tx: Tx): string => hex(sha256d(serializar(tx)).reverse())

export interface TxLida extends Tx {
  txid: string
  /** cada entrada tem testemunha não vazia (assinada, para entradas segwit) */
  assinada: boolean
  /** scriptSig de cada entrada (vazio em segwit nativo) */
  scriptSigs: Uint8Array[]
  vsize: number
}

/** Lê uma transação crua (com ou sem testemunha). Lança se sobrar ou faltar byte. */
export function lerTx(bruto: Uint8Array): TxLida {
  let o = 0
  const pega = (n: number): Uint8Array => {
    if (o + n > bruto.length) throw new Error('transação truncada')
    const b = bruto.slice(o, o + n)
    o += n
    return b
  }
  const le32 = (): number => {
    const b = pega(4)
    return (b[0]! | (b[1]! << 8) | (b[2]! << 16) | (b[3]! << 24)) >>> 0
  }
  const le64 = (): bigint => pega(8).reduceRight((s, x) => (s << 8n) | BigInt(x), 0n)
  const leVar = (): number => {
    const p = pega(1)[0]!
    if (p < 0xfd) return p
    if (p === 0xfd) {
      const b = pega(2)
      return b[0]! | (b[1]! << 8)
    }
    if (p === 0xfe) return le32()
    throw new Error('varint grande demais')
  }
  const version = le32()
  let segwit = false
  if (bruto[o] === 0x00 && bruto[o + 1] === 0x01) {
    segwit = true
    o += 2
  }
  const entradas: Entrada[] = []
  const scriptSigs: Uint8Array[] = []
  const nIn = leVar()
  for (let i = 0; i < nIn; i++) {
    const txid = hex(pega(32).reverse())
    const vout = le32()
    scriptSigs.push(pega(leVar()))
    entradas.push({ txid, vout, sequence: le32() })
  }
  const saidas: Saida[] = []
  const nOut = leVar()
  for (let i = 0; i < nOut; i++) {
    const sats = le64()
    saidas.push({ sats, script: pega(leVar()) })
  }
  let assinada = nIn > 0
  if (segwit) {
    for (let i = 0; i < nIn; i++) {
      const itens = leVar()
      for (let k = 0; k < itens; k++) pega(leVar())
      if (itens === 0 && scriptSigs[i]!.length === 0) assinada = false
    }
  } else if (scriptSigs.some((s) => s.length === 0)) assinada = false
  const locktime = le32()
  if (o !== bruto.length) throw new Error('bytes sobrando depois da transação')
  const tx: Tx = { version, locktime, entradas, saidas }
  const base = serializar(tx).length
  const peso = base * 3 + bruto.length
  return { ...tx, txid: txidDe(tx), assinada, scriptSigs, vsize: Math.ceil(peso / 4) }
}

// ── PSBT v0 sem assinatura (BIP-174) ─────────────────────────────────────────────────────────────────────────────
export interface UtxoPsbt {
  sats: bigint
  script: Uint8Array
  /** chave interna taproot (32 bytes, hex), quando a carteira que assina precisa dela na PSBT */
  tapInternalKey?: string
}
const par = (chave: Uint8Array, valor: Uint8Array): Uint8Array => junta(varint(chave.length), chave, varint(valor.length), valor)

/** PSBT com a transação sem assinatura e o `witness_utxo` de cada entrada (todas segwit). Base64. */
export function montarPsbt(tx: Tx, utxos: readonly UtxoPsbt[]): string {
  if (utxos.length !== tx.entradas.length) throw new Error('um utxo por entrada')
  const p: Uint8Array[] = [Uint8Array.of(0x70, 0x73, 0x62, 0x74, 0xff), par(Uint8Array.of(0x00), serializar(tx)), Uint8Array.of(0x00)]
  for (const u of utxos) {
    p.push(par(Uint8Array.of(0x01), junta(u64(u.sats), varint(u.script.length), u.script)))
    if (u.tapInternalKey) p.push(par(Uint8Array.of(0x17), deHex(u.tapInternalKey)))
    p.push(Uint8Array.of(0x00))
  }
  for (let i = 0; i < tx.saidas.length; i++) p.push(Uint8Array.of(0x00))
  return Buffer.from(junta(...p)).toString('base64')
}

/** A transação sem assinatura de dentro de uma PSBT v0 (a chave global 0x00). Lança se não achar. */
export function txDaPsbt(base64: string): TxLida {
  const b = Uint8Array.from(Buffer.from(base64, 'base64'))
  if (hex(b.slice(0, 5)) !== '70736274ff') throw new Error('não é uma PSBT')
  let o = 5
  const leVar = (): number => {
    const p = b[o++]!
    if (p < 0xfd) return p
    if (p === 0xfd) {
      const v = b[o]! | (b[o + 1]! << 8)
      o += 2
      return v
    }
    throw new Error('PSBT: varint grande demais')
  }
  for (;;) {
    const kl = leVar()
    if (kl === 0) break
    const chave = b.slice(o, o + kl)
    o += kl
    const vl = leVar()
    const valor = b.slice(o, o + vl)
    o += vl
    if (kl === 1 && chave[0] === 0x00) return lerTx(valor)
  }
  throw new Error('PSBT sem a transação global')
}
