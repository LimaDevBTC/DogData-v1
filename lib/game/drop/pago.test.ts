// Rodar: node --import tsx --test lib/game/drop/pago.test.ts
//
// O botão Pago da caixaforte (pago.ts e pago-fios.ts): o pedido, a conferência da transação (runestones montados aqui
// com o codificador do pagamento do Citizen), o serviço com o banco de MENTIRA e um GitHub falso, e os fios (explorador
// de reserva e a issue atribuída). Endereços: os vetores válidos da BIP-350 e da BIP-173, nenhuma carteira de jogador.
import test from 'node:test'
import assert from 'node:assert/strict'
import { hex } from '@/lib/citizen/payout/bitcoin'
import { codificar, leb128, type Edict } from '@/lib/citizen/payout/runestone'
import { conferirTransacao, corpoIssue, issueEhDoSlot, lerPedidoPago, marcarDropPago, tituloIssue, txEsploraDe, type DepsPago, type TxEsplora } from './pago'
import { githubDropPago, txDoExplorador } from './pago-fios'
import { MemoryDropStore } from './store-memory'

const A = 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0'
const A_SCRIPT = '512079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const B = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const B_SCRIPT = '0014751e76e8199196d454941c45d1b3a323f1433bd6'
const TESOURO = '5120' + '11'.repeat(32)
const TXID = 'ab'.repeat(32)
const OUTRO_TXID = 'cd'.repeat(32)
const DOG = { block: 840000n, tx: 3n }
const DEZ_MIL = 10_000n * 100_000n
const H = 3600_000
const SLOT = '2026-12-14-noon'
const CLAIM_AT = Date.parse('2026-12-14T17:03:32Z')

const op = (edicts: Edict[], pointer: number | null = null): string => hex(codificar({ edicts, pointer }))
const tx = (scripts: string[], status: TxEsplora['status'] = { confirmed: false }, txid = TXID): TxEsplora => ({
  txid, vout: scripts.map((s) => ({ scriptpubkey: s, value: s.startsWith('6a') ? 0 : 546 })), status,
})
/** a forma das transações do fundador: troco, ganhador, OP_RETURN, troco em BTC */
const pagamento = (destino = A_SCRIPT, amount = DEZ_MIL, id = DOG): TxEsplora => tx([TESOURO, destino, op([{ id, amount, output: 1 }]), TESOURO])

// ── o pedido ────────────────────────────────────────────────────────────────

test('pedido: slot ou slots (sem repetir, até 4), txid em minúsculas, post do X sem a consulta', () => {
  assert.deepEqual(lerPedidoPago({ slot: SLOT, txid: TXID.toUpperCase() }), { ok: true, pedido: { slots: [SLOT], txid: TXID, postAlvo: null } })
  const r = lerPedidoPago({ slots: [SLOT, SLOT, '2026-12-14-midnight'], txid: TXID, post_alvo: 'https://x.com/dogcity_space/status/1867000000000000000?s=20' })
  assert.deepEqual(r, { ok: true, pedido: { slots: [SLOT, '2026-12-14-midnight'], txid: TXID, postAlvo: 'https://x.com/dogcity_space/status/1867000000000000000' } })
  assert.equal(lerPedidoPago({ postAlvo: 'https://twitter.com/a/status/1', slot: SLOT, txid: TXID }).ok, true)
})

test('pedido: recusa corpo, slot, txid e post fora da forma', () => {
  assert.deepEqual(lerPedidoPago(null), { ok: false, why: 'invalid', campo: 'corpo' })
  assert.deepEqual(lerPedidoPago([]), { ok: false, why: 'invalid', campo: 'corpo' })
  assert.deepEqual(lerPedidoPago({ txid: TXID }), { ok: false, why: 'invalid', campo: 'slots' })
  assert.deepEqual(lerPedidoPago({ slot: '2026-12-14-tarde', txid: TXID }), { ok: false, why: 'invalid', campo: 'slots' })
  assert.deepEqual(lerPedidoPago({ slots: ['2026-12-11-noon', '2026-12-12-noon', '2026-12-13-noon', '2026-12-14-noon', '2026-12-15-noon'], txid: TXID }), { ok: false, why: 'invalid', campo: 'slots' })
  assert.deepEqual(lerPedidoPago({ slot: SLOT, txid: TXID.slice(1) }), { ok: false, why: 'invalid', campo: 'txid' })
  assert.deepEqual(lerPedidoPago({ slot: SLOT, txid: `${TXID.slice(1)}g` }), { ok: false, why: 'invalid', campo: 'txid' })
  assert.deepEqual(lerPedidoPago({ slot: SLOT, txid: TXID, post_alvo: 'https://evil.example/status/1' }), { ok: false, why: 'invalid', campo: 'post_alvo' })
  assert.deepEqual(lerPedidoPago({ slot: SLOT, txid: TXID, post_alvo: 42 }), { ok: false, why: 'invalid', campo: 'post_alvo' })
})

