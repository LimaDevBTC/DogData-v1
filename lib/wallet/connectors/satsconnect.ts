import {
  request,
  getProviders,
  isProviderInstalled,
  setDefaultProvider,
  removeDefaultProvider,
  AddressPurpose,
  BitcoinNetworkType,
  MessageSigningProtocols,
} from 'sats-connect'
import type { WalletConnector, ConnectedAccount, SignedMessage, WalletId } from '../types'
import { WALLETS } from '../wallets'

interface ScAddress {
  address: string
  publicKey?: string
  purpose: string
  addressType?: string
}

// Caminhos legados (pré wallet-standard) pra carteiras que ainda expõem o
// provider só no objeto global clássico. Só a Xverse está confirmada aqui,
// pelo path documentado no próprio conector do OrdCards (apps/web/lib/wallet/xverse.ts),
// que conecta a mesma extensão em produção.
const LEGACY_PROVIDER_PATHS: Partial<Record<WalletId, string[]>> = {
  xverse: ['XverseProviders.BitcoinProvider', 'xverseProviders.BitcoinProvider'],
}

// Descobre o providerId (caminho no window, ex. "XverseProviders.BitcoinProvider")
// casando por nome/id nos providers realmente anunciados em window.btc_providers.
//
// getProviders() só LÊ esse array. Uma entrada pode ficar "anunciada" mas
// apontar pra um caminho que a extensão ainda não terminou de montar (corrida
// entre o anúncio wallet-standard e a extensão popular o objeto de verdade).
// Chamar wallet_connect contra um id que não resolve de fato no window é
// exatamente o tipo de coisa que a Xverse responde com "Failed to get
// selected account...". Por isso valida com isProviderInstalled antes de
// confiar, e cai pro caminho legado clássico quando o anúncio ainda não existe.
export function findProviderId(id: WalletId, keywords: string[]): string | null {
  if (typeof window === 'undefined') return null
  try {
    const providers = getProviders() as Array<{ id: string; name: string }>
    const advertised = providers.find((p) =>
      keywords.some(
        (k) =>
          p.name?.toLowerCase().includes(k) || p.id?.toLowerCase().includes(k),
      ),
    )
    if (advertised && isProviderInstalled(advertised.id)) return advertised.id
  } catch {
    /* segue pro fallback legado */
  }
  const legacy = LEGACY_PROVIDER_PATHS[id] ?? []
  return legacy.find((path) => isProviderInstalled(path)) ?? null
}

// Traduz o erro cru da extensão pra uma instrução acionável. A Xverse devolve
// "Failed to get selected account to handle wallet_connect request" quando a
// carteira está travada ou sem conta Bitcoin ativa pra rede/purpose pedidos.
// Esse texto não diz isso ao usuário, então normaliza pro caso mais provável.
function toActionableConnectError(rawMessage: string | undefined, walletName: string): string {
  const raw = (rawMessage || '').toLowerCase()
  const looksLikeNoAccount =
    !raw ||
    raw.includes('selected account') ||
    raw.includes('no account') ||
    raw.includes('not found')
  if (looksLikeNoAccount) {
    return `Unlock ${walletName} and select a Bitcoin account, then try again.`
  }
  return rawMessage || `${walletName} refused the connection.`
}

// ---- OKX pelo provedor clássico (06/12/2026) ----
// A extensão da OKX no Chrome (relato de um jogador em 06/12: "a OKX Wallet não está instalada" com a
// extensão instalada) e o app dela no iPhone (14/11) não anunciam window.btc_providers: só o objeto
// clássico window.okxwallet.bitcoin. Achar a OKX só pelo anúncio deixava a carteira como "Not installed",
// e o login pela OKX nunca aconteceu (analytics_identity em 06/12: zero contas OKX). O mint acha a OKX
// pelo objeto clássico desde o começo (dogcity-mint apps/web/app/_lib/wallets.ts); aqui vale a mesma regra,
// a mesma do jogo (dogcity-mundo src/carteira/conectores/satsconnect.ts):
//  - instalada = o anúncio resolve OU o objeto clássico existe;
//  - conectar: com o anúncio, sats-connect primeiro (ordinals e pagamento); sem ele, ou se o sats-connect
//    falhar sem ser recusa (ou não responder em 2 min), o clássico `connect()`, que devolve UM endereço,
//    o tipo preferido na OKX (nasce Native SegWit): ordinals = pagamento = ele, como na UniSat;
//  - assinar: pelo caminho com que conectou; no clássico, BIP-322 simples nomeado (ECDSA só no legado 1...),
//    conferindo antes a conta ativa (a OKX troca de conta sem avisar o site).

