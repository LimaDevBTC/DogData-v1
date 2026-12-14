// DOG CITIZEN x Discord (063): a volta do Discord (vincula a conta e dá o cargo Citizen a quem já se formou).
import type { NextRequest } from 'next/server'
import { voltaDoDiscord } from '@/lib/citizen/http'
import { citizenDeps, portaHttp } from '@/lib/citizen/deps'
import { discordConfig } from '@/lib/citizen/discord'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 20

export function GET(req: NextRequest) {
  return voltaDoDiscord(req, citizenDeps, portaHttp, discordConfig())
}
