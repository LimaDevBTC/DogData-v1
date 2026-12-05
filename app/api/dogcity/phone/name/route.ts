// DOG PHONE: o nome de exibição do Social City (contrato em lib/phone/http.ts postName; regras na migração 061).
import type { NextRequest } from 'next/server'
import { postName } from '@/lib/phone/http'
import { phoneDeps, portaHttp } from '@/lib/phone/deps'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 15

export function POST(req: NextRequest) {
  return postName(req, portaHttp, phoneDeps)
}
