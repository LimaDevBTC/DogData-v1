// Rodar: PGLITE=/caminho/node_modules/@electric-sql/pglite/dist/index.js npx tsx --test lib/phone/nome.sql.test.ts
// O nome de exibição do Social City contra o SQL DE VERDADE da migração 061 (PGlite). Sem `PGLITE` os testes que tocam o
// banco são PULADOS: não valem como aprovados.
import test from 'node:test'
import assert from 'node:assert/strict'
import { agirMural, feed } from './extra'
import { postName, type PortaHttp } from './http'
import { proximaTroca, trocarNome } from './nome'
import { lerNome, LIMITES } from './rules'
import { inicio, type PhoneDeps } from './service'
import { abrirBancoLocal } from './sql-local'

const PGLITE = process.env.PGLITE
const pular = PGLITE ? false : 'sem PGLITE: o SQL da 061 NAO foi exercitado'
const ANA = 'bc1p' + 'a'.repeat(58)
const BIA = 'bc1p' + 'b'.repeat(58)
const DIA = 86_400_000

test('nome: texto livre de uma linha, 1 a 30 caracteres, sem @ e sem sinal de verificado', () => {
  assert.deepEqual(lerNome('  DOG•DA•MASSA  |  $DOG CITY 🌃 '), { ok: true, nome: 'DOG•DA•MASSA | $DOG CITY 🌃' })
  assert.deepEqual(lerNome('Vavà\n\tda   Massa'), { ok: true, nome: 'Vavà da Massa' })
  assert.deepEqual(lerNome('a'), { ok: true, nome: 'a' })
  assert.equal(lerNome('🐕'.repeat(LIMITES.nome)).ok, true, '30 caracteres de 2 unidades UTF-16 cada')
  assert.deepEqual(lerNome('x'.repeat(LIMITES.nome + 1)), { ok: false, why: 'name_long' })
  assert.deepEqual(lerNome('x'.repeat(5000)), { ok: false, why: 'name_long' })
  for (const vazio of ['', '   ', ' ​\n ']) assert.deepEqual(lerNome(vazio), { ok: false, why: 'name_empty' })
  // o que se passaria por outro handle ou por um selo
  for (const ruim of ['@dogdamassa', 'DOG CITY @oficial', '＠dogdamassa', '﹫lima', 'Suporte ✅', 'Lima ✔️', 'Admin ☑', 'ok ✓']) assert.deepEqual(lerNome(ruim), { ok: false, why: 'invalid_name' }, ruim)
  for (const torto of [null, 12, {}, 'ruim \uD800 solto']) assert.deepEqual(lerNome(torto), { ok: false, why: 'invalid_name' })
  // comando de direção e invisível somem, não embaralham a linha de quem lê
  assert.deepEqual(lerNome('abc‮def​'), { ok: true, nome: 'abcdef' })
})

test('nome: a data da próxima troca', () => {
  const agora = Date.parse('2026-12-04T12:00:00Z')
  assert.equal(proximaTroca(null, agora), null)
  assert.equal(proximaTroca('lixo', agora), null)
  assert.equal(proximaTroca('2026-12-04T12:00:00Z', agora), '2026-12-18T12:00:00.000Z')
  assert.equal(proximaTroca('2026-11-25T12:00:00+00:00', agora), '2026-12-09T12:00:00.000Z')
  assert.equal(proximaTroca('2026-11-20T11:59:59Z', agora), null, '14 dias e um segundo depois: liberado')
  assert.equal(LIMITES.nomeDias, 14)
})

async function cenario() {
  const db = await abrirBancoLocal(PGLITE!)
  await db.sql(`insert into public.dogcity_profiles (address, handle) values ($1,'ana'),($2,'bia')`, [ANA, BIA])
  const deps: PhoneDeps = { rpc: db.rpc, segredo: 'teste' }
  const id = { ana: (await inicio(deps, ANA)).me.id, bia: (await inicio(deps, BIA)).me.id }
  const passar = (dias: number) => db.sql(`update public.dogcity_phone_account set display_name_at = display_name_at - make_interval(days => $1) where display_name_at is not null`, [dias])
  return { db, deps, id, passar }
}