// ── a conferência ───────────────────────────────────────────────────────────

test('conferência: 10.000 DOG para a saída do ganhador passa', () => {
  const c = conferirTransacao(pagamento(), [{ slot: SLOT, wallet: A, amount: 10000 }])
  assert.deepEqual(c, { ok: true, erros: [], porCarteira: [{ wallet: A, slots: [SLOT], recebe: DEZ_MIL.toString(), pede: DEZ_MIL.toString() }] })
})

test('conferência: valor menor, outra carteira, outra rune, sem runestone e cenotaph recusam', () => {
  const alvo = [{ slot: SLOT, wallet: A, amount: 10000 }]
  assert.match(conferirTransacao(pagamento(A_SCRIPT, DEZ_MIL / 2n), alvo).erros.join(), /recebe 5,000 DOG; o drop pede 10,000/)
  assert.match(conferirTransacao(pagamento(B_SCRIPT), alvo).erros.join(), /nenhuma saída da transação vai para a carteira do ganhador/)
  assert.match(conferirTransacao(pagamento(A_SCRIPT, DEZ_MIL, { block: 840000n, tx: 4n }), alvo).erros.join(), /não manda DOG/)
  assert.match(conferirTransacao(tx([TESOURO, A_SCRIPT]), alvo).erros.join(), /não tem runestone/)
  // edict para a saída 9 de uma transação de 3 saídas: cenotaph (os DOG seriam queimados)
  const corpo = [0, ...leb128(840000n), ...leb128(3n), ...leb128(DEZ_MIL), ...leb128(9n)]
  const cenotaph = tx([TESOURO, A_SCRIPT, hex(Uint8Array.from([0x6a, 0x5d, corpo.length, ...corpo]))])
  assert.match(conferirTransacao(cenotaph, alvo).erros.join(), /cenotaph/)
})

test('conferência: edict de "todo o saldo" (quantidade 0) não dá para medir e recusa', () => {
  const c = conferirTransacao(pagamento(A_SCRIPT, 0n), [{ slot: SLOT, wallet: A, amount: 10000 }])
  assert.equal(c.ok, false)
  assert.match(c.erros.join(), /todo o saldo/)
})

test('conferência: uma transação paga dois ganhadores; a mesma carteira em dois drops precisa da soma', () => {
  const dois = tx([TESOURO, A_SCRIPT, B_SCRIPT, op([{ id: DOG, amount: DEZ_MIL, output: 1 }, { id: DOG, amount: DEZ_MIL, output: 2 }])])
  assert.equal(conferirTransacao(dois, [{ slot: SLOT, wallet: A, amount: 10000 }, { slot: '2026-12-14-midnight', wallet: B, amount: 10000 }]).ok, true)
  const r = conferirTransacao(pagamento(), [{ slot: SLOT, wallet: A, amount: 10000 }, { slot: '2026-12-14-midnight', wallet: A, amount: 10000 }])
  assert.equal(r.ok, false)
  assert.equal(r.porCarteira[0]!.pede, (2n * DEZ_MIL).toString())
})

test('conferência: o edict que divide entre todas as saídas conta para a saída do ganhador', () => {
  const t = tx([A_SCRIPT, TESOURO])
  t.vout.push({ scriptpubkey: op([{ id: DOG, amount: DEZ_MIL, output: 3 }]), value: 0 })
  assert.equal(conferirTransacao(t, [{ slot: SLOT, wallet: A, amount: 10000 }]).ok, true)
})

