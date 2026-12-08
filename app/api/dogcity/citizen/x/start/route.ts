// DOG CITIZEN: o login com o X, o início (vai para a autorização do X) (contrato em lib/citizen/http.ts e lib/citizen/README.md; regras na migração 064).
import type { NextRequest } from 'next/server'
import { xComecar } from '@/lib/citizen/http'
import { citizenDeps, portaHttp } from '@/lib/citizen/deps'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 20

export function GET(req: NextRequest) {
  return xComecar(req, citizenDeps, portaHttp)
}
