// DOG Citizen, pagamento: o runestone. TRÊS peças separadas de propósito:
//   codificar   o que o construtor do lote usa (um edict e o ponteiro);
//   decifrar    leitura INDEPENDENTE do script de saída, com as regras de cenotaph da especificação;
//   alocar      a simulação de para onde cada unidade da Rune vai, como o indexador faria.
// O verificador (verificar.ts) nunca confia no que o construtor "quis" montar: ele decifra os bytes finais e simula.
// Nos testes, o que `codificar` produz é decifrado também pelo scripts/runestone.py da casa, que foi medido igual ao
// `ord decode` em 20.105 transações reais.
//
// Especificação: https://docs.ordinals.com/runes/specification.html (a implementação de referência, `ord`, é a norma).
import { tipoDoScript } from './bitcoin'

export interface IdRune {
  block: bigint
  tx: bigint
}
export interface Edict {
  id: IdRune
  amount: bigint
  output: number
}
export interface Runestone {
  edicts: Edict[]
  pointer: number | null
}

const TAG_BODY = 0n
const TAG_POINTER = 22n
/** as tags PARES que a especificação conhece; qualquer outra par é cenotaph */
const TAGS_PARES = new Set([0n, 2n, 4n, 6n, 8n, 10n, 12n, 14n, 16n, 18n, 20n, 22n])
const U128_MAX = (1n << 128n) - 1n
/** o tamanho máximo de um OP_RETURN na política padrão de retransmissão (MAX_STANDARD_OP_RETURN_SIZE do ord: 83 bytes de script) */
export const OP_RETURN_PADRAO = 83

export function lerIdRune(texto: string): IdRune | null {
  const m = /^([0-9]{1,9}):([0-9]{1,6})$/.exec(texto)
  if (!m) return null
  return { block: BigInt(m[1]!), tx: BigInt(m[2]!) }
}
export const idTexto = (id: IdRune): string => `${id.block}:${id.tx}`

export function leb128(n: bigint): number[] {
  if (n < 0n || n > U128_MAX) throw new Error('inteiro fora de u128')
  const out: number[] = []
  let v = n
  do {
    let b = Number(v & 0x7fn)
    v >>= 7n
    if (v > 0n) b |= 0x80
    out.push(b)
  } while (v > 0n)
  return out
}

/** OP_RETURN OP_13 <payload>: o campo Pointer (se houver), depois Body e os edicts ordenados e em delta. */
export function codificar(r: Runestone): Uint8Array {
  const p: number[] = []
  if (r.pointer !== null) p.push(...leb128(TAG_POINTER), ...leb128(BigInt(r.pointer)))
  if (r.edicts.length) {
    p.push(...leb128(TAG_BODY))
    const ordenados = [...r.edicts].sort((a, b) => (a.id.block === b.id.block ? Number(a.id.tx - b.id.tx) : Number(a.id.block - b.id.block)))
    let ant: IdRune = { block: 0n, tx: 0n }
    for (const e of ordenados) {
      const db = e.id.block - ant.block
      p.push(...leb128(db), ...leb128(db === 0n ? e.id.tx - ant.tx : e.id.tx), ...leb128(e.amount), ...leb128(BigInt(e.output)))
      ant = e.id
    }
  }
  if (p.length > 75) throw new Error('payload do runestone acima de um push direto: fora do desenho deste lote')
  return Uint8Array.from([0x6a, 0x5d, p.length, ...p])
}

export type Decifrado = { tipo: 'nenhum' } | { tipo: 'cenotaph'; motivo: string } | ({ tipo: 'runestone'; camposExtras?: string[] } & Runestone)

/**
 * Decifra o runestone de uma transação: o da PRIMEIRA saída cujo script começa com OP_RETURN OP_13.
 * `scripts` são os scriptPubKey de todas as saídas, em ordem.
 */
