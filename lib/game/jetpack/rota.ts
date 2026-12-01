// A rota /api/dogcity/jetpack, com os fios por argumento (a chave de ligar, a sessao, o freio, a store, o relogio): assim
// rota.test.ts prova o contrato inteiro sem rede. app/api/dogcity/jetpack/route.ts so' liga os fios de verdade.
//
// O CONTRATO (o jogo foi escrito contra isto: dogcity-mundo src/jetpack)
//   Toda resposta e' JSON com `Cache-Control: no-store`.
//   Desligada (DOGCITY_JETPACK diferente de '1'): 503 { error: 'disabled' } em todo metodo, antes de sessao e de banco.
//   Sem sessao de carteira verificada (cookie dg_wallet): 401 { error: 'unauthenticated' }. Falha FECHADA.
//
//   GET  -> 200 { enabled: true, serverTime, dayQuotaMs, remainingMs, resetAt, flying, leaseEndsAt, safe }
//           (a Leitura do rules.ts; nunca leva o id do voo)
//   POST -> corpo JSON de ate' 1 KB (o Content-Type nao importa: o `navigator.sendBeacon` do pouso manda text/plain)
//     { op: 'start', nonce, pos: { x, y, z } }       -> 200 { ok: true, flightId, leftMs, grantedMs, leaseMs, beatMs, serverTime, remainingMs, resetAt }
//     { op: 'beat', flightId, pos: { x, y, z }, agl } -> 200 { ok: true, leftMs, remainingMs, serverTime, resetAt, land }
//     { op: 'end', flightId }                        -> 200 { ok: true, chargedMs, remainingMs, serverTime, resetAt }
//
//   Os erros: 400 { error: 'invalid' } (corpo que nao e' JSON de objeto, op desconhecida, pedido que a regra recusa)
//             403 { error: 'exhausted', remainingMs: 0, resetAt }      403 { error: 'forbidden' } (pedido de outro site)
//             409 { error: 'busy', retryInMs }                         410 { error: 'gone' }
//             413 { error: 'too_large' }                               422 { error: 'rejected', reason }
//             429 { error: 'rate_limited' } + Retry-After (o freio: NAO toca no estado)
//             503 { error: 'retry' } (a troca perdeu TENTATIVAS vezes, estado guardado invalido, banco ou Redis fora, prazo)
//
//   Os freios por jogador (Redis SET NX EX, como a corrida): start 1 a cada 2 s, beat 1 a cada 1 s. O `end` nao tem
//   freio: repetir o pouso nao cobra nada (a regra e' idempotente). Redis fora = 503 (o freio falha FECHADO).
import { NextResponse, type NextRequest } from 'next/server'
import { comPrazo } from '@/lib/api/prazo'
import { lerJsonComTeto } from '@/lib/seguranca/freio'
import { beat, end, start, status, type Deps, type Resposta } from './service'

export interface Fios {
  /** a chave de ligar: process.env.DOGCITY_JETPACK === '1' */
  ligado: () => boolean
  /** a chave da cota do jogador da sessao verificada (player.ts), ou null */
  jogador: (req: NextRequest) => Promise<string | null>
  /** SET NX com expiracao: true = passou (a chave nao existia). Lanca se o Redis nao responde */
  freio: (chave: string, segundos: number) => Promise<boolean>
  servico: Deps
  /** o relogio do servidor (ms), lido UMA vez por pedido */
  agora: () => number
}

export const CORPO_MAX_BYTES = 1024
export const FREIO_S = { start: 2, beat: 1 } as const
/** Prazo da rota (regra da casa: rota tem prazo). Bem abaixo do arrendamento do voo (12 s): estourou, o cliente repete a batida a tempo. */
export const PRAZO_MS = { leitura: 5_000, escrita: 6_000 } as const

const SEM_CACHE = { 'Cache-Control': 'no-store' } as const

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): NextResponse =>
  NextResponse.json(body, { status, headers: { ...SEM_CACHE, ...headers } })

const resposta = (r: Resposta): NextResponse => json(r.body, r.status)
const desligada = (): NextResponse => json({ error: 'disabled' }, 503)
const repetir = (): NextResponse => json({ error: 'retry' }, 503)
const freada = (segundos: number): NextResponse => json({ error: 'rate_limited' }, 429, { 'Retry-After': String(segundos) })

export function criarRota(f: Fios): { GET(req: NextRequest): Promise<NextResponse>; POST(req: NextRequest): Promise<NextResponse> } {
  return {
    async GET(req) {
      if (!f.ligado()) return desligada()
      const agora = f.agora()
      return comPrazo(
        async () => {
          const jogador = await f.jogador(req)
          if (!jogador) return json({ error: 'unauthenticated' }, 401)
          const r = await status(f.servico, jogador, agora)
          return r.status === 200 ? json({ enabled: true, ...r.body }) : resposta(r)
        },
        { ms: PRAZO_MS.leitura, falha: repetir },
      )
    },

    async POST(req) {
      if (!f.ligado()) return desligada()
      const agora = f.agora()
      return comPrazo(
        async () => {
          // a sessao e' um cookie SameSite=Lax; isto e' a segunda tranca (a mesma de lib/phone/http.ts)
          if (req.headers.get('sec-fetch-site') === 'cross-site') return json({ error: 'forbidden' }, 403)
          const jogador = await f.jogador(req)
          if (!jogador) return json({ error: 'unauthenticated' }, 401)
          const lido = await lerJsonComTeto(req, CORPO_MAX_BYTES)
          if (!lido.ok) return lido.status === 413 ? json({ error: 'too_large' }, 413) : json({ error: 'invalid' }, 400)
          const corpo = lido.valor
          if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return json({ error: 'invalid' }, 400)
          switch ((corpo as Record<string, unknown>).op) {
            case 'start':
              if (!(await f.freio(`jetpack:rl:start:${jogador}`, FREIO_S.start))) return freada(FREIO_S.start)
              return resposta(await start(f.servico, jogador, corpo, agora))
            case 'beat':
              if (!(await f.freio(`jetpack:rl:beat:${jogador}`, FREIO_S.beat))) return freada(FREIO_S.beat)
              return resposta(await beat(f.servico, jogador, corpo, agora))
            case 'end':
              return resposta(await end(f.servico, jogador, corpo, agora))
            default:
              return json({ error: 'invalid' }, 400)
          }
        },
        { ms: PRAZO_MS.escrita, falha: repetir },
      )
    },
  }
}
