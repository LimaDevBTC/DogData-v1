/**
 * CRÉDITO PENDENTE da carteira (07/12/2026): o jogador pagou a licença em dobro (ou sem cotação) e escolhe como receber.
 *
 *   GET  /api/dogcity/pending-credit
 *        -> { credits: [{ id, sats, dogAmount, reason, lotId, status, choice, payoutAddress, createdAt }] }
 *           só os créditos 'open' e 'chosen' da carteira da sessão
 *   POST /api/dogcity/pending-credit { id, choice: 'btc'|'dog_fixed'|'dog_today', payoutAddress }
 *        -> 200 { ok: true, credit }
 *           400 { error: bad_choice | bad_address | not_found | already_paid } · 401 sem sessão · 429 · 503 banco
 *           'btc' pede SegWit v0 (bc1q, 42 ou 62 chars); 'dog_fixed' e 'dog_today' pedem Taproot (bc1p). Pode trocar a escolha
 *           enquanto não foi pago.
 *
 * A CARTEIRA É A DA SESSÃO ASSINADA (cookie `dg_wallet`, lib/identity/session.ts) ou a do servidor do mint (mesmo caminho da
 * licence-choice), nunca a do corpo. A sessão guarda um endereço só: o crédito é casado com ele, sem caixa. O crédito é lançado
 * à mão pelo fundador (tabela da migração 062); esta rota só grava a escolha. Nada on-chain.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { getWalletSession } from '@/lib/identity/session'
import { tooFast } from '@/lib/identity/throttle'
import { lerJsonComTeto, passouDoTeto, respostaFreio } from '@/lib/seguranca/freio'
import { enderecoDoMint } from '@/lib/dog/licence-choice-mint'
import { normalizeAddress } from '@/lib/dog/licence-btc'
import { escolherCredito, publicCredit } from '@/lib/dog/pending-credit'
import { listarCreditos, pendingStore } from '@/lib/dog/pending-credit-supabase'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 10

const NO_STORE = { 'Cache-Control': 'no-store' }
const TETO_CORPO = 1024
const store = pendingStore(supabase)

const erro = (status: number, error: string) => NextResponse.json({ error }, { status, headers: NO_STORE })

async function enderecoDaSessao(req: NextRequest): Promise<string | null> {
  const doMint = enderecoDoMint(req)
  if (doMint) return doMint
  const s = await getWalletSession(req).catch(() => null)
  return s ? normalizeAddress(s.address) : null
}

export async function GET(req: NextRequest) {
  const address = await enderecoDaSessao(req)
  if (!address) return erro(401, 'Sign with your wallet first.')
  try {
    const credits = await listarCreditos(supabase, address)
    return NextResponse.json({ credits: credits.map(publicCredit) }, { headers: NO_STORE })
  } catch {
    return erro(503, 'Data backend busy, retry shortly.')
  }
}

export async function POST(req: NextRequest) {
  if (req.headers.get('sec-fetch-site') === 'cross-site') return erro(403, 'Cross-site request refused.')
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return erro(415, 'Send JSON.')
  if (!enderecoDoMint(req) && await passouDoTeto(req, 'pcredit', 20)) return respostaFreio()
  const address = await enderecoDaSessao(req)
  if (!address) return erro(401, 'Sign with your wallet first.')
  if (await tooFast(`pcredit:${address}`, 3)) return erro(429, 'Slow down, try again in a moment.')

  const corpo = await lerJsonComTeto(req, TETO_CORPO)
  if (!corpo.ok) return erro(corpo.status, 'Invalid request.')
  try {
    const r = await escolherCredito(store, address, (corpo.valor ?? {}) as Record<string, unknown>)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400, headers: NO_STORE })
    return NextResponse.json({ ok: true, credit: publicCredit(r.credit) }, { headers: NO_STORE })
  } catch {
    return erro(503, 'Data backend busy, retry shortly.')
  }
}
