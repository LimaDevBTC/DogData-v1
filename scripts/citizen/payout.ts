#!/usr/bin/env -S npx tsx
// DOG Citizen: o serviço PRIVADO de pagamento, em linha de comando. Roda na máquina do operador, ao lado do Bitcoin Core e
// do ord. Não tem chave privada, não assina e não expõe porta nenhuma.
//
//   npx tsx scripts/citizen/payout.ts inspect             só LEITURA: versões, rede, sincronia, índices, a Rune no indexador
//   npx tsx scripts/citizen/payout.ts health              node e indexador na mesma cadeia? (grava o relatório para o painel)
//   npx tsx scripts/citizen/payout.ts balance             DOG confirmado e BTC limpo da carteira da campanha
//   npx tsx scripts/citizen/payout.ts prepare [--limit N] monta e verifica um lote com as alocações aprovadas. NÃO transmite
//   npx tsx scripts/citizen/payout.ts show <lote>         o lote gravado (manifesto, itens, tentativas, travas)
//   npx tsx scripts/citizen/payout.ts splitfile <lote>    o splitfile do `ord wallet split` equivalente (rota alternativa)
//   npx tsx scripts/citizen/payout.ts signed <lote> <arquivo.hex>   registra a transação assinada (confere; NÃO transmite)
//   npx tsx scripts/citizen/payout.ts broadcast <lote>    transmite a transação gravada (ou confirma que já chegou)
//   npx tsx scripts/citizen/payout.ts monitor [--loop S]  uma volta (ou uma a cada S segundos) pelos lotes vivos
//
// Ambiente:
//   CITIZEN_NETWORK            mainnet | testnet | signet | regtest   (padrão: regtest; mainnet tem de ser escrito)
//   MAINNET_PAYOUTS_ENABLED    true para permitir `broadcast` em mainnet (padrão: desligado)
//   CITIZEN_CAMPAIGN           padrão founding_s01
//   CITIZEN_PAYOUT_DIR         onde ficam manifesto, PSBT e a assinada (padrão ~/.local/share/dogdata/citizen-payout)
//   CITIZEN_MAX_ORD_LAG        blocos que o indexador pode estar atrás do node (padrão 0)
//   BITCOIN_RPC_URL, BITCOIN_DATADIR (cookie) ou BITCOIN_RPC_USER/BITCOIN_RPC_PASSWORD; ORD_HTTP_URL
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   (tudo menos `inspect`)
//
// Nada daqui imprime credencial. A saída é JSON, uma linha por resultado, para caber em log e em revisão.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import type { Rede } from '../../lib/citizen/payout/bitcoin'
import { splitfileOrd, type Manifesto } from '../../lib/citizen/payout/lote'
import { bitcoinCore, conferirSaude, ordHttp } from '../../lib/citizen/payout/node'
import { monitorar, Parada, preparar, registrarAssinada, saldo, saude, transmitir, type OperadorDeps } from '../../lib/citizen/payout/operador'
import type { Rpc } from '../../lib/citizen/service'

const REDES: readonly Rede[] = ['mainnet', 'testnet', 'signet', 'regtest']
const rede = (process.env.CITIZEN_NETWORK ?? 'regtest') as Rede
const campanha = process.env.CITIZEN_CAMPAIGN ?? 'founding_s01'
const pasta = process.env.CITIZEN_PAYOUT_DIR ?? join(homedir(), '.local', 'share', 'dogdata', 'citizen-payout')
const mainnetPayouts = process.env.MAINNET_PAYOUTS_ENABLED === 'true'
const sai = (v: unknown): void => {
  console.log(JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x)))
}

function banco(): Rpc {
  const url = process.env.SUPABASE_URL
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !chave) throw new Parada('missing_env', ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'])
  const db = createClient(url, chave, { auth: { persistSession: false } })
  return async (fn, args) => {
    const { data, error } = await db.rpc(fn, args)
    if (error) throw new Error(`${fn}: ${error.message}`)
    return data
  }
}

function deps(): OperadorDeps {
  return {
    rpc: banco(),
    no: bitcoinCore(),
    ord: ordHttp(),
    campanha,
    rede,
    mainnetPayouts,
    agora: () => Date.now(),
    maxAtrasoOrd: Number(process.env.CITIZEN_MAX_ORD_LAG ?? 0),
    // o arquivo local é gravado ANTES de o passo seguir: se o banco cair, o manifesto e a assinada continuam em disco
    async guardar(nome, conteudo) {
      await mkdir(pasta, { recursive: true, mode: 0o700 })
      await writeFile(join(pasta, nome), conteudo, { mode: 0o600 })
    },
    ator: `payout-service@${process.env.HOSTNAME ?? 'local'}`,
  }
}

