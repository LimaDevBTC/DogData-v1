/**
 * POST /api/caixaforte/drops/pago -> o botão Pago da caixaforte (lib/game/drop/pago.ts).
 *
 * Corpo: { "slot": "2026-12-14-noon", "txid": "<64 hex>", "post_alvo": "https://x.com/<conta>/status/<id>" (opcional) }
 *        ou { "slots": ["...", "..."], "txid": "..." } quando uma transação paga vários drops (até 4).
 *
 * Confere a transação (DOG para a carteira de cada ganhador), marca os drops como pagos e abre a issue drop-pago,
 * atribuída ao fundador, no dogcity-mundo (o Grok Bot responde no X). Respostas:
 *   200 { ok, txid, link, confirmado, bloco, pagoEm, drops: [{ slot, ganhador, amount, atrasado, marcado, issue }] }
 *       marcado: 'agora' | 'ja'; issue: { ok, url, nova } | { ok: false, why: 'github_unconfigured' | 'github_failed' }
 *   400 invalid (campo) · 404 not_found (slot) · 409 already_paid (com OUTRO txid) · 422 tx_not_found | tx_mismatch (erros)
 *   502 explorer_unavailable · 503 db_unavailable
 *
 * Quem pode: só a caixaforte, com `Authorization: Bearer <CAIXAFORTE_PAGO_KEY>`. É uma chave À PARTE da de leitura
 * (CAIXAFORTE_API_KEY, que nunca grava, ver lib/admin/caixaforte-chave.ts): sem a env, com menos de 32 caracteres ou
 * IGUAL à de leitura, a porta fica fechada. Quem erra vê 404, como nas outras rotas da caixaforte.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { confereChaveCaixaforte } from '@/lib/admin/caixaforte-chave'
import { marcarDropPago } from '@/lib/game/drop/pago'
import { githubDropPago, txDoExplorador } from '@/lib/game/drop/pago-fios'
import { dropStore } from '@/lib/game/drop/store'
import { supabase } from '@/lib/supabase'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// explorador (8 s cada, 2) e, por drop, a busca e a abertura da issue (8 s cada): até 4 drops cabem com folga
export const maxDuration = 120

const NO_STORE = { 'Cache-Control': 'private, no-store' }

function podeMarcar(req: NextRequest): boolean {
  const chave = process.env.CAIXAFORTE_PAGO_KEY
  if (!chave || chave === process.env.CAIXAFORTE_API_KEY) return false
  return confereChaveCaixaforte(req.headers.get('authorization'), chave)
}

export async function POST(req: NextRequest) {
  if (!podeMarcar(req)) return new NextResponse(null, { status: 404, headers: NO_STORE })
  const corpo = await req.json().catch(() => null)
  const r = await marcarDropPago(
    {
      store: dropStore(supabase),
      tx: (txid) => txDoExplorador(txid),
      github: githubDropPago(),
      agora: () => Date.now(),
    },
    corpo,
  )
  return NextResponse.json(r.body, { status: r.status, headers: NO_STORE })
}
