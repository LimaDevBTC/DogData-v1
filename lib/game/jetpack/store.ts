// A COTA DO JETPACK: onde a linha do jogador mora. UMA linha por jogador (o estado inteiro do rules.ts em jsonb) com uma
// VERSAO. Toda gravacao e' compara-e-troca: quem grava diz a versao que leu, e a gravacao so' entra se a linha ainda
// estiver nela. Duas abas, dois aparelhos ou duas funcoes da Vercel nunca gastam a mesma cota nem perdem uma cobranca:
// quem perdeu a corrida relê e refaz a conta (service.ts).
//
// O `state` de `load` e' `unknown` de proposito: veio do armazenamento e so' vira EstadoCota depois do `estadoValido`
// (service.ts, falha FECHADA).
import type { EstadoCota } from './rules'

export interface LinhaCota {
  state: unknown
  /** inteiro >= 1; sobe 1 a cada gravacao */
  version: number
}

export interface JetpackStore {
  /** a linha do jogador, ou null se ele nunca voou. Erro do armazenamento LANCA (a rota responde 503) */
  load(playerId: string): Promise<LinhaCota | null>
  /**
   * Grava o estado. `expectedVersion` null = a linha nao existia (insere com a versao 1); senao troca so' se a linha
   * ainda esta' em `expectedVersion` (e ela passa a `expectedVersion + 1`).
   * false = outro gravou antes (nada mudou): releia e refaca. Erro do armazenamento LANCA.
   */
  save(playerId: string, state: EstadoCota, expectedVersion: number | null): Promise<boolean>
}
