// DOG CITIZEN: a prova de controle do endereço de recebimento de Runes (contrato em lib/citizen/http.ts e lib/citizen/README.md; regras na migração 055).
import type { NextRequest } from 'next/server'
import { carteira } from '@/lib/citizen/http'
import { citizenDeps, portaHttp } from '@/lib/citizen/deps'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 15

export function POST(req: NextRequest) {
  return carteira(req, citizenDeps, portaHttp)
}
