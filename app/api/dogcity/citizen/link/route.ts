// DOG CITIZEN: o endpoint de saída autorizado (links oficiais da missão) (contrato em lib/citizen/http.ts e lib/citizen/README.md; regras na migração 055).
import type { NextRequest } from 'next/server'
import { sair } from '@/lib/citizen/http'
import { citizenDeps, portaHttp } from '@/lib/citizen/deps'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 15

export function GET(req: NextRequest) {
  return sair(req, citizenDeps, portaHttp)
}
