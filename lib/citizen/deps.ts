// DOG Citizen: os fios de verdade (só servidor). O banco é o da migração 055 pelo service role; a sessão é a da carteira
// assinada (cookie dg_wallet), a mesma do DOG Phone; a assinatura do endereço de recebimento passa pelo MESMO verificador do
// login (lib/wallet/verify.ts); o terreno e a licença vêm do registro real (lib/dog/licence-lot-service.ts, só leitura).
//
// As duas chaves de ambiente nascem DESLIGADAS:
//   CAMPAIGN_ENABLED=true          sem ela, nenhuma rota do programa aceita escrita de jogador e o painel não abre a campanha
//   MAINNET_PAYOUTS_ENABLED=true   aqui só aparece no painel; quem a obedece é o serviço privado (scripts/citizen/payout.ts)
// E as do Discord (063), todas ou nenhuma: DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_BOT_TOKEN, DISCORD_GUILD_ID,
// DISCORD_CITIZEN_ROLE_ID (e DISCORD_INVITE_URL, opcional). Ver lib/citizen/discord.ts.
import { randomBytes } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { getAdminFromRequest } from '@/lib/admin/gate'
import { normalizeAddress } from '@/lib/dog/licence-btc'
import { snapshotDoRegistro } from '@/lib/dog/licence-lot-registro'
import { standingDaCarteira } from '@/lib/dog/licence-lot-service'
import { holderDoMint, lotLicenceStore } from '@/lib/dog/licence-lot-supabase'
import { getWalletSession } from '@/lib/identity/session'
import { tooFast } from '@/lib/identity/throttle'
import { lerJsonComTeto, passouDoTeto } from '@/lib/seguranca/freio'
import { supabase } from '@/lib/supabase'
import { verifyOwnership } from '@/lib/wallet/verify'
import type { SignatureProtocol } from '@/lib/wallet/types'
import type { PortaHttp } from './http'
import { SemTabela, type AdminDeps, type Posse, type Rpc } from './service'
import { darCargo, discordConfig } from './discord'
import { xConfig } from './x'

// 42883 função inexistente, 42P01 tabela inexistente, PGRST202/205 fora do cache do PostgREST: a 055 ainda não foi aplicada
const SEM_TABELA = new Set(['42883', '42P01', 'PGRST202', 'PGRST205'])

const rpc: Rpc = async (fn, args) => {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) {
    if (SEM_TABELA.has(String(error.code ?? ''))) throw new SemTabela(error.message)
    throw new Error(`${fn}: ${error.message}`)
  }
  return data
}

const ligada = (nome: string): boolean => process.env[nome] === 'true'
const store = lotLicenceStore(supabase)
const ORIGEM = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'https://dogcity.space'

/** O que o registro REAL diz da carteira, agora: lotes do mint (ou o lote atribuído do registro selado) e a licença de cada um. */
async function posse(endereco: string): Promise<Posse | null> {
  const a = normalizeAddress(endereco)
  if (!a) return { lotsFrom: null, lots: [] }
  // apply: false: conferir a missão NUNCA escreve na licença de ninguém
  const s = await standingDaCarteira({ store, holder: (x) => holderDoMint(x), snapshotLot: snapshotDoRegistro(ORIGEM) }, a, { ms: 4000, apply: false }).catch(() => null)
  if (!s) return null
  if (!s.lots || !s.lotsFrom) return { lotsFrom: null, lots: [] }
  return { lotsFrom: s.lotsFrom, lots: s.lots.map((l) => ({ lot: l.lot, tier: l.tier })) }
}

export const citizenDeps: AdminDeps = {
  rpc,
  get enabled() {
    return ligada('CAMPAIGN_ENABLED')
  },
  get mainnetPayouts() {
    return ligada('MAINNET_PAYOUTS_ENABLED')
  },
  // o domínio que a carteira mostra na mensagem assinada: o do jogo, fixo (não o host de um preview)
  dominio: process.env.CITIZEN_DOMAIN || 'play.dogcity.space',
  agora: () => Date.now(),
  nonce: () => randomBytes(16).toString('hex'),
  assinaturaValida: (p) => verifyOwnership({ address: p.address, message: p.message, signature: p.signature, protocol: p.protocol as SignatureProtocol, publicKey: p.publicKey }).ok,
  posse,
  // o bot do Discord (063): só com as 5 chaves; sem elas o botão some da tela e nada chama o Discord
  get discord() {
    const cfg = discordConfig()
    return cfg ? { darCargo: (id: string) => darCargo(cfg, id) } : null
  },
  // o login com X (08/12): só com X_CLIENT_ID + X_CLIENT_SECRET; com rules.x.required e sem as chaves, ninguém entra
  get xLigado() {
    return !!xConfig()
  },
  // holder.required ainda não decidido: sem fonte de saldo em bloco de referência ligada aqui, a regra (se ligada) recusa
  // com 'holder_unavailable' em vez de aprovar no escuro. Ver lib/citizen/README.md, "Decisões pendentes".
}

export const portaHttp: PortaHttp = {
  async sessao(req) {
    const s = await getWalletSession(req as NextRequest).catch(() => null)
    // a MESMA chave de dogcity_profiles e de dogcity_phone_account (endereço em minúsculas)
    const a = typeof s?.address === 'string' ? s.address.trim().toLowerCase() : ''
    return a.length >= 26 && a.length <= 90 ? a : null
  },
  freioIp: (req, balde, teto) => passouDoTeto(req as NextRequest, balde, teto),
  freioConta: (chave, segundos) => tooFast(chave, segundos),
  lerCorpo: (req, teto) => lerJsonComTeto(req as NextRequest, teto),
  async admin(req) {
    const a = await getAdminFromRequest(req as NextRequest).catch(() => null)
    return a?.address ?? null
  },
}
