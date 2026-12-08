// Rodar: PGLITE=/caminho/node_modules/@electric-sql/pglite/dist/index.js npx tsx --test lib/citizen/payout/operador.sql.test.ts
// O operador do pagamento de ponta a ponta, em AMBIENTE ISOLADO: banco em memória (o SQL de verdade da 055), node e indexador
// simulados em rede regtest, chave de teste gerada na hora e uma Rune de teste. Nenhum DOG e nenhuma rede de verdade.
//
// O que o node simulado sabe fazer de errado, de propósito: cair antes de aceitar o envio, aceitar e perder a resposta,
// despejar da mempool, recusar o reenvio, gastar uma entrada por fora (conflito) e reorganizar o último bloco. O indexador
// simulado sabe atrasar, divergir de cadeia e creditar errado.
//
// Limite: o indexador simulado credita com o MESMO código de alocação do verificador. O que este arquivo prova é a
// orquestração e a recuperação. A interpretação do runestone por um `ord` de verdade só se prova num regtest com ord.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as bitcoin from 'bitcoinjs-lib'
import * as ecc from '@bitcoinerlab/secp256k1'
import { ECPairFactory } from 'ecpair'
import { agirAdmin, solicitar, visao, type AdminDeps, type Posse } from '../service'
import { abrirBancoLocal, type BancoLocal } from '../sql-local'
import { deHex, hex, lerTx } from './bitcoin'
import type { EstadoTx, Indexador, NoBitcoin, SaidaOrd } from './node'
import { monitorar, Parada, preparar, registrarAssinada, saldo, transmitir, type OperadorDeps } from './operador'
import { alocar, decifrar } from './runestone'

bitcoin.initEccLib(ecc)
const ECPair = ECPairFactory(ecc)
const NET = bitcoin.networks.regtest
const PGLITE = process.env.PGLITE
const pular = PGLITE ? false : 'sem PGLITE: o SQL da 055 NAO foi exercitado'
const C = 'founding_s01'
const ADMIN = 'bc1padmin'
const RUNE = { id: '840000:3', nome: 'DOG•GO•TO•THE•MOON', divisibility: 5 }
const DOG = 100_000n
const hashDe = (n: number, sal = 0): string => (n * 7919 + sal).toString(16).padStart(64, sal ? 'e' : 'b')

/** um node e um indexador de mentira, com a mesma interface dos de verdade */
class Cadeia {
  altura = 900_000
  ordAltura = 900_000
  ordParado = false
  ordOutraCadeia = false
  rede = 'regtest'
  taxa: number | null = 2
  falhaEnvio: null | 'antes' | 'depois' = null
  recusaEnvio: string | null = null
  envios = 0
  utxos = new Map<string, { sats: bigint; script: string; altura: number }>()
  mempool = new Map<string, string>()
  blocos = new Map<number, { hash: string; txs: string[]; gastos: Map<string, { sats: bigint; script: string; altura: number }> }>()
  runes = new Map<string, Record<string, bigint>>()
  inscricoes = new Map<string, string[]>()
  private filaOrd: Array<() => void> = []
  private sal = 0