test('nome: a primeira escolha é livre, a troca espera 14 dias, o mesmo nome não conta', { skip: pular }, async () => {
  const { db, deps, passar } = await cenario()
  // antes de escolher: o cartão já traz o campo, vazio, e nada impede a troca
  const f0 = await feed(deps, ANA, { before: null, author: null })
  assert.deepEqual(f0.ok ? [f0.me?.name, f0.me?.nameNext] : null, [null, null])
  const t0 = Date.now()
  const r1 = await trocarNome(deps, ANA, { name: '  DOG•DA•MASSA | $DOG CITY ' })
  assert.ok(r1.ok && r1.changed && r1.name === 'DOG•DA•MASSA | $DOG CITY')
  const livre = r1.ok && r1.nameNext ? Date.parse(r1.nameNext) : 0
  assert.ok(Math.abs(livre - (t0 + 14 * DIA)) < 60_000, 'a próxima troca fica 14 dias adiante')
  // trocar logo em seguida: recusa, com a MESMA data
  const r2 = await trocarNome(deps, ANA, { name: 'Outro nome' })
  assert.deepEqual([r2.ok, !r2.ok && r2.why, !r2.ok && r2.next], [false, 'name_wait', r1.ok ? r1.nameNext : ''])
  // tirar o nome também é troca
  assert.equal(((await trocarNome(deps, ANA, { action: 'remove' })) as { why: string }).why, 'name_wait')
  // pedir o mesmo nome passa e não empurra a data
  const r3 = await trocarNome(deps, ANA, { name: 'DOG•DA•MASSA | $DOG CITY' })
  assert.deepEqual([r3.ok && r3.changed, r3.ok && r3.nameNext], [false, r1.ok ? r1.nameNext : ''])
  // 13 dias depois ainda não; 14 dias depois, sim, e a espera recomeça
  await passar(13)
  assert.equal(((await trocarNome(deps, ANA, { name: 'Outro nome' })) as { why: string }).why, 'name_wait')
  await passar(1)
  const r4 = await trocarNome(deps, ANA, { name: 'Outro nome' })
  assert.ok(r4.ok && r4.changed && r4.name === 'Outro nome' && r4.nameNext)
  assert.equal(((await trocarNome(deps, ANA, { name: 'Mais um' })) as { why: string }).why, 'name_wait')
  // tirar: a conta volta a usar o handle
  await passar(14)
  const r5 = await trocarNome(deps, ANA, { action: 'remove' })
  assert.ok(r5.ok && r5.changed && r5.name === null)
  const f5 = await feed(deps, ANA, { before: null, author: null })
  assert.equal(f5.ok ? f5.me?.name : 'x', null)
  // nome que a regra recusa nem chega ao banco
  for (const [nome, why] of [['', 'name_empty'], ['x'.repeat(31), 'name_long'], ['@bia', 'invalid_name'], [7, 'invalid_name']] as const) assert.deepEqual(await trocarNome(deps, BIA, { name: nome }), { ok: false, why })
  // conta sem handle não escolhe nome
  assert.deepEqual(await trocarNome(deps, 'bc1p' + 'e'.repeat(58), { name: 'Sem handle' }), { ok: false, why: 'no_handle' })
  await db.fechar()
})

test('nome: aparece no cartão de quem publica, para todo mundo; a data da troca só para a própria conta', { skip: pular }, async () => {
  const { db, deps, id } = await cenario()
  await trocarNome(deps, ANA, { name: 'Ana da Massa' })
  const p = await agirMural(deps, ANA, { action: 'post', text: 'oi cidade' })
  assert.ok(p.ok)
  const vistaDaBia = await feed(deps, BIA, { before: null, author: null })
  assert.ok(vistaDaBia.ok)
  const autor = vistaDaBia.ok ? vistaDaBia.posts[0]!.author : null
  assert.deepEqual([autor?.id, autor?.handle, autor?.name], [id.ana, 'ana', 'Ana da Massa'])
  // a bia não escolheu nome: o cartão dela leva null, e nada da ana vaza a data da troca
  assert.deepEqual(vistaDaBia.ok ? [vistaDaBia.me?.name, vistaDaBia.me?.nameNext] : null, [null, null])
  assert.ok(!JSON.stringify(vistaDaBia.ok ? vistaDaBia.posts : []).includes('name_at') && !JSON.stringify(vistaDaBia.ok ? vistaDaBia.posts : []).includes('nameNext'))
  const vistaDaAna = await feed(deps, ANA, { before: null, author: null })
  assert.ok(vistaDaAna.ok && vistaDaAna.me?.name === 'Ana da Massa' && typeof vistaDaAna.me.nameNext === 'string')
  // a tela inicial do celular (Mensagens) segue pelo handle: não leva a data da troca de ninguém
  assert.ok(!JSON.stringify(await inicio(deps, BIA)).includes('name_at'))
  await db.fechar()
})

test('nome pelo HTTP: sessão, JSON, 409 com a data na espera', { skip: pular }, async () => {
  const { db, deps } = await cenario()
  const porta: PortaHttp = {
    sessao: async (req) => ({ ana: ANA, bia: BIA })[req.headers.get('x-teste') ?? ''] ?? null,
    freioIp: async () => false,
    freioConta: async () => false,
    lerCorpo: async (req) => {
      try {
        return { ok: true, valor: JSON.parse(await req.text()) }
      } catch {
        return { ok: false, status: 400 }
      }
    },
  }
  const pedir = async (quem: string | null, corpo: unknown, tipo = 'application/json'): Promise<[number, Record<string, unknown>]> => {
    const r = await postName(new Request('http://x/api/dogcity/phone/name', { method: 'POST', headers: { ...(quem ? { 'x-teste': quem } : {}), 'content-type': tipo }, body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) }), porta, deps)
    assert.equal(r.headers.get('cache-control'), 'no-store')
    return [r.status, (await r.json()) as Record<string, unknown>]
  }
  assert.equal((await pedir(null, { name: 'x' }))[0], 401)
  assert.equal((await pedir('ana', 'name=x', 'text/plain'))[0], 415)
  assert.equal((await pedir('ana', '{torto'))[0], 400)
  assert.deepEqual((await pedir('ana', { name: '@bia' })).map((v, i) => (i ? (v as Record<string, unknown>).why : v)), [422, 'invalid_name'])
  const [s1, b1] = await pedir('ana', { name: 'Ana', address: BIA, me: 'bia' })
  assert.deepEqual([s1, b1.ok, b1.name, typeof b1.nameNext], [200, true, 'Ana', 'string'])
  const [s2, b2] = await pedir('ana', { name: 'Ana Maria' })
  assert.deepEqual([s2, b2.why, b2.next], [409, 'name_wait', b1.nameNext])
  // o corpo não escolhe a conta: a bia continua sem nome
  const fb = await feed(deps, BIA, { before: null, author: null })
  assert.equal(fb.ok ? fb.me?.name : 'x', null)
  await db.fechar()
})