export function decifrar(scripts: readonly Uint8Array[]): Decifrado {
  const s = scripts.find((x) => x.length >= 2 && x[0] === 0x6a && x[1] === 0x5d)
  if (!s) return { tipo: 'nenhum' }
  // os pushes de dados depois do OP_13 (opcodes 0 a 78); qualquer outro opcode é cenotaph
  const payload: number[] = []
  let o = 2
  while (o < s.length) {
    const op = s[o++]!
    let n: number
    if (op <= 75) n = op
    else if (op === 76) n = s[o++] ?? -1
    else if (op === 77) {
      n = o + 2 <= s.length ? s[o]! | (s[o + 1]! << 8) : -1
      o += 2
    } else if (op === 78) {
      n = o + 4 <= s.length ? (s[o]! | (s[o + 1]! << 8) | (s[o + 2]! << 16) | (s[o + 3]! << 24)) >>> 0 : -1
      o += 4
    } else return { tipo: 'cenotaph', motivo: 'opcode' }
    if (n < 0 || o + n > s.length) return { tipo: 'cenotaph', motivo: 'push truncado' }
    for (let i = 0; i < n; i++) payload.push(s[o + i]!)
    o += n
  }
  // inteiros LEB128 de até 128 bits (18 bytes, e no 19º byte só 2 bits)
  const ints: bigint[] = []
  let i = 0
  while (i < payload.length) {
    let v = 0n
    let k = 0
    for (;;) {
      if (i >= payload.length) return { tipo: 'cenotaph', motivo: 'varint truncado' }
      const b = payload[i++]!
      if (k === 18 && (b & 0x7c) !== 0) return { tipo: 'cenotaph', motivo: 'varint acima de u128' }
      v |= BigInt(b & 0x7f) << BigInt(7 * k)
      if ((b & 0x80) === 0) break
      k++
      if (k > 18) return { tipo: 'cenotaph', motivo: 'varint longo demais' }
    }
    ints.push(v)
  }
  const campos = new Map<bigint, bigint[]>()
  const edicts: Edict[] = []
  const nSaidas = scripts.length
  let j = 0
  while (j < ints.length) {
    const tag = ints[j++]!
    if (tag === TAG_BODY) {
      let id: IdRune = { block: 0n, tx: 0n }
      const resto = ints.slice(j)
      if (resto.length % 4 !== 0) return { tipo: 'cenotaph', motivo: 'inteiros sobrando no corpo' }
      for (let k = 0; k < resto.length; k += 4) {
        const db = resto[k]!
        const prox: IdRune = { block: id.block + db, tx: db === 0n ? id.tx + resto[k + 1]! : resto[k + 1]! }
        if (prox.block === 0n && prox.tx > 0n) return { tipo: 'cenotaph', motivo: 'id de rune inválido' }
        if (prox.block > 0xffff_ffff_ffff_ffffn || prox.tx > 0xffff_ffffn) return { tipo: 'cenotaph', motivo: 'id de rune fora do tamanho' }
        const saida = resto[k + 3]!
        if (saida > BigInt(nSaidas)) return { tipo: 'cenotaph', motivo: 'saída do edict além das saídas' }
        edicts.push({ id: prox, amount: resto[k + 2]!, output: Number(saida) })
        id = prox
      }
      break
    }
    if (j >= ints.length) return { tipo: 'cenotaph', motivo: 'campo sem valor' }
    const valor = ints[j++]!
    campos.set(tag, [...(campos.get(tag) ?? []), valor])
  }
  for (const tag of campos.keys()) if (tag % 2n === 0n && !TAGS_PARES.has(tag)) return { tipo: 'cenotaph', motivo: `tag par desconhecida ${tag}` }
  // qualquer coisa além de Pointer está fora do que este lote produz: Flags (etching), Mint e os termos não têm lugar aqui.
  // Não é cenotaph pela especificação, mas o verificador recusa (verificar.ts) por não ser o runestone esperado.
  const outros = [...campos.keys()].filter((t) => t !== TAG_POINTER)
  let pointer: number | null = null
  const p = campos.get(TAG_POINTER)
  if (p) {
    if (p[0]! >= BigInt(nSaidas)) return { tipo: 'cenotaph', motivo: 'ponteiro além das saídas' }
    pointer = Number(p[0]!)
  }
  return { tipo: 'runestone', edicts, pointer, ...(outros.length ? { camposExtras: outros.map(String) } : {}) }
}

export interface Alocacao {
  /** unidades por saída (índice da saída -> rune -> unidades); saída OP_RETURN nunca aparece: o que iria para ela é queima */
  porSaida: Array<Map<string, bigint>>
  queimado: Map<string, bigint>
}

/**
 * Para onde vão as Runes das ENTRADAS, pelas regras do protocolo:
 *   - cenotaph: tudo queimado;
 *   - edict com `output` igual ao número de saídas: `amount` para cada saída não OP_RETURN, em ordem, enquanto houver saldo
 *     (com amount 0: o saldo dividido por igual, o resto para as primeiras);
 *   - edict para uma saída: min(amount, saldo); amount 0 leva o saldo inteiro;
 *   - o que sobrar vai para a saída do Pointer; sem Pointer, para a primeira saída não OP_RETURN;
 *   - o que for parar numa saída OP_RETURN é queimado.
 */
export function alocar(scripts: readonly Uint8Array[], entrada: ReadonlyMap<string, bigint>, d: Decifrado): Alocacao {
  const n = scripts.length
  const porSaida: Array<Map<string, bigint>> = scripts.map(() => new Map())
  const queimado = new Map<string, bigint>()
  const soma = (m: Map<string, bigint>, k: string, v: bigint): void => {
    if (v > 0n) m.set(k, (m.get(k) ?? 0n) + v)
  }
  const ehRetorno = (i: number): boolean => tipoDoScript(scripts[i]!) === 'op_return'
  const saldo = new Map(entrada)
  if (d.tipo === 'cenotaph') {
    for (const [k, v] of saldo) soma(queimado, k, v)
    return { porSaida, queimado }
  }
  const dar = (i: number, k: string, v: bigint): void => {
    saldo.set(k, (saldo.get(k) ?? 0n) - v)
    if (ehRetorno(i)) soma(queimado, k, v)
    else soma(porSaida[i]!, k, v)
  }
  if (d.tipo === 'runestone') {
    for (const e of d.edicts) {
      const k = idTexto(e.id)
      const tem = saldo.get(k) ?? 0n
      if (tem <= 0n) continue
      if (e.output === n) {
        const destinos = scripts.map((_, i) => i).filter((i) => !ehRetorno(i))
        if (!destinos.length) continue
        if (e.amount === 0n) {
          const cada = tem / BigInt(destinos.length)
          const resto = Number(tem % BigInt(destinos.length))
          destinos.forEach((i, pos) => dar(i, k, cada + (pos < resto ? 1n : 0n)))
        } else {
          for (const i of destinos) {
            const resta = saldo.get(k) ?? 0n
            if (resta <= 0n) break
            dar(i, k, resta < e.amount ? resta : e.amount)
          }
        }
      } else {
        dar(e.output, k, e.amount === 0n || e.amount > tem ? tem : e.amount)
      }
    }
  }
  const padrao = d.tipo === 'runestone' && d.pointer !== null ? d.pointer : scripts.findIndex((_, i) => !ehRetorno(i))
  for (const [k, v] of saldo) {
    if (v <= 0n) continue
    if (padrao < 0 || ehRetorno(padrao)) soma(queimado, k, v)
    else soma(porSaida[padrao]!, k, v)
  }
  return { porSaida, queimado }
}
