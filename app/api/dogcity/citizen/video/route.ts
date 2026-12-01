// DOG CITIZEN: as sessões de reprodução das missões de vídeo (contrato em lib/citizen/http.ts e lib/citizen/README.md; regras na migração 055).
import type { NextRequest } from 'next/server'
import { reproducao } from '@/lib/citizen/http'
import { citizenDeps, portaHttp } from '@/lib/citizen/deps'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 15

export function POST(req: NextRequest) {
  return reproducao(req, citizenDeps, portaHttp)
}
