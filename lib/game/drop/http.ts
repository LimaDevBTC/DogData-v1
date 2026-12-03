// ═══════════════════════════════════════════════════════════════════════════
// OS DROPS: o que as rotas repetem. O freio por IP é o de lib/seguranca/freio.ts (janela fixa, folgado: NAT de operadora
// divide IP); o freio por carteira é janela fixa no Upstash (INCR + EXPIRE) e FALHA FECHADO, como o dos DC Points.
// ═══════════════════════════════════════════════════════════════════════════
import type { NextRequest } from 'next/server'
import { redisClient } from '@/lib/upstash'
import { passouDoTeto } from '@/lib/seguranca/freio'
import { supabase } from '@/lib/supabase'
import { holderDoMint } from '@/lib/dog/licence-lot-supabase'
import { dropStore } from './store'
import { segredoDoDrop } from './lugar'
import type { DropDeps } from './service'

export { json, rateLimited, readBody, unauthenticated, unavailable, walletOf } from '@/lib/game/points/http'

/** os tetos por minuto: o jogo pinga a cada 5 s (12/min), o claim é uma tentativa por vez */
export const RATE_DROP = { ping: 30, claim: 10 } as const
export const IP_DROP = { read: 240, ping: 240, claim: 60, history: 60 } as const

/** true = passou do teto desta carteira. Lança se o Redis não responde (a rota responde 503). */
export async function carteiraPassouDoTeto(bucket: keyof typeof RATE_DROP, wallet: string): Promise<boolean> {
  const key = `dcd:rl:${bucket}:${wallet}`
  const n = await redisClient.incr(key)
  if (n === 1) await redisClient.expire(key, 60)
  return n > RATE_DROP[bucket]
}

export const ipPassouDoTeto = (req: NextRequest, bucket: keyof typeof IP_DROP) => passouDoTeto(req, `drop:${bucket}`, IP_DROP[bucket])

/** as dependências de verdade (banco, relógio, segredo e mint) */
export function depsDeVerdade(signal?: AbortSignal): DropDeps {
  return {
    store: dropStore(supabase, signal),
    now: () => Date.now(),
    segredo: segredoDoDrop(),
    holder: (wallet) => holderDoMint(wallet),
  }
}