/** Só leitura, sem banco: o que o operador confere ANTES de qualquer coisa (e manda junto no pedido de aprovação). */
async function inspecionar(): Promise<void> {
  const no = bitcoinCore()
  const ord = ordHttp()
  const tentativa = async <T>(f: () => Promise<T>): Promise<T | { erro: string }> => f().catch((e: unknown) => ({ erro: e instanceof Error ? e.message.slice(0, 200) : String(e) }))
  const node = await tentativa(() => no.info())
  const indexador = await tentativa(() => ord.estado())
  const rune = await tentativa(() => ord.rune(process.env.CITIZEN_RUNE_ID ?? '840000:3'))
  const conferencia = await tentativa(() => conferirSaude(no, ord, rede, Number(process.env.CITIZEN_MAX_ORD_LAG ?? 0), Date.now()))
  const taxa = await tentativa(() => no.taxaEstimada(6))
  sai({
    comando: 'inspect',
    rede_esperada: rede,
    bitcoin_core: node,
    indexador,
    rune,
    taxa_estimada_sat_vb_6_blocos: taxa,
    mesma_cadeia: conferencia,
    notas: [
      'Nada foi alterado: só getblockchaininfo, getnetworkinfo, getblockhash, estimatesmartfee e GET no ord.',
      'Se `indexador.hash` vier null, a rota /blockhash/<altura> desta versão do ord responde em outra forma: o pagamento fica PARADO até isso ser conferido (ver lib/citizen/README.md).',
      'O saldo por endereço usa scantxoutset no Bitcoin Core e POST /outputs no ord: não precisa de --index-addresses.',
    ],
  })
}

async function principal(): Promise<void> {
  const [comando, ...resto] = process.argv.slice(2)
  if (!REDES.includes(rede)) throw new Parada('bad_network', [String(process.env.CITIZEN_NETWORK)])
  const opcao = (nome: string): string | undefined => {
    const i = resto.indexOf(`--${nome}`)
    return i >= 0 ? resto[i + 1] : undefined
  }
  switch (comando) {
    case 'inspect':
      return inspecionar()
    case 'health':
      return sai({ comando, ...(await saude(deps())) })
    case 'balance':
      return sai({ comando, ...(await saldo(deps())) })
    case 'prepare': {
      const p = await preparar(deps(), Number(opcao('limit') ?? 100))
      return sai({
        comando,
        lote: p.lote,
        hash_do_manifesto: p.hash,
        txid: p.txid,
        rede: p.manifesto.network,
        destinatarios: p.manifesto.recipients.map((r) => ({ vout: r.vout, endereco: r.address, unidades: r.amount_units, sats: r.sats })),
        quantidade_por_destinatario_dog: p.manifesto.amount_dog,
        taxa: p.manifesto.fee,
        troco: p.manifesto.change,
        entradas: p.manifesto.inputs,
        conferencia: p.conferencia.resumo,
        arquivos: { pasta, manifesto: `lote-${p.hash.slice(0, 16)}-manifesto.json`, psbt: `lote-${p.hash.slice(0, 16)}.psbt` },
        proximo: [
          'NADA foi assinado nem transmitido.',
          `1. Um admin confere destinatários, quantidades, taxa e troco e aprova ESTE hash no painel (/admin/citizen): ${p.hash}`,
          '2. A carteira da campanha assina a PSBT do arquivo acima, SEM transmitir, e extrai a transação em hex.',
          `3. npx tsx scripts/citizen/payout.ts signed ${p.lote} <arquivo.hex>`,
          `4. npx tsx scripts/citizen/payout.ts broadcast ${p.lote}`,
        ],
      })
    }
    case 'show': {
      if (!resto[0]) throw new Parada('usage', ['show <lote>'])
      return sai({ comando, lote: await deps().rpc('dogcity_citizen_batch_get', { p_batch: resto[0] }) })
    }
    case 'splitfile': {
      if (!resto[0]) throw new Parada('usage', ['splitfile <lote>'])
      const b = (await deps().rpc('dogcity_citizen_batch_get', { p_batch: resto[0] })) as { manifest: Manifesto } | null
      if (!b) throw new Parada('batch_not_found')
      process.stdout.write(splitfileOrd(b.manifest))
      return
    }
    case 'signed': {
      if (!resto[0] || !resto[1]) throw new Parada('usage', ['signed <lote> <arquivo.hex>'])
      const hexAssinada = (await readFile(resto[1], 'utf8')).trim()
      const r = await registrarAssinada(deps(), resto[0], hexAssinada)
      return sai({ comando, lote: resto[0], txid: r.txid, vsize: r.vsize, conferencia: r.conferencia.resumo, proximo: `A transação está gravada e NÃO foi transmitida. Para enviar: broadcast ${resto[0]}` })
    }
    case 'broadcast': {
      if (!resto[0]) throw new Parada('usage', ['broadcast <lote>'])
      return sai({ comando, lote: resto[0], rede, ...(await transmitir(deps(), resto[0])) })
    }
    case 'monitor': {
      const d = deps()
      const cada = Number(opcao('loop') ?? 0)
      for (;;) {
        sai({ comando, em: new Date().toISOString(), saude: (await saude(d)).problemas, lotes: await monitorar(d) })
        if (!(cada > 0)) return
        await new Promise((r) => setTimeout(r, Math.max(15, cada) * 1000))
      }
    }
    default:
      throw new Parada('usage', ['inspect | health | balance | prepare [--limit N] | show <lote> | splitfile <lote> | signed <lote> <arquivo.hex> | broadcast <lote> | monitor [--loop S]'])
  }
}

principal().catch((e: unknown) => {
  // uma Parada é o serviço se recusando a seguir: sai com o motivo e código 2, sem pilha
  if (e instanceof Parada) {
    sai({ parou: e.motivo, detalhes: e.detalhes })
    process.exit(2)
  }
  sai({ erro: e instanceof Error ? e.message : String(e) })
  process.exit(1)
})