interface OkxBitcoin {
  connect?(): Promise<{ address?: unknown; publicKey?: unknown } | null | undefined>
  requestAccounts?(): Promise<string[]>
  getAccounts?(): Promise<string[]>
  getPublicKey?(): Promise<string>
  signMessage?(message: string, type: 'ecdsa' | 'bip322-simple'): Promise<string>
}

/** quanto o site espera o wallet_connect da OKX antes de tentar o clássico (o mesmo do mint) */
const OKX_SC_WAIT_MS = 120_000

/** como a OKX conectou nesta aba; null = não conectou nesta aba (a conta veio do localStorage): decide o anúncio */
let okxMode: 'sc' | 'classic' | null = null

// Endereços de mainnet que a prova de posse sabe verificar (as mesmas regras de ./unisat.ts).
const BECH32 = /^bc1[qp][023456789acdefghjklmnpqrstuvwxyz]{38,58}$/i
const P2SH = /^3[1-9A-HJ-NP-Za-km-z]{25,34}$/
const P2PKH = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/
const PUBKEY_HEX = /^(?:[0-9a-f]{64}|0[23][0-9a-f]{64})$/i

function okxClassic(): OkxBitcoin | null {
  if (typeof window === 'undefined') return null
  return ((window as any).okxwallet?.bitcoin as OkxBitcoin | undefined) ?? null
}

export function isOkxRejection(e: unknown): boolean {
  if (typeof e !== 'object' || e == null) return false
  const err = e as { code?: number; message?: string }
  return err.code === 4001 || err.code === -32000 || /reject|denied|cancel|declined/i.test(err.message ?? '')
}

class WalletRejected extends Error {}

/** bech32 não diferencia maiúsculas; base58 (1..., 3...) compara exato */
function sameAddress(a: string, b: string): boolean {
  const x = a.trim()
  const y = b.trim()
  if (/^bc1/i.test(x) && /^bc1/i.test(y)) return x.toLowerCase() === y.toLowerCase()
  return x === y
}

async function connectOkxClassic(n: OkxBitcoin): Promise<ConnectedAccount> {
  let address = ''
  let publicKey: string | undefined
  try {
    if (typeof n.connect === 'function') {
      const r = await n.connect()
      address = typeof r?.address === 'string' ? r.address.trim() : ''
      publicKey = typeof r?.publicKey === 'string' && PUBKEY_HEX.test(r.publicKey) ? r.publicKey : undefined
    } else if (typeof n.requestAccounts === 'function') {
      const accounts = await n.requestAccounts()
      address = String((Array.isArray(accounts) ? accounts[0] : '') ?? '').trim()
    } else {
      throw new Error('OKX Wallet not detected. Install the extension and reload.')
    }
  } catch (e) {
    if (isOkxRejection(e)) throw new WalletRejected('OKX Wallet refused the connection.')
    throw new Error((e as Error)?.message || 'OKX Wallet refused the connection.')
  }
  if (!address) throw new Error('Unlock OKX Wallet and select a Bitcoin account, then try again.')
  // só mainnet: endereço de testnet não é DOG de verdade
  if (!BECH32.test(address) && !P2SH.test(address) && !P2PKH.test(address)) {
    throw new Error('OKX Wallet returned an address this site cannot verify.')
  }
  if (!publicKey && typeof n.getPublicKey === 'function') {
    try {
      const k = await n.getPublicKey()
      if (typeof k === 'string' && PUBKEY_HEX.test(k)) publicKey = k
    } catch {
      /* opcional: a prova BIP-322 não precisa dela */
    }
  }
  return { walletId: 'okx', ordinalsAddress: address, ordinalsPublicKey: publicKey, paymentAddress: address, paymentPublicKey: publicKey, network: 'mainnet' }
}

async function signOkxClassic(n: OkxBitcoin, address: string, message: string): Promise<SignedMessage> {
  if (typeof n.signMessage !== 'function') throw new Error('Signature request was declined.')
  // a conta ativa pode ter mudado desde a conexão: assinar com outra daria uma prova que o servidor recusa
  const accounts = typeof n.getAccounts === 'function' ? await n.getAccounts().catch(() => null) : null
  const active = String((Array.isArray(accounts) ? accounts[0] : '') ?? '').trim()
  if (active && !sameAddress(active, address)) {
    throw new Error('OKX Wallet switched to another account. Disconnect and connect again.')
  }
  const legacy = P2PKH.test(address)
  let signature: unknown
  try {
    signature = await n.signMessage(message, legacy ? 'ecdsa' : 'bip322-simple')
  } catch (e) {
    if (isOkxRejection(e)) throw new Error('Signature request was declined.')
    throw new Error((e as Error)?.message || 'OKX Wallet could not sign.')
  }
  if (typeof signature !== 'string' || !signature) throw new Error('Signature request was declined.')
  return { address, message, signature, protocol: legacy ? 'ecdsa' : 'bip322' }
}

