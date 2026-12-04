import { EVENTO_EM, PORTAS_EM, SEED_HEIGHT } from './config'
import { founders, PRIZES, sortear, type DrawWinner } from './sorteio'

const HASH_RE = /^[0-9a-fA-F]{64}$/
const SOURCES = ['https://mempool.space/api/block-height/', 'https://blockstream.info/api/block-height/'] as const
export const SOURCE_TIMEOUT_MS = 4_000

export type FetchLike = (input: string, init?: RequestInit) => Promise<Pick<Response, 'ok' | 'text'>>
export type HandleLookup = (addresses: string[]) => Promise<Map<string, string>>
export type PublicWinner = DrawWinner & { handle: string | null }

async function hashFrom(source: string, height: number, fetchImpl: FetchLike): Promise<string | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), SOURCE_TIMEOUT_MS)
  try {
    const response = await fetchImpl(`${source}${height}`, { signal: controller.signal })
    if (!response.ok) return null
    const hash = (await response.text()).trim()
    return HASH_RE.test(hash) ? hash.toLowerCase() : null
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

/** Só revela a semente se as duas fontes públicas responderem e concordarem. */
export async function seedHashAt(height: number, fetchImpl: FetchLike = fetch): Promise<string | null> {
  if (!Number.isSafeInteger(height) || height < 0) return null
  const [mempool, blockstream] = await Promise.all(SOURCES.map((source) => hashFrom(source, height, fetchImpl)))
  return mempool !== null && mempool === blockstream ? mempool : null
}

export async function foundersDraw(opts: {
  fetchImpl?: FetchLike
  handles?: HandleLookup
  now?: () => Date
  seedHeight?: number | null
} = {}) {
  const seedHeight = opts.seedHeight === undefined ? SEED_HEIGHT : opts.seedHeight
  const seedHash = seedHeight === null ? null : await seedHashAt(seedHeight, opts.fetchImpl)
  let winners: PublicWinner[] | null = null

  if (seedHash) {
    const drawn = sortear(seedHash, founders)
    let handles = new Map<string, string>()
    if (opts.handles) {
      try {
        handles = await opts.handles(drawn.map((winner) => winner.address))
      } catch {
        // O perfil é decorativo: a prova pública do sorteio continua disponível.
      }
    }
    winners = drawn.map((winner) => {
      const handle = handles.get(winner.address)
      return { ...winner, handle: handle ? `@${handle.replace(/^@/, '')}` : null }
    })
  }

  return {
    eventAt: EVENTO_EM,
    doorsAt: PORTAS_EM,
    prizes: PRIZES.map(({ id, round }) => ({ id, round })),
    founders: founders.length,
    seedHeight,
    seedHash,
    winners,
    now: (opts.now ?? (() => new Date()))().toISOString(),
  }
}
