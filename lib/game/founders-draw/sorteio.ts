import { createHash } from 'node:crypto'
import foundersData from '@/public/data/founders-972336.json'

export type Founder = {
  n: number
  address: string
  dog: number
  btc_dog: number
}

export const PRIZES = [
  { id: 'dog_motors_supercar', round: 1 },
  { id: 'custom_building', round: 2 },
  { id: 'black_cyber_dog', round: 3 },
  { id: 'runestone', round: 4 },
] as const

export type DrawWinner = {
  round: number
  prize: (typeof PRIZES)[number]['id']
  n: number
  address: string
}

/** A lista pública congelada no bloco 972336, em sua ordem pública `n`. */
export const founders: readonly Founder[] = Object.freeze(
  foundersData.founders.slice().sort((a, b) => a.n - b.n),
)

const HASH_RE = /^[0-9a-fA-F]{64}$/

/**
 * O sorteio público dos Founders. Não acessa rede, relógio, ambiente nem banco.
 * Cada rodada usa o hash do bloco em minúsculas e retira o vencedor antes da
 * seguinte. Entradas ambíguas (hash ruim ou carteira repetida) falham fechadas.
 */
export function sortear(blockHashHex: string, participantes: readonly Founder[] = founders): DrawWinner[] {
  if (typeof blockHashHex !== 'string' || !HASH_RE.test(blockHashHex)) {
    throw new Error('invalid block hash: expected 64 hexadecimal characters')
  }
  if (participantes.length < PRIZES.length) throw new Error('not enough founders')

  const restantes = participantes.slice().sort((a, b) => a.n - b.n)
  const carteiras = new Set<string>()
  for (const f of restantes) {
    if (!Number.isSafeInteger(f.n) || f.n < 1 || typeof f.address !== 'string' || !f.address) {
      throw new Error('invalid founder')
    }
    const address = f.address.toLowerCase()
    if (carteiras.has(address)) throw new Error('duplicate founder address')
    carteiras.add(address)
  }

  const seed = blockHashHex.toLowerCase()
  return PRIZES.map(({ id: prize, round }) => {
    const h = createHash('sha256').update(`${seed}:${round}`, 'utf8').digest('hex')
    const idx = Number(BigInt(`0x${h}`) % BigInt(restantes.length))
    const [winner] = restantes.splice(idx, 1)
    return { round, prize, n: winner.n, address: winner.address }
  })
}
