// So' para os testes: o JetpackStore na memoria, com a MESMA regra da tabela dogcity_jetpack (migration 057): uma linha
// por jogador, insercao que perde para a linha que ja' existe, troca so' na versao esperada, versao + 1. O estado entra e
// sai como JSON (o jsonb do banco): quem le nunca recebe o objeto de quem gravou. Nada daqui entra em rota.
import type { EstadoCota } from './rules'
import type { JetpackStore, LinhaCota } from './store'

export class StoreMemoria implements JetpackStore {
  linhas = new Map<string, { json: string; version: number }>()
  cargas = 0
  gravacoes = 0
  /** gravacoes recusadas pela versao (o compara-e-troca perdeu) */
  conflitos = 0
  /** o teste pendura aqui o que "outro pedido" faz ENTRE a leitura e a gravacao (roda depois de cada load) */
  depoisDeLer: ((playerId: string) => Promise<void> | void) | null = null

  async load(playerId: string): Promise<LinhaCota | null> {
    this.cargas++
    const l = this.linhas.get(playerId)
    const lida = l ? { state: JSON.parse(l.json) as unknown, version: l.version } : null
    const gancho = this.depoisDeLer
    if (gancho) await gancho(playerId)
    return lida
  }

  async save(playerId: string, state: EstadoCota, expectedVersion: number | null): Promise<boolean> {
    const l = this.linhas.get(playerId)
    if (expectedVersion === null ? l !== undefined : !l || l.version !== expectedVersion) {
      this.conflitos++
      return false
    }
    this.linhas.set(playerId, { json: JSON.stringify(state), version: expectedVersion === null ? 1 : expectedVersion + 1 })
    this.gravacoes++
    return true
  }

  /** o estado guardado (para o teste conferir) */
  estado(playerId: string): EstadoCota | null {
    const l = this.linhas.get(playerId)
    return l ? (JSON.parse(l.json) as EstadoCota) : null
  }

  /** poe uma linha crua, do jeito que vier (para o teste do estado estragado) */
  por(playerId: string, state: unknown, version = 1): void {
    this.linhas.set(playerId, { json: JSON.stringify(state), version })
  }
}