  fundo(txid: string, sats: bigint, script: string, rune = 0n): void {
    this.utxos.set(`${txid}:0`, { sats, script, altura: this.altura - 10 })
    if (rune > 0n) this.runes.set(`${txid}:0`, { [RUNE.nome]: rune })
  }
  private gastaNaMempool(op: string): boolean {
    for (const h of this.mempool.values()) if (lerTx(deHex(h)).entradas.some((e) => `${e.txid}:${e.vout}` === op)) return true
    return false
  }
  minerar(n = 1): void {
    for (let i = 0; i < n; i++) {
      this.altura++
      const gastos = new Map<string, { sats: bigint; script: string; altura: number }>()
      const txs = [...this.mempool.keys()]
      for (const [txid, h] of this.mempool) {
        const tx = lerTx(deHex(h))
        const entra = new Map<string, bigint>()
        for (const e of tx.entradas) {
          const op = `${e.txid}:${e.vout}`
          gastos.set(op, this.utxos.get(op)!)
          this.utxos.delete(op)
          for (const [nome, q] of Object.entries(this.runes.get(op) ?? {})) entra.set(nome === RUNE.nome ? RUNE.id : nome, (entra.get(nome) ?? 0n) + q)
        }
        tx.saidas.forEach((s, v) => {
          if (s.script[0] !== 0x6a) this.utxos.set(`${txid}:${v}`, { sats: s.sats, script: hex(s.script), altura: this.altura })
        })
        const scripts = tx.saidas.map((s) => s.script)
        const al = alocar(scripts, entra, decifrar(scripts))
        const entradas = tx.entradas.map((e) => `${e.txid}:${e.vout}`)
        this.filaOrd.push(() => {
          for (const op of entradas) this.runes.delete(op)
          al.porSaida.forEach((m, v) => {
            const q = m.get(RUNE.id)
            if (q) this.runes.set(`${txid}:${v}`, { [RUNE.nome]: q })
          })
        })
      }
      this.mempool.clear()
      this.blocos.set(this.altura, { hash: hashDe(this.altura, this.sal), txs, gastos })
    }
    if (!this.ordParado) this.sincronizarOrd()
  }
  sincronizarOrd(): void {
    for (const f of this.filaOrd.splice(0)) f()
    this.ordAltura = this.altura
  }
  /** o último bloco sai da cadeia; as transações dele voltam para a mempool e um bloco vazio toma o lugar */
  reorg(): void {
    const b = this.blocos.get(this.altura)!
    for (const [op, u] of b.gastos) this.utxos.set(op, u)
    for (const txid of b.txs) for (const op of [...this.utxos.keys()]) if (op.startsWith(`${txid}:`)) this.utxos.delete(op)
    this.sal++
    this.blocos.set(this.altura, { hash: hashDe(this.altura, this.sal), txs: [], gastos: new Map() })
  }

  no: NoBitcoin = {
    info: async () => ({ chain: this.rede, blocks: this.altura, headers: this.altura, hash: this.blocos.get(this.altura)?.hash ?? hashDe(this.altura), ibd: false, pruned: false, version: '/Satoshi:teste/' }),
    hashDaAltura: async (a) => this.blocos.get(a)?.hash ?? (a <= this.altura ? hashDe(a) : null),
    utxosDoEndereco: async (endereco) => {
      const script = hex(Uint8Array.from(bitcoin.address.toOutputScript(endereco, NET)))
      return [...this.utxos].filter(([op, u]) => u.script === script && !this.gastaNaMempool(op)).map(([op, u]) => ({ txid: op.split(':')[0]!, vout: Number(op.split(':')[1]), sats: u.sats, script: u.script, confirmacoes: this.altura - u.altura + 1 }))
    },
    saida: async (txid, vout) => {
      const u = this.utxos.get(`${txid}:${vout}`)
      return u && !this.gastaNaMempool(`${txid}:${vout}`) ? { sats: u.sats, script: u.script, confirmacoes: this.altura - u.altura + 1 } : null
    },
    taxaEstimada: async () => this.taxa,
    aceitaria: async (h) => {
      const tx = lerTx(deHex(h))
      const falta = tx.entradas.find((e) => !this.utxos.has(`${e.txid}:${e.vout}`))
      return falta ? { aceita: false, motivo: 'missing-inputs' } : { aceita: true, vsize: tx.vsize }
    },
    enviar: async (h) => {
      this.envios++
      const tx = lerTx(deHex(h))
      if (this.falhaEnvio === 'antes') {
        this.falhaEnvio = null
        throw new Error('ETIMEDOUT antes de o node receber')
      }
      if (this.mempool.has(tx.txid)) return { ok: false, jaConhecida: true, erro: 'txn-already-in-mempool' }
      if (this.recusaEnvio) return { ok: false, jaConhecida: false, erro: this.recusaEnvio }
      if (tx.entradas.some((e) => !this.utxos.has(`${e.txid}:${e.vout}`) || this.gastaNaMempool(`${e.txid}:${e.vout}`))) return { ok: false, jaConhecida: false, erro: 'bad-txns-inputs-missingorspent' }
      this.mempool.set(tx.txid, h)
      if (this.falhaEnvio === 'depois') {
        this.falhaEnvio = null
        throw new Error('ETIMEDOUT depois de o node aceitar')
      }
      return { ok: true, txid: tx.txid }
    },
    transacao: async (txid): Promise<EstadoTx> => {
      if (this.mempool.has(txid)) return { estado: 'mempool' }
      for (const [a, b] of this.blocos) if (b.txs.includes(txid)) return { estado: 'confirmada', altura: a, hash: b.hash, confirmacoes: this.altura - a + 1 }
      return { estado: 'desconhecida' }
    },
    blocoNaCadeia: async (hash) => [...this.blocos.values()].some((b) => b.hash === hash),
  }
  ord: Indexador = {
    estado: async () => ({ altura: this.ordAltura, hash: this.ordOutraCadeia ? 'f'.repeat(64) : (this.blocos.get(this.ordAltura)?.hash ?? hashDe(this.ordAltura)), detalhe: {} }),
    rune: async (id) => (id === RUNE.id ? { id: RUNE.id, nome: RUNE.nome, divisibility: RUNE.divisibility } : null),
    saidas: async (ops) => {
      const out = new Map<string, SaidaOrd>()
      for (const op of ops) {
        const existe = this.utxos.has(op)
        const conhecida = existe || [...this.blocos.values()].some((b) => b.gastos.has(op))
        if (conhecida) out.set(op, { runes: { ...(this.runes.get(op) ?? {}) }, inscricoes: this.inscricoes.get(op) ?? [], gasto: !existe })
      }
      return out
    },
  }
}