function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(msg)), ms)
  })
  return Promise.race([p, deadline]).finally(() => clearTimeout(timer))
}

export function createSatsConnectConnector(id: WalletId): WalletConnector {
  const meta = WALLETS[id]

  return {
    id,

    isInstalled() {
      if (typeof window === 'undefined') return false
      if (findProviderId(id, meta.providerKeywords) !== null) return true
      // a OKX sem o anúncio: o objeto clássico basta (a mesma detecção do mint)
      return id === 'okx' && okxClassic() != null
    },

    async connect(): Promise<ConnectedAccount> {
      const providerId = findProviderId(id, meta.providerKeywords)
      if (id === 'okx') {
        okxMode = null
        const n = okxClassic()
        if (providerId) {
          try {
            const acc = await withTimeout(connectSc(providerId), OKX_SC_WAIT_MS, `${meta.name} did not answer.`)
            okxMode = 'sc'
            return acc
          } catch (e) {
            // recusa é recusa; outra falha (versão sem wallet_connect, popup mudo) tenta o clássico, como o mint
            if (!n || e instanceof WalletRejected) throw e
          }
        }
        if (!n) throw new Error(`${meta.name} not detected. Install the extension and reload.`)
        const acc = await connectOkxClassic(n)
        okxMode = 'classic'
        return acc
      }
      if (!providerId) throw new Error(`${meta.name} not detected. Install the extension and reload.`)
      return connectSc(providerId)
    },

    async signMessage(address, message): Promise<SignedMessage> {
      if (id === 'okx') {
        const mode = okxMode ?? (findProviderId(id, meta.providerKeywords) ? 'sc' : 'classic')
        if (mode === 'classic') {
          const n = okxClassic()
          if (!n) throw new Error(`${meta.name} not detected. Install the extension and reload.`)
          return signOkxClassic(n, address, message)
        }
      }
      return signSc(address, message)
    },

    async disconnect() {
      if (id === 'okx') okxMode = null
      try {
        removeDefaultProvider()
      } catch {
        /* noop */
      }
    },
  }

  /** wallet_connect pelo sats-connect: ordinals e pagamento (a Xverse, e a OKX quando anuncia o provider) */
  async function connectSc(providerId: string): Promise<ConnectedAccount> {
    const res: any = await request(
      'wallet_connect',
      {
        addresses: [AddressPurpose.Ordinals, AddressPurpose.Payment],
        message: 'Connect to DOG DATA to verify wallet ownership.',
        // SEM ISSO a Xverse não sabe pra qual rede resolver "a conta
        // selecionada" e responde "Failed to get selected account to
        // handle wallet_connect request". Era o payload que faltava aqui;
        // o conector provado do OrdCards (apps/web/lib/wallet/xverse.ts)
        // sempre manda esse campo.
        network: BitcoinNetworkType.Mainnet,
      },
      providerId,
    )

    if (res?.status !== 'success') {
      const msg = toActionableConnectError(res?.error?.message, meta.name)
      throw isOkxRejection(res?.error) ? new WalletRejected(msg) : new Error(msg)
    }

    const addresses: ScAddress[] = res.result.addresses ?? []
    const ord =
      addresses.find((a) => a.purpose === AddressPurpose.Ordinals) ?? addresses[0]
    const pay =
      addresses.find((a) => a.purpose === AddressPurpose.Payment) ?? ord
    if (!ord) throw new Error(`${meta.name} did not return an address.`)

    // Fixa o provider como default p/ as próximas chamadas (signMessage).
    setDefaultProvider(providerId)

    return {
      walletId: id,
      ordinalsAddress: ord.address,
      ordinalsPublicKey: ord.publicKey,
      paymentAddress: pay.address,
      paymentPublicKey: pay.publicKey,
      network: 'mainnet',
    }
  }

  /** signMessage pelo sats-connect, com o protocolo BIP-322 nomeado */
  async function signSc(address: string, message: string): Promise<SignedMessage> {
    const providerId = findProviderId(id, meta.providerKeywords) ?? undefined
    // Endereço taproot → BIP-322 (verificado server-side com bip322-js).
    // O protocolo é NOMEADO, não deixado pra extensão adivinhar. Omitir
    // esse campo deixa a carteira livre pra assinar com ECDSA legado, que
    // não verifica contra um endereço P2TR.
    const res: any = await request(
      'signMessage',
      {
        address,
        message,
        protocol: MessageSigningProtocols.BIP322,
      },
      providerId,
    )
    if (res?.status !== 'success') {
      throw new Error(res?.error?.message || 'Signature request was declined.')
    }
    return {
      address,
      message,
      signature: res.result.signature,
      protocol: 'bip322',
    }
  }
}
