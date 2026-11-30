// DOG Citizen, pagamento: as PORTAS para o Bitcoin Core e para o indexador (ord), e a conferência de que os dois falam da
// mesma cadeia. Roda SÓ na máquina do operador, ao lado do node: o site (Vercel) não alcança nada disto, e nada disto é
// exposto à internet.
//
// Cada um no seu papel:
//   Bitcoin Core   valida Bitcoin, diz o que está gasto, estima taxa, testa aceitação e transmite. NÃO entende Runes.
//   ord            diz quanto de cada Rune e que inscrições há em cada saída. NÃO transmite nada por aqui.
//
// O acesso é o que os scripts da casa já usam (scripts/dog_mempool_watcher.py, scripts/ord_http.py):
//   BITCOIN_RPC_URL (padrão http://127.0.0.1:8332), cookie em BITCOIN_DATADIR/.cookie (padrão ~/.bitcoin) ou
//   BITCOIN_RPC_USER/BITCOIN_RPC_PASSWORD; ORD_HTTP_URL (padrão http://127.0.0.1:8080).
// Credencial nunca vai para log, repositório ou navegador: é lida do ambiente ou do arquivo de cookie na hora do pedido.
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Rede } from './bitcoin'

export interface SaidaNode {
  sats: bigint
  script: string
  confirmacoes: number
}
export type EstadoTx = { estado: 'mempool' } | { estado: 'confirmada'; altura: number; hash: string; confirmacoes: number } | { estado: 'desconhecida' }

export interface NoBitcoin {
  info(): Promise<{ chain: string; blocks: number; headers: number; hash: string; ibd: boolean; pruned: boolean; version: string }>
  hashDaAltura(altura: number): Promise<string | null>
  /** todos os UTXOs confirmados e de mempool de um endereço (scantxoutset: não precisa de carteira nem de índice) */
  utxosDoEndereco(endereco: string): Promise<Array<{ txid: string; vout: number } & SaidaNode>>
  /** a saída, se ainda NÃO gasta (olhando a mempool); null = gasta ou desconhecida */
  saida(txid: string, vout: number): Promise<SaidaNode | null>
  /** sat/vB para confirmar em `blocos`; null = o node não tem estimativa */
  taxaEstimada(blocos: number): Promise<number | null>
  /** testmempoolaccept: o node aceitaria? NÃO transmite */
  aceitaria(rawHex: string): Promise<{ aceita: boolean; motivo?: string; vsize?: number; taxaSats?: number }>
  enviar(rawHex: string): Promise<{ ok: true; txid: string } | { ok: false; jaConhecida: boolean; erro: string }>
  /** onde a transação está. `desdeAltura`: de que bloco em diante procurar quando o node não tem txindex */
  transacao(txid: string, desdeAltura: number): Promise<EstadoTx>
  /** o bloco ainda está na cadeia principal? */
  blocoNaCadeia(hash: string): Promise<boolean>
}

export interface SaidaOrd {
  /** nome espaçado da Rune -> unidades */
  runes: Record<string, bigint>
  inscricoes: string[]
  gasto: boolean
}
export interface Indexador {
  estado(): Promise<{ altura: number; hash: string | null; detalhe: Record<string, unknown> }>
  rune(idOuNome: string): Promise<{ id: string; nome: string; divisibility: number } | null>
  /** o que o índice sabe de cada outpoint; outpoint que ele não conhece fica FORA do mapa */
  saidas(outpoints: string[]): Promise<Map<string, SaidaOrd>>
}

// ── saúde: node e indexador na mesma cadeia ──────────────────────────────────────────────────────────────────────
const CADEIA: Record<Rede, string> = { mainnet: 'main', testnet: 'test', signet: 'signet', regtest: 'regtest' }

export interface Saude {
  ok: boolean
  problemas: string[]
  node: { chain: string; blocks: number; headers: number; hash: string; ibd: boolean; pruned: boolean; version: string } | null
  ord: { altura: number; hash: string | null } | null
  conferidoEm: string
}

/**
 * O pagamento só anda com: node na rede esperada, sincronizado, indexador na MESMA altura (ou até `maxAtraso` blocos atrás)
 * e com o MESMO hash de bloco naquela altura. Qualquer divergência, atraso ou falha de leitura é problema, e problema PAUSA.
 */