test('explorador: forma estranha vira null; o txid tem de ser o pedido', () => {
  const bom = { txid: TXID, vout: [{ scriptpubkey: A_SCRIPT, value: 546 }], status: { confirmed: true, block_height: 980162, block_time: 1797267799 } }
  assert.deepEqual(txEsploraDe(bom, TXID), bom)
  assert.equal(txEsploraDe(bom, OUTRO_TXID), null)
  assert.equal(txEsploraDe({ ...bom, vout: [{ scriptpubkey: 'zz', value: 1 }] }, TXID), null)
  assert.equal(txEsploraDe({ ...bom, status: {} }, TXID), null)
  assert.equal(txEsploraDe('x', TXID), null)
})

// ── a issue ─────────────────────────────────────────────────────────────────

test('issue: o título e o bloco combinados com o fundador e o Grok, campo a campo', () => {
  const d = { slot: SLOT, kind: 'noon' as const, ganhador: 'dogs', xVerificado: null, amount: 10000, txid: TXID, atrasado: false, postAlvo: null }
  assert.equal(tituloIssue(d), 'Drop pago: 2026-12-14 noon · dogs · 10,000 $DOG')
  const corpo = corpoIssue(d)
  const bloco = corpo.split('```')[1]!.replace(/^\n/, '').replace(/\n$/, '').split('\n')
  assert.deepEqual(bloco, [
    `slot: ${SLOT}`, 'turno: noon', 'ganhador_jogo: dogs', 'x_verificado: ', 'valor: 10000', `txid: ${TXID}`,
    `link: https://dogcity.space/tx/bitcoin/${TXID}`, 'atrasado: não', 'post_alvo: ',
  ])
  assert.match(corpoIssue({ ...d, atrasado: true, postAlvo: 'https://x.com/a/status/1' }), /atrasado: sim\npost_alvo: https:\/\/x\.com\/a\/status\/1\n/)
  assert.equal(issueEhDoSlot(corpo, SLOT), true)
  assert.equal(issueEhDoSlot(corpo, '2026-12-14-midnight'), false)
  assert.equal(issueEhDoSlot(null, SLOT), false)
})

// ── o serviço ───────────────────────────────────────────────────────────────

function montar(o: { tx?: TxEsplora | null | 'fora'; github?: boolean | 'falha'; agora?: number } = {}) {
  const store = new MemoryDropStore()
  store.claims.set(SLOT, { slot: SLOT, kind: 'noon', wallet: A, lot: 'S05-Q09-B0760-L024', amount: 10000, x: 0, z: 0, at: CLAIM_AT, paidTxid: null })
  store.handles.set(A, 'dogs')
  const issues: Array<{ titulo: string; corpo: string }> = []
  const gh = o.github ?? true
  const deps: DepsPago = {
    store,
    tx: async () => {
      const t = o.tx === undefined ? pagamento() : o.tx
      if (t === 'fora') throw new Error('fora')
      return t
    },
    github: {
      configurado: gh !== false,
      async issueDoSlot(slot) {
        const i = issues.findIndex((x) => issueEhDoSlot(x.corpo, slot))
        return i >= 0 ? `https://github.com/LimaDevBTC/dogcity-mundo/issues/${i + 1}` : null
      },
      async abrir(titulo, corpo) {
        if (gh === 'falha') throw new Error('github 500')
        issues.push({ titulo, corpo })
        return `https://github.com/LimaDevBTC/dogcity-mundo/issues/${issues.length}`
      },
    },
    agora: () => o.agora ?? CLAIM_AT + 2 * H,
  }
  return { deps, store, issues }
}

test('serviço: marca, abre a issue com o nome do jogo e responde o link do nosso explorador', async () => {
  const { deps, store, issues } = montar()
  const r = await marcarDropPago(deps, { slot: SLOT, txid: TXID })
  assert.equal(r.status, 200)
  assert.equal(r.body.link, `https://dogcity.space/tx/bitcoin/${TXID}`)
  assert.equal(r.body.confirmado, false)
  assert.deepEqual(r.body.drops, [{ slot: SLOT, ganhador: 'dogs', amount: 10000, atrasado: false, marcado: 'agora', issue: { ok: true, url: 'https://github.com/LimaDevBTC/dogcity-mundo/issues/1', nova: true } }])
  assert.equal(store.claims.get(SLOT)!.paidTxid, TXID)
  assert.equal(store.pagoEm.get(SLOT), CLAIM_AT + 2 * H, 'na fila: a hora do clique')
  assert.equal(issues.length, 1)
  assert.equal(issues[0]!.titulo, 'Drop pago: 2026-12-14 noon · dogs · 10,000 $DOG')
})

