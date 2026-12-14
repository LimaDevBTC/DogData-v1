// DOG CITIZEN x X (063, 08/12): começa a conexão com o X (contrato em lib/citizen/x.ts e lib/citizen/README.md).
import type { NextRequest } from 'next/server'
import { comecarX } from '@/lib/citizen/http'
import { citizenDeps, portaHttp } from '@/lib/citizen/deps'
import { xConfig } from '@/lib/citizen/x'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 10

export function GET(req: NextRequest) {
  return comecarX(req, citizenDeps, portaHttp, xConfig())
}