export async function conferirSaude(no: NoBitcoin, ord: Indexador, rede: Rede, maxAtraso: number, agoraMs: number): Promise<Saude> {
  const problemas: string[] = []
  let node: Saude['node'] = null
  let o: Saude['ord'] = null
  try {
    node = await no.info()
    if (node.chain !== CADEIA[rede]) problemas.push(`node: rede ${node.chain}, esperada ${CADEIA[rede]}`)
    if (node.ibd) problemas.push('node: ainda em sincronização inicial')
    if (node.headers - node.blocks > 1) problemas.push(`node: ${node.headers - node.blocks} blocos atrás dos cabeçalhos`)
  } catch (e) {
    problemas.push(`node: sem resposta (${msg(e)})`)
  }
  try {
    const s = await ord.estado()
    o = { altura: s.altura, hash: s.hash }
  } catch (e) {
    problemas.push(`indexador: sem resposta (${msg(e)})`)
  }
  if (node && o) {
    const atraso = node.blocks - o.altura
    if (atraso < 0) problemas.push(`indexador: ${-atraso} blocos À FRENTE do node (cadeias diferentes?)`)
    if (atraso > maxAtraso) problemas.push(`indexador: ${atraso} blocos atrás do node (limite ${maxAtraso})`)
    if (!o.hash) problemas.push('indexador: não informou o hash do bloco indexado (não dá para provar que é a mesma cadeia)')
    else {
      const doNode = await no.hashDaAltura(o.altura).catch(() => null)
      if (doNode !== o.hash) problemas.push(`divergência: na altura ${o.altura} o node tem ${doNode ?? '?'} e o indexador ${o.hash}`)
    }
  }
  return { ok: problemas.length === 0, problemas, node, ord: o, conferidoEm: new Date(agoraMs).toISOString() }
}
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 160)

// ── Bitcoin Core por JSON-RPC ────────────────────────────────────────────────────────────────────────────────────
export interface OpcoesNode {
  url?: string
  datadir?: string
  user?: string
  password?: string
  prazoMs?: number
  fetch?: typeof fetch
}

class ErroRpc extends Error {
  constructor(
    readonly codigo: number,
    mensagem: string,
  ) {
    super(mensagem)
  }
}