test('serviço: confirmada, o pago é a hora do bloco; passou de 24 h, atrasado', async () => {
  const bloco = Math.floor((CLAIM_AT + 30 * H) / 1000)
  const { deps, store, issues } = montar({ tx: { ...pagamento(), status: { confirmed: true, block_height: 980200, block_time: bloco } } })
  const r = await marcarDropPago(deps, { slot: SLOT, txid: TXID })
  assert.equal(r.body.bloco, 980200)
  assert.equal(store.pagoEm.get(SLOT), bloco * 1000)
  assert.match(issues[0]!.corpo, /atrasado: sim/)
})

test('serviço: repetir com o mesmo txid não marca de novo nem abre outra issue', async () => {
  const { deps, issues } = montar()
  await marcarDropPago(deps, { slot: SLOT, txid: TXID })
  const r = await marcarDropPago(deps, { slot: SLOT, txid: TXID })
  assert.equal(r.status, 200)
  assert.deepEqual((r.body.drops as Array<Record<string, unknown>>)[0]!.marcado, 'ja')
  assert.deepEqual((r.body.drops as Array<Record<string, unknown>>)[0]!.issue, { ok: true, url: 'https://github.com/LimaDevBTC/dogcity-mundo/issues/1', nova: false })
  assert.equal(issues.length, 1)
})

test('serviço: o GitHub falhou, o drop fica pago; o segundo clique abre a issue que faltou', async () => {
  const m = montar({ github: 'falha' })
  const r1 = await marcarDropPago(m.deps, { slot: SLOT, txid: TXID })
  assert.equal(r1.status, 200)
  assert.deepEqual((r1.body.drops as Array<Record<string, unknown>>)[0]!.issue, { ok: false, why: 'github_failed' })
  assert.equal(m.store.claims.get(SLOT)!.paidTxid, TXID)
  m.deps.github.abrir = async (titulo, corpo) => {
    m.issues.push({ titulo, corpo })
    return 'https://github.com/LimaDevBTC/dogcity-mundo/issues/7'
  }
  const r2 = await marcarDropPago(m.deps, { slot: SLOT, txid: TXID })
  assert.deepEqual((r2.body.drops as Array<Record<string, unknown>>)[0]!.issue, { ok: true, url: 'https://github.com/LimaDevBTC/dogcity-mundo/issues/7', nova: true })
})

test('serviço: sem o token do GitHub, marca e avisa github_unconfigured', async () => {
  const { deps, store } = montar({ github: false })
  const r = await marcarDropPago(deps, { slot: SLOT, txid: TXID })
  assert.equal(r.status, 200)
  assert.deepEqual((r.body.drops as Array<Record<string, unknown>>)[0]!.issue, { ok: false, why: 'github_unconfigured' })
  assert.equal(store.claims.get(SLOT)!.paidTxid, TXID)
})

test('serviço: as recusas não marcam nada', async () => {
  const casos: Array<[Parameters<typeof montar>[0], unknown, number, string]> = [
    [{}, { slot: SLOT }, 400, 'invalid'],
    [{}, { slot: '2026-12-01-noon', txid: TXID }, 404, 'not_found'],
    [{ tx: null }, { slot: SLOT, txid: TXID }, 422, 'tx_not_found'],
    [{ tx: 'fora' }, { slot: SLOT, txid: TXID }, 502, 'explorer_unavailable'],
    [{ tx: pagamento(B_SCRIPT) }, { slot: SLOT, txid: TXID }, 422, 'tx_mismatch'],
  ]
  for (const [o, corpo, status, why] of casos) {
    const { deps, store, issues } = montar(o)
    const r = await marcarDropPago(deps, corpo)
    assert.equal(r.status, status, why)
    assert.equal(r.body.why, why)
    assert.equal(store.claims.get(SLOT)!.paidTxid, null, why)
    assert.equal(issues.length, 0, why)
  }
})

test('serviço: drop já pago com OUTRO txid recusa e não mexe', async () => {
  const { deps, store, issues } = montar()
  store.claims.set(SLOT, { ...store.claims.get(SLOT)!, paidTxid: OUTRO_TXID })
  const r = await marcarDropPago(deps, { slot: SLOT, txid: TXID })
  assert.equal(r.status, 409)
  assert.deepEqual(r.body, { ok: false, why: 'already_paid', slot: SLOT, paidTxid: OUTRO_TXID })
  assert.equal(store.claims.get(SLOT)!.paidTxid, OUTRO_TXID)
  assert.equal(issues.length, 0)
})

