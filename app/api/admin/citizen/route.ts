// DOG CITIZEN: o painel administrativo (quem não é admin vê 404) (contrato em lib/citizen/http.ts e lib/citizen/README.md; regras na migração 055).
import type { NextRequest } from 'next/server'
import { agirNoAdmin, lerAdmin } from '@/lib/citizen/http'
import { citizenDeps, portaHttp } from '@/lib/citizen/deps'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 15

export function GET(req: NextRequest) {
  return lerAdmin(req, citizenDeps, portaHttp)
}

export function POST(req: NextRequest) {
  return agirNoAdmin(req, citizenDeps, portaHttp)
}
