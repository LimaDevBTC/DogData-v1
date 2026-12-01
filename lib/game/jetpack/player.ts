// QUEM e' o jogador para a cota do jetpack: a chave da linha em dogcity_jetpack (player_id).
//
// ESTE E' O UNICO LUGAR que transforma a sessao verificada na chave da cota. Hoje o DogData nao tem uma entidade de
// CONTA que junte varias carteiras: a identidade verificada e' a carteira da sessao assinada (cookie dg_wallet ->
// lib/game/session.ts). Entao a chave e' o endereco dessa carteira, na forma canonica (bech32 em minusculas, a mesma
// de dc_points_wallets, car_ownership e race_laps: normalizeAddress).
//
// O LIMITE DISSO, dito com todas as letras: a cota e' por CARTEIRA. Quem assina com outra carteira tem outra cota.
// Quando existir uma conta (um id interno que liga carteiras, ou a conta pelo X), TROQUE AQUI o retorno pelo id da
// conta, e SO' aqui: a rota, o servico e a tabela tratam `player_id` como texto opaco. Com a chave na conta, trocar ou
// ligar uma carteira nova nao cria uma cota nova. (Na troca, as linhas antigas, por carteira, precisam ser somadas na
// linha da conta no mesmo dia: e' migracao de dados, nao de codigo.)
import type { NextRequest } from 'next/server'
import { normalizeAddress } from '@/lib/dog/licence-btc'
import { sessionWallet } from '@/lib/game/session'

/** a chave da cota do jogador desta sessao; null = sem sessao verificada (a rota responde 401). Falha FECHADA. */
export async function jogadorDaSessao(req: NextRequest): Promise<string | null> {
  return normalizeAddress(await sessionWallet(req))
}
