// DOG CITIZEN: o rastro de posição informado pelo jogo (contrato em lib/citizen/http.ts e lib/citizen/README.md; regras na migração 055).
import type { NextRequest } from 'next/server'
import { posicao } from '@/lib/citizen/http'
import { citizenDeps, portaHttp } from '@/lib/citizen/deps'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 15

export function POST(req: NextRequest) {
  return posicao(req, citizenDeps, portaHttp)
}
