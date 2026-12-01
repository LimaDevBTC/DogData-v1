// A COTA DO JETPACK no servidor: as quatro operacoes (status, start, beat, end) sobre a linha do jogador. As REGRAS sao
// as do rules.ts (copia do jogo, conferida por igualdade.test.ts); aqui so' mora o ciclo de gravacao:
//
//   le a linha -> confere o que veio do banco (estadoValido) -> roda a regra com o relogio do SERVIDOR (`agora`, que a
//   rota tira uma vez por pedido; o cliente nunca manda tempo) -> grava com compara-e-troca -> perdeu a corrida: relê e
//   refaz, ate' TENTATIVAS vezes; depois responde 503 `retry`.
//
// O que isto garante:
//   - a regra SEMPRE devolve o estado a gravar, ate' no erro (um voo morto pode ter sido cobrado e fechado); mudou, grava.
//     Nao mudou (leitura de quem nao tem voo morto, `busy`, `gone`, pouso repetido), nao grava nada;
//   - linha que nao existe = `estadoInicial(agora)` (quem nunca voou tem a cota do dia inteira) e nao e' criada por leitura;
//   - estado guardado que nao passa no `estadoValido` FALHA FECHADO (503 `retry`, nada e' gravado): linha estragada nunca
//     vira cota cheia;
//   - a resposta so' sai depois da gravacao entrar: o cliente nunca recebe um voo que o banco nao guardou.
//
// Sem rede e sem relogio aqui: a store e o gerador de id vem por `deps`, `agora` por argumento (service.test.ts).
import { isDeepStrictEqual } from 'node:util'
import { enderecoCurto } from '@/lib/seguranca/evento'
import { bater, encerrar, estadoInicial, estadoValido, iniciar, leitura, proximoReset, reconciliar, type EstadoCota, type Resultado } from './rules'
import type { JetpackStore } from './store'

export interface Deps {
  store: JetpackStore
  /** o id do voo, sorteado no servidor (crypto.randomUUID na rota) */
  novoId: () => string
  /**
   * O regime livre da fase de teste: com true os voos abrem sem cobrar a cota (rules.ts). Quem decide e' o servidor (uma
   * variavel de ambiente dele, DOGCITY_JETPACK_UNLIMITED=1), nunca o pedido do cliente. Ausente = cota de verdade.
   */
  livre?: () => boolean
}

export interface Resposta {
  status: number
  body: Record<string, unknown>
}

/** quantas vezes um pedido refaz a conta quando outro grava antes dele */
export const TENTATIVAS = 4

const repetir = (): Resposta => ({ status: 503, body: { error: 'retry' } })

interface Passo {
  estado: EstadoCota
  resposta: Resposta
}

async function operar(deps: Deps, playerId: string, agora: number, passo: (e: EstadoCota) => Passo): Promise<Resposta> {
  for (let i = 0; i < TENTATIVAS; i++) {
    const linha = await deps.store.load(playerId)
    let antes: EstadoCota
    if (linha === null) antes = estadoInicial(agora)
    else if (estadoValido(linha.state)) antes = linha.state
    else {
      console.error('[jetpack] estado guardado invalido, pedido recusado', enderecoCurto(playerId))
      return repetir()
    }
    const { estado, resposta } = passo(antes)
    if (isDeepStrictEqual(estado, antes)) return resposta
    if (await deps.store.save(playerId, estado, linha === null ? null : linha.version)) return resposta
  }
  return repetir()
}

/** o resultado da regra na resposta da rota (o contrato com o jogo: src/jetpack do dogcity-mundo) */
function traduzir<T extends object>(r: Resultado<T>, agora: number): Resposta {
  switch (r.erro) {
    case null:
      return { status: 200, body: { ok: true, ...r.ok } }
    case 'invalid':
      return { status: 400, body: { error: 'invalid' } }
    case 'busy':
      return { status: 409, body: { error: 'busy', retryInMs: r.tenteEmMs ?? 0 } }
    case 'exhausted':
      return { status: 403, body: { error: 'exhausted', remainingMs: 0, resetAt: proximoReset(agora) } }
    case 'gone':
      return { status: 410, body: { error: 'gone' } }
    case 'rejected':
      return { status: 422, body: { error: 'rejected', reason: r.motivo ?? null } }
  }
}

const passoDe = <T extends object>(r: Resultado<T>, agora: number): Passo => ({ estado: r.estado, resposta: traduzir(r, agora) })

const campo = (corpo: unknown, nome: string): unknown => (corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? (corpo as Record<string, unknown>)[nome] : undefined)

/**
 * A leitura: quanto resta hoje, quando zera, se ha' voo aberto. Nunca devolve o id do voo. Se o acerto mudou o estado
 * (um voo morto foi cobrado e fechado, o dia virou), GRAVA antes de responder.
 */
export function status(deps: Deps, playerId: string, agora: number): Promise<Resposta> {
  return operar(deps, playerId, agora, (e) => {
    const estado = reconciliar(e, agora).estado
    return { estado, resposta: { status: 200, body: { ...leitura(estado, agora, deps.livre?.() === true) } } }
  })
}

/** Abre o voo. O id e' do servidor; do corpo so' entram `nonce` (o carimbo da aba) e `pos`. */
export function start(deps: Deps, playerId: string, corpo: unknown, agora: number): Promise<Resposta> {
  const id = deps.novoId()
  return operar(deps, playerId, agora, (e) => passoDe(iniciar(e, { id, nonce: campo(corpo, 'nonce'), pos: campo(corpo, 'pos') }, agora, deps.livre?.() === true), agora))
}

/** A batida: cobra o tempo do servidor desde a ultima cobranca, confere a amostra, renova o arrendamento. */
export function beat(deps: Deps, playerId: string, corpo: unknown, agora: number): Promise<Resposta> {
  return operar(deps, playerId, agora, (e) =>
    passoDe(bater(e, { flightId: campo(corpo, 'flightId'), pos: campo(corpo, 'pos'), agl: campo(corpo, 'agl') }, agora, deps.livre?.() === true), agora),
  )
}

/** O pouso: cobra ate' agora e fecha. Repetido, ou para um voo que ja' fechou, responde ok sem cobrar. */
export function end(deps: Deps, playerId: string, corpo: unknown, agora: number): Promise<Resposta> {
  return operar(deps, playerId, agora, (e) => passoDe(encerrar(e, { flightId: campo(corpo, 'flightId') }, agora), agora))
}
