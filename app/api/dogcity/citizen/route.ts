// DOG CITIZEN: a visão do programa e as ações do cidadão (contrato em lib/citizen/http.ts e lib/citizen/README.md; regras na migração 055).
import type { NextRequest } from 'next/server'
import { agir, lerVisao } from '@/lib/citizen/http'
import { citizenDeps, portaHttp } from '@/lib/citizen/deps'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 15

export function GET(req: NextRequest) {
  return lerVisao(req, citizenDeps, portaHttp)
}

export function POST(req: NextRequest) {
  return agir(req, citizenDeps, portaHttp)
}
