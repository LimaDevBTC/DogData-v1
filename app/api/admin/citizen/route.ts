// DOG CITIZEN: o painel administrativo (quem não é admin vê 404) (contrato em lib/citizen/http.ts e lib/citizen/README.md; regras na migração 055).
import type { NextRequest } from 'next/server'
import { agirNoAdmin, lerAdmin } from '@/lib/citizen/http'
import { citizenDeps, portaHttp } from '@/lib/citizen/deps'
import { ehCaixaforte } from '@/lib/admin/caixaforte-chave'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 15

// A caixaforte (lib/admin/caixaforte.ts) só LÊ o painel: a chave dela vira o autor 'caixaforte'.
// O POST abaixo segue só com a carteira provada do admin.
const portaCaixaforte = { ...portaHttp, admin: async () => 'caixaforte' }

export function GET(req: NextRequest) {
  return lerAdmin(req, citizenDeps, ehCaixaforte(req) ? portaCaixaforte : portaHttp)
}

export function POST(req: NextRequest) {
  return agirNoAdmin(req, citizenDeps, portaHttp)
}
