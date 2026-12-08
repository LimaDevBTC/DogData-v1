// DOG CITIZEN: o login com o X, a volta do X (confere e vincula a conta) (contrato em lib/citizen/http.ts e lib/citizen/README.md; regras na migração 064).
import type { NextRequest } from 'next/server'
import { xVoltar } from '@/lib/citizen/http'
import { citizenDeps, portaHttp } from '@/lib/citizen/deps'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 20

export function GET(req: NextRequest) {
  return xVoltar(req, citizenDeps, portaHttp)
}