interface Cena {
  db: BancoLocal
  cadeia: Cadeia
  d: OperadorDeps
  adm: AdminDeps
  admin(corpo: Record<string, unknown>): Promise<Record<string, unknown>>
  assinar(psbt: string, mexer?: (p: bitcoin.Psbt) => void): string
  cidadaos: string[]
  /** prepara, aprova o lote exato e registra a assinada: o lote fica 'signed' */
  ateAssinado(): Promise<{ lote: string; txid: string }>
  enderecoDe(i: number): string
}

async function cena(n = 3): Promise<Cena> {
  const db = await abrirBancoLocal(PGLITE!)
  const chave = ECPair.makeRandom({ network: NET })
  const carteira = bitcoin.payments.p2wpkh({ pubkey: Buffer.from(chave.publicKey), network: NET })
  const script = hex(Uint8Array.from(carteira.output!))
  const cadeia = new Cadeia()
  cadeia.fundo('a1'.repeat(32), 10_000n, script, 1_000_000n * DOG)
  cadeia.fundo('b2'.repeat(32), 150_000n, script)
  const relogio = { t: Date.parse('2026-12-01T12:00:00Z') }
  const posses = new Map<string, Posse>()
  const adm: AdminDeps = {
    rpc: db.rpc, enabled: true, mainnetPayouts: false, dominio: 'play.dogcity.space', agora: () => relogio.t, nonce: () => '0'.repeat(32),
    assinaturaValida: () => false, posse: async (a) => posses.get(a) ?? null,
  }
  const admin = (corpo: Record<string, unknown>) => agirAdmin(adm, ADMIN, corpo)
  const regras = {
    starts_at: '2020-01-01T00:00:00Z', ends_at: '2099-01-01T00:00:00Z', terms_version: 't1',
    holder: { required: false }, land: { accept: ['mint'], snapshot_block: 900000 }, licence: { tiers: ['personal'], registry_version: 'r1' },
    campaign_wallet: { address: carteira.address }, fees: { btc_reserve_sats: 150000, max_fee_sats_per_batch: 5000, max_fee_rate: 5 },
    selection: { criterion: 'first' }, review: { contest_days: 7, rules_url: 'https://dogcity.space/citizen/rules' }, payout: { confirmations: 3, postage_sats: 546 }, x: { required: false },
  }
  assert.equal((await admin({ action: 'rules_set', config: regras })).ok, true)
  for (const m of ['kraken_hq', 'sphere']) await admin({ action: 'mission_set', mission: m, config: { zone: { x: 0, z: 0, r: 50 }, videos: [{ id: 'v', version: 1, duration_s: 30 }] } })
  assert.equal((await admin({ action: 'campaign_state', to: 'open' })).ok, true)
  const destinos: string[] = []
  const cidadaos: string[] = []
  for (let i = 0; i < n; i++) {
    const a = 'bc1p' + 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'[i] + 'q'.repeat(57)
    cidadaos.push(a)
    const k = ECPair.makeRandom({ network: NET })
    const destino = i % 2 ? bitcoin.payments.p2wpkh({ pubkey: Buffer.from(k.publicKey), network: NET }).address! : bitcoin.payments.p2tr({ internalPubkey: Buffer.from(k.publicKey).subarray(1, 33), network: NET }).address!
    destinos.push(destino)
    await db.sql(`insert into public.dogcity_profiles (address, handle) values ($1, $2)`, [a, `user${i}`])
    const conta = await db.rpc('dogcity_phone_account_of', { p_address: a, p_create: true })
    const insc = (await db.rpc('dogcity_citizen_enroll', { p_campaign: C, p_account: conta, p_address: a, p_terms: 't1' })) as { citizen: string }
    await db.sql(`insert into public.dogcity_citizen_mission_progress (citizen, mission, def_version) select $1, m.id, m.version from public.dogcity_citizen_mission_def m where m.campaign_id = $2`, [insc.citizen, C])
    await db.sql(`update public.dogcity_citizen_enrollment set payout_address = $2 where id = $1`, [insc.citizen, destino])
    posses.set(a, { lotsFrom: 'mint', lots: [{ lot: `S01-Q01-B0001-L${String(i + 1).padStart(3, '0')}`, tier: 'personal' }] })
    assert.equal((await solicitar(adm, a)).ok, true)
  }
  for (const al of (await db.sql(`select id from public.dogcity_citizen_allocation order by slot`)) as Array<{ id: string }>) {
    await admin({ action: 'review', allocation: al.id, to: 'reviewed', reason: 'evidências conferidas' })
    assert.equal((await admin({ action: 'review', allocation: al.id, to: 'approved', reason: 'dentro da regra publicada' })).ok, true)
  }
  const d: OperadorDeps = { rpc: db.rpc, no: cadeia.no, ord: cadeia.ord, campanha: C, rede: 'regtest', mainnetPayouts: false, agora: () => relogio.t }
  const assinador = { publicKey: Buffer.from(chave.publicKey), sign: (h: Buffer) => Buffer.from(chave.sign(h)) }
  const assinar = (psbtB64: string, mexer?: (p: bitcoin.Psbt) => void): string => {
    const p = bitcoin.Psbt.fromBase64(psbtB64, { network: NET })
    mexer?.(p)
    p.signAllInputs(assinador)
    p.finalizeAllInputs()
    return p.extractTransaction().toHex()
  }
  const ateAssinado = async (): Promise<{ lote: string; txid: string }> => {
    const p = await preparar(d)
    assert.equal((await admin({ action: 'batch_approve', batch: p.lote, hash: p.hash })).ok, true)
    await registrarAssinada(d, p.lote, assinar(p.psbt))
    return { lote: p.lote, txid: p.txid }
  }
  return { db, cadeia, d, adm, admin, assinar, cidadaos, ateAssinado, enderecoDe: (i) => destinos[i]! }
}