test('serviço: sem handle, a issue leva a carteira curta, nunca um @', async () => {
  const { deps, store, issues } = montar()
  store.handles.clear()
  await marcarDropPago(deps, { slot: SLOT, txid: TXID })
  assert.doesNotMatch(issues[0]!.corpo, /ganhador_jogo: @/)
  assert.match(issues[0]!.corpo, /ganhador_jogo: bc1p/)
})

test('serviço: handle gravado com @ sai sem o @', async () => {
  const { deps, store, issues } = montar()
  store.handles.set(A, '@dogs')
  await marcarDropPago(deps, { slot: SLOT, txid: TXID })
  assert.match(issues[0]!.corpo, /ganhador_jogo: dogs\n/)
})

// ── os fios ─────────────────────────────────────────────────────────────────

const resposta = (status: number, corpo: unknown): Response => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } })

test('explorador: o primeiro fora, o segundo responde; os dois sem a transação, null; ninguém responde, lança', async () => {
  const bom = { txid: TXID, vout: [{ scriptpubkey: A_SCRIPT, value: 546 }], status: { confirmed: false } }
  const urls: string[] = []
  const t = await txDoExplorador(TXID, async (u) => { urls.push(u); return u.startsWith('https://um') ? resposta(500, {}) : resposta(200, bom) }, ['https://um', 'https://dois'])
  assert.equal(t?.txid, TXID)
  assert.deepEqual(urls, [`https://um/tx/${TXID}`, `https://dois/tx/${TXID}`])
  assert.equal(await txDoExplorador(TXID, async () => new Response('Transaction not found', { status: 404 }), ['https://um', 'https://dois']), null)
  await assert.rejects(txDoExplorador(TXID, async (u) => { if (u.startsWith('https://um')) return new Response('', { status: 404 }); throw new Error('rede') }, ['https://um', 'https://dois']))
})

test('github: sem token não liga; abre com os dois labels e ATRIBUÍDA ao fundador, pelo token', async () => {
  assert.equal(githubDropPago({}).configurado, false)
  assert.equal(githubDropPago({ DROP_PAGO_GITHUB_TOKEN: 'curto' }).configurado, false)
  const pedidos: Array<{ url: string; init?: RequestInit }> = []
  const g = githubDropPago({ DROP_PAGO_GITHUB_TOKEN: 'github_pat_' + 'x'.repeat(30) }, async (url, init) => {
    pedidos.push({ url, init })
    return init?.method === 'POST' ? resposta(201, { html_url: 'https://github.com/LimaDevBTC/dogcity-mundo/issues/9' }) : resposta(200, [
      { pull_request: {}, body: `slot: ${SLOT}`, html_url: 'pr' },
      { body: `x\nslot: ${SLOT}\ny`, html_url: 'https://github.com/LimaDevBTC/dogcity-mundo/issues/3' },
    ])
  })
  assert.equal(g.configurado, true)
  assert.equal(await g.issueDoSlot(SLOT), 'https://github.com/LimaDevBTC/dogcity-mundo/issues/3')
  assert.equal(await g.issueDoSlot('2026-12-14-midnight'), null)
  assert.match(pedidos[0]!.url, /^https:\/\/api\.github\.com\/repos\/LimaDevBTC\/dogcity-mundo\/issues\?labels=drop-pago&state=all/)
  assert.equal(await g.abrir('t', 'c'), 'https://github.com/LimaDevBTC/dogcity-mundo/issues/9')
  const post = pedidos.find((p) => p.init?.method === 'POST')!
  assert.equal(post.url, 'https://api.github.com/repos/LimaDevBTC/dogcity-mundo/issues')
  assert.deepEqual(JSON.parse(String(post.init!.body)), { title: 't', body: 'c', labels: ['grok-bot', 'drop-pago'], assignees: ['LimaDevBTC'] })
  assert.equal((post.init!.headers as Record<string, string>).Authorization, `Bearer github_pat_${'x'.repeat(30)}`)
  const falha = githubDropPago({ DROP_PAGO_GITHUB_TOKEN: 'github_pat_' + 'x'.repeat(30) }, async () => resposta(422, {}))
  await assert.rejects(falha.abrir('t', 'c'))
})
