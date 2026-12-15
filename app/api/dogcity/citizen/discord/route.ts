// DOG CITIZEN x Discord (063): começa o login com Discord (contrato em lib/citizen/discord.ts e lib/citizen/README.md).
import type { NextRequest } from 'next/server'
import { comecarDiscord } from '@/lib/citizen/http'
import { citizenDeps, portaHttp } from '@/lib/citizen/deps'
import { discordConfig } from '@/lib/citizen/discord'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 10

export function GET(req: NextRequest) {
  return comecarDiscord(req, citizenDeps, portaHttp, discordConfig())
}