const parada = (motivo: string) => (e: unknown): boolean => e instanceof Parada && e.motivo === motivo
const estadoLote = async (db: BancoLocal): Promise<string[]> => ((await db.sql(`select state from public.dogcity_citizen_payout_batch order by created_at`)) as Array<{ state: string }>).map((r) => r.state)

test('saldo da carteira da campanha: DOG confirmado e BTC limpo, lidos do node e do indexador', { skip: pular }, async () => {
  const { db, cadeia, d } = await cena(1)
  const script = [...cadeia.utxos.values()][0]!.script
  cadeia.fundo('c3'.repeat(32), 5_000n, script)
  cadeia.inscricoes.set(`${'c3'.repeat(32)}:0`, ['abc...i0'])
  const s = await saldo(d)
  assert.deepEqual([s.rune_dog, s.rune_units, s.btc_limpo_sats, s.utxos, s.utxos_fora, s.rune.divisibility], ['1000000', (1_000_000n * DOG).toString(), '150000', 3, 1, 5])
  await db.fechar()
})

test('preparar NÃO assina nem transmite: monta, verifica, trava os UTXOs e espera a aprovação do lote exato', { skip: pular }, async () => {
  const { db, cadeia, d, admin, assinar, enderecoDe } = await cena()
  const p = await preparar(d)
  assert.equal(cadeia.mempool.size, 0)
  assert.equal(cadeia.envios, 0)
  assert.deepEqual(await estadoLote(db), ['built'])
  assert.deepEqual([p.manifesto.n, p.manifesto.network, p.manifesto.rune.divisibility, p.manifesto.amount_units], [3, 'regtest', 5, (10_000n * DOG).toString()])
  assert.deepEqual(p.manifesto.recipients.map((r) => r.address), [enderecoDe(0), enderecoDe(1), enderecoDe(2)])
  assert.equal(p.manifesto.change.rune_units, (970_000n * DOG).toString(), 'o troco de DOG volta para a carteira da campanha')
  assert.equal(p.conferencia.ok, true)
  assert.deepEqual(await db.rpc('dogcity_citizen_utxo_locked', { p_outpoints: [`${'a1'.repeat(32)}:0`, `${'b2'.repeat(32)}:0`] }), [`${'a1'.repeat(32)}:0`])
  // rodar de novo (job reexecutado) não monta um segundo lote para as mesmas alocações
  await assert.rejects(preparar(d), parada('nothing_approved'))
  // sem aprovação do admin, a assinada não é aceita; com o hash errado, a aprovação não vale
  await assert.rejects(registrarAssinada(d, p.lote, assinar(p.psbt)), parada('not_awaiting_signature'))
  assert.equal((await admin({ action: 'batch_approve', batch: p.lote, hash: '0'.repeat(64) })).why, 'hash_mismatch')
  assert.equal((await admin({ action: 'batch_approve', batch: p.lote, hash: p.hash })).ok, true)
  // uma transação OUTRA (destinatário trocado), mesmo assinada pela chave certa, é recusada
  const trocada = assinar(p.psbt, (ps) => {
    ;(ps.data.globalMap.unsignedTx as unknown as { tx: bitcoin.Transaction }).tx.outs[0]!.script = bitcoin.address.toOutputScript(enderecoDe(1), NET)
  })
  await assert.rejects(registrarAssinada(d, p.lote, trocada), parada('signed_tx_differs'))
  await assert.rejects(registrarAssinada(d, p.lote, 'zz'), parada('signed_tx_unreadable'))
  const r = await registrarAssinada(d, p.lote, assinar(p.psbt))
  assert.equal(r.txid, p.txid)
  assert.deepEqual(await estadoLote(db), ['signed'])
  assert.equal(cadeia.mempool.size, 0, 'registrar a assinada ainda não transmite')
  await db.fechar()
})

