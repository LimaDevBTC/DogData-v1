import { randomUUID } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { supabase } from '@/lib/supabase'
import { redisClient } from '@/lib/upstash'
import { jogadorDaSessao } from '@/lib/game/jetpack/player'
import { criarRota } from '@/lib/game/jetpack/rota'
import { criarStoreSupabase } from '@/lib/game/jetpack/store-supabase'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A cota diaria do jetpack do jogo (3 min de voo por jogador por dia UTC, com o relogio do servidor).
// GET -> a leitura da cota; POST { op: 'start' | 'beat' | 'end', ... } -> abre, bate e pousa o voo.
// O contrato inteiro (corpos, respostas, erros, freios) esta' em lib/game/jetpack/rota.ts; as regras, em rules.ts (copia do jogo).
// DESLIGADA por padrao: so' responde com DOGCITY_JETPACK=1 (e a migration 057 aplicada). Exige a sessao de carteira (dg_wallet), falha fechada.
// FASE DE TESTE: com DOGCITY_JETPACK_UNLIMITED=1 os voos nao gastam a cota (o resto vale igual: um voo por conta, arrendamento, amostras). Sem ela, 3 min por dia.
const rota = criarRota({
  ligado: () => process.env.DOGCITY_JETPACK === '1',
  jogador: jogadorDaSessao,
  // freio por jogador: SET NX com expiracao, atomico (o mesmo da corrida)
  freio: async (chave, segundos) => !!(await redisClient.set(chave, 1, { nx: true, ex: segundos })),
  servico: { store: criarStoreSupabase(supabase), novoId: () => randomUUID(), livre: () => process.env.DOGCITY_JETPACK_UNLIMITED === '1' },
  agora: () => Date.now(),
})

export function GET(req: NextRequest) {
  return rota.GET(req)
}

export function POST(req: NextRequest) {
  return rota.POST(req)
}
