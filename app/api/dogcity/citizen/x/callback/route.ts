// DOG CITIZEN x X (063, 08/12): a volta do X (vincula a conta do X à conta do jogo; um X por Citizen).
import type { NextRequest } from 'next/server'
import { voltaDoX } from '@/lib/citizen/http'
import { citizenDeps, portaHttp } from '@/lib/citizen/deps'
import { xConfig } from '@/lib/citizen/x'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 20

export function GET(req: NextRequest) {
  return voltaDoX(req, citizenDeps, portaHttp, xConfig())
}
