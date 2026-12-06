// Conector da OKX pelo provedor clássico (06/12/2026), contra um window.okxwallet.bitcoin falso no formato que o
// mint usa (dogcity-mint apps/web/app/_lib/wallets.ts). A extensão da OKX no Chrome e o app do iPhone não anunciam
// window.btc_providers; antes a OKX aparecia como "Not installed". Rodar:
//   npx tsx --tsconfig scripts/test-stubs/tsconfig.json scripts/wallet-okx-connector.test.ts
// (o sats-connect real não carrega em Node; o stub não anuncia nada, então tudo aqui passa pelo clássico)
import { createSatsConnectConnector } from '../lib/wallet/connectors/satsconnect'

const TR = 'bc1pgd5gkd7c9h0eulkl4d6tynfnvhjr0ng6sf0w4g24hq2zm4ty3e7svyxq8y'
const WPKH = 'bc1q5kmvl0ghnqls5s64zsfkxs7pl6y6xcp0n6uqar'
const LEG = '1G7DTEBhMFgt8sXtZMuNKwjhDXnApbLiu8'
const TESTNET = 'tb1q5kmvl0ghnqls5s64zsfkxs7pl6y6xcp0n6uqar'
const PK = '02' + '11'.repeat(32)

let falhas = 0
const conf = (nome: string, cond: boolean) => {
  console.log(`${cond ? 'ok   ' : 'FALHA'} ${nome}`)
  if (!cond) falhas++
}
const erro = async (f: () => Promise<unknown>) => {
  try { await f(); return '' } catch (e: any) { return String(e?.message) }
}

function falsa(o: Partial<Record<string, any>> = {}) {
  const log: any[] = []
  const st = { conta: o.conta ?? WPKH, ativa: o.ativa as string | undefined }
  const p: any = {
    log, st,
    connect: async () => {
      log.push(['connect'])
      if (o.recusa) throw { code: 4001, message: 'User rejected the request.' }
      return { address: o.vazia ? '' : st.conta, publicKey: PK }
    },
    getAccounts: async () => [st.ativa ?? st.conta],
    getPublicKey: async () => PK,
    signMessage: async (m: string, t: string) => {
      log.push(['signMessage', m, t])
      if (o.recusaAssinar) throw { code: 4001, message: 'User rejected the request.' }
      return 'c2ln'
    },
  }
  return p
}
const instala = (w: Record<string, unknown>) => { (globalThis as any).window = w }

;(async () => {
  const okx = createSatsConnectConnector('okx')
  const xverse = createSatsConnectConnector('xverse')

  // deteccao
  instala({})
  conf('sem nada no window, a OKX nao esta instalada', okx.isInstalled() === false)
  let p = falsa()
  instala({ okxwallet: { bitcoin: p } })
  conf('so o okxwallet.bitcoin, sem btc_providers: a OKX esta instalada (o caso do relato)', okx.isInstalled() === true)
  conf('o objeto da OKX nao liga a Xverse', xverse.isInstalled() === false)
  instala({ okxwallet: {} })
  conf('okxwallet sem a parte bitcoin nao conta', okx.isInstalled() === false)

  // conexao pelo classico
  p = falsa()
  instala({ okxwallet: { bitcoin: p } })
  const acc = await okx.connect()
  conf('conexao classica: ordinals = pagamento = o endereco unico', acc.ordinalsAddress === WPKH && acc.paymentAddress === WPKH && acc.walletId === 'okx')
  conf('conexao classica: a chave publica vem junto', acc.ordinalsPublicKey === PK && acc.paymentPublicKey === PK)

  // assinatura pelo classico
  const s = await okx.signMessage(WPKH, 'desafio')
  conf('assinatura: BIP-322 simples nomeado', s.protocol === 'bip322' && s.signature === 'c2ln' && JSON.stringify(p.log.at(-1)) === JSON.stringify(['signMessage', 'desafio', 'bip322-simple']))
  p.st.ativa = TR
  const trocou = await erro(() => okx.signMessage(WPKH, 'desafio'))
  conf('conta ativa trocada: nao assina', /switched to another account/.test(trocou))
  p.st.ativa = WPKH.toUpperCase()
  conf('bech32 em maiusculas e a mesma conta', (await okx.signMessage(WPKH, 'desafio')).signature === 'c2ln')

  // legado 1...
  p = falsa({ conta: LEG })
  instala({ okxwallet: { bitcoin: p } })
  await okx.connect()
  const l = await okx.signMessage(LEG, 'desafio')
  conf('legado 1...: ECDSA', l.protocol === 'ecdsa' && p.log.at(-1)[2] === 'ecdsa')

  // erros
  instala({ okxwallet: { bitcoin: falsa({ recusa: true }) } })
  conf('recusa na conexao', /refused the connection/.test(await erro(() => okx.connect())))
  instala({ okxwallet: { bitcoin: falsa({ vazia: true }) } })
  conf('conta vazia: pede para desbloquear', /Unlock OKX Wallet/.test(await erro(() => okx.connect())))
  instala({ okxwallet: { bitcoin: falsa({ conta: TESTNET }) } })
  conf('endereco de testnet: recusado', /cannot verify/.test(await erro(() => okx.connect())))
  instala({ okxwallet: { bitcoin: falsa({ recusaAssinar: true }) } })
  await okx.disconnect?.()
  conf('recusa na assinatura', /declined/.test(await erro(() => okx.signMessage(WPKH, 'desafio'))))

  // a conta que voltou do localStorage (sem conexao nesta aba) assina pelo classico quando nao ha anuncio
  p = falsa()
  instala({ okxwallet: { bitcoin: p } })
  await okx.disconnect?.()
  conf('conta restaurada assina pelo classico', (await okx.signMessage(WPKH, 'desafio')).protocol === 'bip322')

  console.log(falhas ? `\n${falhas} falha(s)` : '\ntudo ok')
  process.exit(falhas ? 1 : 0)
})()