export function bitcoinCore(o: OpcoesNode = {}): NoBitcoin {
  const url = o.url ?? process.env.BITCOIN_RPC_URL ?? 'http://127.0.0.1:8332'
  const busca = o.fetch ?? fetch
  // o cookie troca a cada partida do bitcoind: lido a cada pedido, nunca guardado
  const credencial = (): string => {
    const user = o.user ?? process.env.BITCOIN_RPC_USER
    const password = o.password ?? process.env.BITCOIN_RPC_PASSWORD
    if (user && password) return `${user}:${password}`
    const dir = o.datadir ?? process.env.BITCOIN_DATADIR ?? join(homedir(), '.bitcoin')
    return readFileSync(process.env.BITCOIN_RPC_COOKIE ?? join(dir, '.cookie'), 'utf8').trim()
  }
  async function rpc<T>(metodo: string, params: unknown[] = [], prazoMs = o.prazoMs ?? 30_000): Promise<T> {
    const r = await busca(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(credencial()).toString('base64')}` },
      body: JSON.stringify({ jsonrpc: '1.0', id: 'dog-citizen', method: metodo, params }),
      signal: AbortSignal.timeout(prazoMs),
    })
    const corpo = (await r.json().catch(() => null)) as { result?: T; error?: { code: number; message: string } | null } | null
    if (corpo?.error) throw new ErroRpc(corpo.error.code, `${metodo}: ${corpo.error.message}`)
    if (!r.ok || !corpo) throw new Error(`${metodo}: HTTP ${r.status}`)
    return corpo.result as T
  }
  // BTC (decimal de 8 casas, como o Core escreve) para sats, sem passar por float
  const sats = (v: unknown): bigint => {
    const [i, f = ''] = String(v).split('.')
    return BigInt(i!) * 100_000_000n + BigInt((f + '00000000').slice(0, 8))
  }
  return {
    async info() {
      const [b, n] = await Promise.all([
        rpc<{ chain: string; blocks: number; headers: number; bestblockhash: string; initialblockdownload: boolean; pruned: boolean }>('getblockchaininfo'),
        rpc<{ subversion: string }>('getnetworkinfo'),
      ])
      return { chain: b.chain, blocks: b.blocks, headers: b.headers, hash: b.bestblockhash, ibd: b.initialblockdownload, pruned: b.pruned, version: n.subversion }
    },
    hashDaAltura: (altura) => rpc<string>('getblockhash', [altura]).catch(() => null),
    async utxosDoEndereco(endereco) {
      const tip = (await rpc<{ blocks: number }>('getblockchaininfo')).blocks
      // scantxoutset percorre o conjunto de UTXOs inteiro: em mainnet leva de dezenas de segundos a minutos
      const r = await rpc<{ success: boolean; unspents: Array<{ txid: string; vout: number; scriptPubKey: string; amount: number | string; height: number }> }>(
        'scantxoutset',
        ['start', [`addr(${endereco})`]],
        15 * 60_000,
      )
      if (!r.success) throw new Error('scantxoutset: não completou')
      return r.unspents.map((u) => ({ txid: u.txid, vout: u.vout, sats: sats(u.amount), script: u.scriptPubKey, confirmacoes: u.height > 0 ? tip - u.height + 1 : 0 }))
    },
    async saida(txid, vout) {
      const r = await rpc<{ value: number | string; confirmations: number; scriptPubKey: { hex: string } } | null>('gettxout', [txid, vout, true])
      return r ? { sats: sats(r.value), script: r.scriptPubKey.hex, confirmacoes: r.confirmations } : null
    },
    async taxaEstimada(blocos) {
      const r = await rpc<{ feerate?: number | string }>('estimatesmartfee', [blocos])
      if (r.feerate === undefined) return null
      // BTC/kvB -> sat/vB, arredondado para cima em centésimos
      return Math.ceil(Number(sats(r.feerate)) / 10) / 100
    },
    async aceitaria(rawHex) {
      const [r] = await rpc<Array<{ allowed: boolean; 'reject-reason'?: string; vsize?: number; fees?: { base?: number | string } }>>('testmempoolaccept', [[rawHex]])
      return { aceita: r!.allowed, motivo: r!['reject-reason'], vsize: r!.vsize, taxaSats: r!.fees?.base !== undefined ? Number(sats(r!.fees.base)) : undefined }
    },
    async enviar(rawHex) {
      try {
        return { ok: true, txid: await rpc<string>('sendrawtransaction', [rawHex]) }
      } catch (e) {
        // -27: já está na cadeia; "txn-already-in-mempool"/"already known": já está na mempool. É a MESMA transação
        const m = msg(e)
        const ja = (e instanceof ErroRpc && e.codigo === -27) || /already in (block ?chain|mempool|utxo set)|txn-already-(known|in-mempool)/i.test(m)
        return { ok: false, jaConhecida: ja, erro: m }
      }
    },
    async transacao(txid, desdeAltura) {
      try {
        await rpc('getmempoolentry', [txid])
        return { estado: 'mempool' }
      } catch {
        /* não está na mempool: procura nos blocos */
      }
      // com txindex o node responde direto; sem, percorre os blocos desde o envio (a transação é nova: são poucos)
      try {
        const t = await rpc<{ blockhash?: string; confirmations?: number }>('getrawtransaction', [txid, true])
        if (t.blockhash && (t.confirmations ?? 0) > 0) {
          const h = await rpc<{ height: number }>('getblockheader', [t.blockhash])
          return { estado: 'confirmada', altura: h.height, hash: t.blockhash, confirmacoes: t.confirmations! }
        }
      } catch {
        /* sem txindex */
      }
      const tip = (await rpc<{ blocks: number }>('getblockchaininfo')).blocks
      for (let a = Math.max(0, desdeAltura); a <= tip; a++) {
        const hash = await rpc<string>('getblockhash', [a])
        const b = await rpc<{ tx: string[]; confirmations: number }>('getblock', [hash, 1])
        if (b.tx.includes(txid)) return { estado: 'confirmada', altura: a, hash, confirmacoes: b.confirmations }
      }
      return { estado: 'desconhecida' }
    },
    async blocoNaCadeia(hash) {
      const h = await rpc<{ confirmations: number }>('getblockheader', [hash]).catch(() => null)
      return !!h && h.confirmations >= 1
    },
  }
}

// ── ord pelo servidor HTTP (a mesma leitura do scripts/ord_http.py) ──────────────────────────────────────────────
export interface OpcoesOrd {
  url?: string
  lote?: number
  prazoMs?: number
  fetch?: typeof fetch
}

/** quantias de Rune são u128: os inteiros grandes do JSON viram texto antes do parse, para nada passar por float */
export const jsonSemFloat = (texto: string): unknown => JSON.parse(texto.replace(/(:\s*)(\d{15,})(\s*[,}\]])/g, '$1"$2"$3'))

export function ordHttp(o: OpcoesOrd = {}): Indexador {
  const base = (o.url ?? process.env.ORD_HTTP_URL ?? 'http://127.0.0.1:8080').replace(/\/+$/, '')
  const busca = o.fetch ?? fetch
  async function pedir(metodo: 'GET' | 'POST', caminho: string, corpo?: unknown): Promise<{ status: number; valor: unknown }> {
    const r = await busca(base + caminho, {
      method: metodo,
      headers: { accept: 'application/json', ...(corpo !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(o.prazoMs ?? 60_000),
    })
    const texto = await r.text()
    let valor: unknown = texto
    try {
      valor = jsonSemFloat(texto)
    } catch {
      /* texto puro */
    }
    return { status: r.status, valor }
  }
  const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
  const inteiro = (v: unknown): bigint => (typeof v === 'number' ? BigInt(v) : typeof v === 'string' && /^\d+$/.test(v) ? BigInt(v) : 0n)
  function lerSaida(bruto: unknown): SaidaOrd {
    const s = obj(bruto)
    const runes: Record<string, bigint> = {}
    // 0.23.x devolve um mapa { "NOME•ESPAÇADO": { amount, divisibility, symbol } }
    for (const [nome, pilha] of Object.entries(obj(s.runes))) {
      const q = inteiro(obj(pilha).amount)
      if (q > 0n) runes[nome] = q
    }
    return { runes, inscricoes: Array.isArray(s.inscriptions) ? s.inscriptions.map(String) : [], gasto: s.spent === true }
  }
  return {
    async estado() {
      const s = await pedir('GET', '/status')
      if (s.status !== 200) throw new Error(`ord /status: HTTP ${s.status}`)
      const altura = Number(obj(s.valor).height)
      if (!Number.isInteger(altura)) throw new Error('ord /status: sem altura indexada')
      const h = await pedir('GET', `/blockhash/${altura}`).catch(() => null)
      const hash = h && h.status === 200 && typeof h.valor === 'string' && /^[0-9a-f]{64}$/.test(h.valor.trim().replace(/"/g, '')) ? h.valor.trim().replace(/"/g, '') : null
      return { altura, hash, detalhe: obj(s.valor) }
    },
    async rune(idOuNome) {
      const r = await pedir('GET', `/rune/${encodeURIComponent(idOuNome)}`)
      if (r.status === 404) return null
      if (r.status !== 200) throw new Error(`ord /rune: HTTP ${r.status}`)
      const e = obj(obj(r.valor).entry)
      const id = obj(r.valor).id
      if (typeof id !== 'string' || typeof e.spaced_rune !== 'string' || typeof e.divisibility !== 'number') return null
      return { id, nome: e.spaced_rune, divisibility: e.divisibility }
    },
    async saidas(outpoints) {
      const out = new Map<string, SaidaOrd>()
      const tamanho = o.lote ?? Number(process.env.ORD_HTTP_BATCH ?? 500)
      // um outpoint que o servidor não conhece derruba o lote com 404: divide até isolar (como o ord_http.py)
      const pegar = async (parte: string[]): Promise<void> => {
        if (!parte.length) return
        const r = await pedir('POST', '/outputs', parte)
        if (r.status === 200 && Array.isArray(r.valor)) {
          for (const info of r.valor) if (typeof obj(info).outpoint === 'string') out.set(String(obj(info).outpoint), lerSaida(info))
          return
        }
        if (r.status !== 404) throw new Error(`ord /outputs: HTTP ${r.status}`)
        if (parte.length === 1) return
        const meio = parte.length >> 1
        await pegar(parte.slice(0, meio))
        await pegar(parte.slice(meio))
      }
      for (let i = 0; i < outpoints.length; i += tamanho) await pegar(outpoints.slice(i, i + tamanho))
      return out
    },
  }
}