test('o lote PARA quando o node ou o indexador não estão em ordem, quando a taxa passa do limite e quando falta saldo', { skip: pular }, async () => {
  const { db, cadeia, d } = await cena()
  // indexador atrasado
  cadeia.ordParado = true
  cadeia.minerar(2)
  await assert.rejects(preparar(d), (e: unknown) => parada('node_or_indexer_unhealthy')(e) && (e as Parada).detalhes.some((x) => x.includes('2 blocos atrás')))
  cadeia.sincronizarOrd()
  // indexador em outra cadeia (mesma altura, outro hash)
  cadeia.ordOutraCadeia = true
  await assert.rejects(preparar(d), (e: unknown) => parada('node_or_indexer_unhealthy')(e) && (e as Parada).detalhes.some((x) => x.startsWith('divergência')))
  cadeia.ordOutraCadeia = false
  // node em outra rede
  cadeia.rede = 'main'
  await assert.rejects(preparar(d), parada('node_or_indexer_unhealthy'))
  cadeia.rede = 'regtest'
  // sem estimativa de taxa não se inventa uma; acima do limite aprovado o lote para
  cadeia.taxa = null
  await assert.rejects(preparar(d), parada('fee_estimate_unavailable'))
  cadeia.taxa = 40
  await assert.rejects(preparar(d), parada('fee_rate_above_limit'))
  cadeia.taxa = 2
  // o indexador devolve outra Rune para o id: nada é construído
  const runeBoa = cadeia.ord.rune
  cadeia.ord.rune = async () => ({ id: RUNE.id, nome: 'OUTRA•RUNE', divisibility: 5 })
  await assert.rejects(preparar(d), parada('rune_name_mismatch'))
  cadeia.ord.rune = runeBoa
  // saldo insuficiente de DOG, e depois de BTC (nunca se tira DOG da recompensa para pagar taxa)
  const dog = cadeia.runes.get(`${'a1'.repeat(32)}:0`)!
  cadeia.runes.set(`${'a1'.repeat(32)}:0`, { [RUNE.nome]: 20_000n * DOG })
  await assert.rejects(preparar(d), parada('insufficient_rune'))
  cadeia.runes.set(`${'a1'.repeat(32)}:0`, dog)
  cadeia.utxos.get(`${'a1'.repeat(32)}:0`)!.sats = 600n
  cadeia.utxos.get(`${'b2'.repeat(32)}:0`)!.sats = 900n
  await assert.rejects(preparar(d), parada('insufficient_btc'))
  assert.deepEqual(await estadoLote(db), [], 'nenhuma tentativa deixou lote, trava ou alocação presa')
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_allocation where state = 'approved'`))[0]!.n, 3)
  await db.fechar()
})

test('os fatos mudaram entre a aprovação e a assinatura (apareceu inscrição na entrada): a assinada é recusada', { skip: pular }, async () => {
  const { db, cadeia, d, admin, assinar } = await cena()
  const p = await preparar(d)
  await admin({ action: 'batch_approve', batch: p.lote, hash: p.hash })
  cadeia.inscricoes.set(`${'a1'.repeat(32)}:0`, ['abc...i0'])
  await assert.rejects(registrarAssinada(d, p.lote, assinar(p.psbt)), (e: unknown) => parada('verification_failed')(e) && (e as Parada).detalhes.some((x) => x.includes('tem inscrição')))
  assert.deepEqual(await estadoLote(db), ['awaiting_signature'])
  await db.fechar()
})

test('mainnet só com a chave: MAINNET_PAYOUTS_ENABLED desligada não transmite nada', { skip: pular }, async () => {
  const { db, cadeia, d, ateAssinado } = await cena()
  const { lote } = await ateAssinado()
  await assert.rejects(transmitir({ ...d, rede: 'mainnet', mainnetPayouts: false }, lote), parada('mainnet_payouts_disabled'))
  // com a chave ligada, um serviço de mainnet ainda não envia um lote de outra rede
  await assert.rejects(transmitir({ ...d, rede: 'mainnet', mainnetPayouts: true }, lote), parada('network_mismatch'))
  assert.equal(cadeia.envios, 0)
  assert.deepEqual(await estadoLote(db), ['signed'])
  await db.fechar()
})

test('queda ANTES do envio: fica broadcast_pending, e repetir envia a MESMA transação uma vez', { skip: pular }, async () => {
  const { db, cadeia, d, ateAssinado } = await cena()
  const { lote, txid } = await ateAssinado()
  cadeia.falhaEnvio = 'antes'
  const r1 = await transmitir(d, lote)
  assert.deepEqual([r1.estado, r1.txid], ['broadcast_pending', txid])
  assert.deepEqual([await estadoLote(db), cadeia.mempool.size], [['broadcast_pending'], 0])
  const r2 = await transmitir(d, lote)
  assert.deepEqual(r2, { estado: 'broadcast', txid, reenviada: true })
  assert.deepEqual([await estadoLote(db), [...cadeia.mempool.keys()]], [['broadcast'], [txid]])
  // já transmitido: chamar de novo não envia nada
  await assert.rejects(transmitir(d, lote), parada('not_ready_to_broadcast'))
  assert.equal((await db.sql(`select count(*)::int n from public.dogcity_citizen_tx_attempt`))[0]!.n, 1)
  await db.fechar()
})

test('queda DEPOIS do envio (a resposta se perdeu): o node é consultado pela mesma transação e nada é reenviado', { skip: pular }, async () => {
  const { db, cadeia, d, ateAssinado } = await cena()
  const { lote, txid } = await ateAssinado()
  cadeia.falhaEnvio = 'depois'
  assert.deepEqual(await transmitir(d, lote), { estado: 'broadcast', txid, reenviada: false })
  assert.deepEqual([cadeia.envios, cadeia.mempool.size], [1, 1])
  await db.fechar()
})

test('o processo morreu entre enviar e gravar: o monitor acha a transação no node e segue, sem segundo envio', { skip: pular }, async () => {
  const { db, cadeia, d, ateAssinado } = await cena()
  const { lote, txid } = await ateAssinado()
  // o que ficou gravado: 'broadcast_pending'. O que o node tem: a transação
  const raw = String((await db.sql(`select raw_hex from public.dogcity_citizen_tx_attempt`))[0]!.raw_hex)
  await db.rpc('dogcity_citizen_batch_tx', { p_batch: lote, p_txid: txid, p_to: 'broadcast_pending', p_block_hash: null, p_height: null, p_confs: null, p_actor: 't', p_note: null })
  cadeia.mempool.set(txid, raw)
  const [r] = await monitorar(d)
  assert.deepEqual([r!.antes, r!.depois, cadeia.envios], ['broadcast_pending', 'broadcast', 0])
  await db.fechar()
})

test('enviado não é recebido: só com as confirmações pedidas E o indexador creditando cada saída vira "10.000 DOG recebidos"', { skip: pular }, async () => {
  const { db, cadeia, d, adm, ateAssinado, cidadaos } = await cena()
  const { lote, txid } = await ateAssinado()
  await transmitir(d, lote)
  const etapa = async (): Promise<string> => (await visao(adm, cidadaos[0]!))!.me!.stage
  assert.equal(await etapa(), 'sent')
  assert.equal((await monitorar(d))[0]!.nota, 'na mempool, aguardando bloco')
  cadeia.minerar(1)
  assert.equal((await monitorar(d))[0]!.nota, '1 de 3 confirmações')
  assert.equal(await etapa(), 'sent')
  // 3 confirmações na rede, mas o INDEXADOR ainda não chegou no bloco: continua "enviada"
  cadeia.ordParado = true
  cadeia.minerar(2)
  const atrasado = (await monitorar(d))[0]!
  assert.ok(atrasado.depois === 'broadcast' && atrasado.nota.includes('indexador ainda não conferível'), atrasado.nota)
  assert.equal(await etapa(), 'sent')
  cadeia.sincronizarOrd()
  const fim = (await monitorar(d))[0]!
  assert.deepEqual([fim.depois, fim.nota], ['confirmed', 'confirmada (3) e conferida no indexador: 4 de 4 saídas'])
  assert.equal(await etapa(), 'received')
  const v = (await visao(adm, cidadaos[0]!))!
  assert.deepEqual([v.me!.allocation!.txid, v.me!.allocation!.confirmations, v.campaign.paid, v.campaign.paid_dog], [txid, 3, 3, 30000])
  // o indexador credita exatamente 10.000 DOG em cada saída de destinatário e o troco na carteira da campanha
  assert.deepEqual([0, 1, 2, 3].map((i) => cadeia.runes.get(`${txid}:${i}`)?.[RUNE.nome]), [10_000n * DOG, 10_000n * DOG, 10_000n * DOG, 970_000n * DOG])
  // mais uma volta do monitor não muda nada
  assert.deepEqual((await monitorar(d)).map((r) => [r.antes, r.depois]), [['confirmed', 'confirmed']])
  await db.fechar()
})

test('o indexador credita diferente do aprovado: o lote para em revisão manual e ninguém é marcado como pago', { skip: pular }, async () => {
  const { db, cadeia, d, adm, ateAssinado, cidadaos } = await cena()
  const { lote, txid } = await ateAssinado()
  await transmitir(d, lote)
  cadeia.minerar(3)
  cadeia.runes.set(`${txid}:1`, { [RUNE.nome]: 9_999n * DOG })
  const r = (await monitorar(d))[0]!
  assert.deepEqual([r.depois, r.nota], ['manual_review', 'o indexador NÃO confere com a alocação aprovada'])
  const v = (await visao(adm, cidadaos[0]!))!
  assert.deepEqual([v.me!.stage, v.campaign.paid], ['manual_review', 0])
  await db.fechar()
})

test('saiu da mempool: reenvia a MESMA transação; se o node recusar, para; entrada gasta por fora é conflito', { skip: pular }, async () => {
  const { db, cadeia, d, ateAssinado } = await cena()
  const { lote, txid } = await ateAssinado()
  await transmitir(d, lote)
  // despejada
  cadeia.mempool.delete(txid)
  let r = (await monitorar(d))[0]!
  assert.deepEqual([r.depois, [...cadeia.mempool.keys()], r.nota], ['broadcast', [txid], 'tinha saído da mempool: a mesma transação foi reenviada'])
  // despejada de novo e o node recusa (taxa mínima subiu)
  cadeia.mempool.delete(txid)
  cadeia.recusaEnvio = 'min relay fee not met'
  r = (await monitorar(d))[0]!
  assert.deepEqual([r.depois, r.nota], ['manual_review', 'despejada e recusada no reenvio'])
  assert.equal((await db.sql(`select state from public.dogcity_citizen_tx_attempt`))[0]!.state, 'dropped')
  // em revisão manual nada anda sozinho, e as alocações continuam presas ao lote (nenhum pagamento novo se abre)
  assert.equal((await monitorar(d))[0]!.nota, 'em revisão manual: espera decisão de um admin')
  await assert.rejects(preparar(d), parada('nothing_approved'))
  await db.fechar()

  // CONFLITO, em outra cena: uma entrada do lote foi gasta por outra transação
  const c2 = await cena()
  const l2 = await c2.ateAssinado()
  await transmitir(c2.d, l2.lote)
  c2.cadeia.mempool.delete(l2.txid)
  c2.cadeia.utxos.delete(`${'a1'.repeat(32)}:0`)
  const r2 = (await monitorar(c2.d))[0]!
  assert.deepEqual([r2.depois, r2.nota], ['manual_review', 'CONFLITO: entrada gasta por outra transação'])
  assert.equal((await c2.db.sql(`select state from public.dogcity_citizen_tx_attempt`))[0]!.state, 'conflicted')
  assert.equal(c2.cadeia.envios, 1, 'nada foi reenviado')
  await c2.db.fechar()
})

test('reorganização depois de confirmado: revisão manual, a mesma transação volta a confirmar, e continua um pagamento só', { skip: pular }, async () => {
  const { db, cadeia, d, adm, admin, ateAssinado, cidadaos } = await cena()
  const { lote, txid } = await ateAssinado()
  await transmitir(d, lote)
  cadeia.minerar(3)
  assert.equal((await monitorar(d))[0]!.depois, 'confirmed')
  // o bloco da confirmação (3 atrás) sai da cadeia
  cadeia.altura -= 2
  cadeia.blocos.delete(cadeia.altura + 1)
  cadeia.blocos.delete(cadeia.altura + 2)
  const raw = String((await db.sql(`select raw_hex from public.dogcity_citizen_tx_attempt`))[0]!.raw_hex)
  cadeia.reorg()
  cadeia.mempool.set(txid, raw)
  cadeia.ordAltura = cadeia.altura
  const r = (await monitorar(d))[0]!
  assert.deepEqual([r.antes, r.depois, r.nota], ['confirmed', 'manual_review', 'reorganização: o bloco da confirmação saiu da cadeia'])
  const v = (await visao(adm, cidadaos[0]!))!
  assert.deepEqual([v.me!.stage, v.campaign.paid], ['manual_review', 0], 'deixa de constar como pago até confirmar de novo')
  // o admin devolve o lote para 'broadcast' (não pode pular para confirmado sem o monitor conferir de novo... mas pode voltar)
  assert.equal((await admin({ action: 'batch_resume', batch: lote, to: 'broadcast', reason: 'a mesma transação voltou para a mempool depois do reorg' })).ok, true)
  cadeia.minerar(3)
  const de_novo = (await monitorar(d))[0]!
  assert.equal(de_novo.depois, 'confirmed', de_novo.nota)
  assert.deepEqual(
    [(await db.sql(`select count(*)::int n from public.dogcity_citizen_payout_item where active`))[0]!.n, (await db.sql(`select count(*)::int n from public.dogcity_citizen_tx_attempt`))[0]!.n, (await db.sql(`select count(*)::int n from public.dogcity_citizen_payout_batch`))[0]!.n, cadeia.envios],
    [3, 1, 1, 1],
    'três itens, uma tentativa, um lote, um envio',
  )
  assert.equal((await visao(adm, cidadaos[0]!))!.campaign.paid_dog, 30000)
  await db.fechar()
})
