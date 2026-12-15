// Rodar: npx tsx --test lib/citizen/discord.test.ts
// O login com Discord do DOG Citizen (063) com um Discord FALSO (fetch injetado) e um banco falso: o state assinado e com
// prazo, o cookie do mesmo navegador, a troca do código, o vínculo, entrar no servidor com o cargo e o cargo dado depois.
import test from 'node:test'
import assert from 'node:assert/strict'
import { assinarEstado, COOKIE, discordConfig, lerEstado, type Busca } from './discord'
import { comecarDiscord, voltaDoDiscord, type PortaHttp } from './http'
import type { CitizenDeps } from './service'

const ENV = {
  DISCORD_CLIENT_ID: '111111111111111111',
  DISCORD_CLIENT_SECRET: 'segredo-de-teste-com-mais-de-16',
  DISCORD_BOT_TOKEN: 'token-do-bot-de-teste-com-mais-de-trinta-letras',
  DISCORD_GUILD_ID: '222222222222222222',
  DISCORD_CITIZEN_ROLE_ID: '333333333333333333',
}
const CFG = discordConfig(ENV)!
const USER = '444444444444444444'
const CONTA = '00000000-0000-4000-8000-000000000001'

function porta(sessao: string | null): PortaHttp {
  return { sessao: async () => sessao, freioIp: async () => false, freioConta: async () => false, lerCorpo: async () => ({ ok: true, valor: {} }), admin: async () => null }
}

function banco(due: boolean, emUso = false) {
  const chamadas: Array<[string, Record<string, unknown>]> = []
  let papel = 'none'
  const d: CitizenDeps = {
    enabled: true,
    dominio: 'play.dogcity.space',
    agora: () => 1_800_000_000_000,
    nonce: () => 'n',
    assinaturaValida: () => false,
    posse: async () => null,
    discord: { darCargo: async () => ({ ok: true }) },
    rpc: async (fn, args) => {
      chamadas.push([fn, args])
      if (fn === 'dogcity_phone_account_of') return CONTA
      if (fn === 'dogcity_citizen_discord_link') return emUso ? { ok: false, why: 'discord_in_use' } : { ok: true, linked: true, due, role_state: papel }
      if (fn === 'dogcity_citizen_discord_role') {
        papel = args.p_ok ? 'granted' : 'failed'
        return { ok: true }
      }
      if (fn === 'dogcity_citizen_discord_of') return { linked: true, due, role_state: papel, discord_id: USER, name: 'ana' }
      return null
    },
  }
  return { d, chamadas, papel: () => papel }
}

/** um Discord falso: token, quem sou, entrar no servidor (201 novo ou 204 já estava) e dar o cargo */
function discordFalso(jaMembro: boolean) {
  const pedidos: Array<{ url: string; method: string; body: string }> = []
  const f: Busca = async (url, init) => {
    const method = init?.method ?? 'GET'
    pedidos.push({ url, method, body: typeof init?.body === 'string' ? init.body : '' })
    if (url.endsWith('/oauth2/token')) return Response.json({ access_token: 'tok', scope: 'identify guilds.join' })
    if (url.endsWith('/users/@me')) return Response.json({ id: USER, username: 'ana', global_name: 'Ana' })
    if (url.endsWith(`/guilds/${CFG.guildId}/members/${USER}`)) return new Response(jaMembro ? null : '{}', { status: jaMembro ? 204 : 201 })
    if (url.includes('/roles/')) return new Response(null, { status: 204 })
    return new Response('{}', { status: 404 })
  }
  return { f, pedidos }
}

const volta = (state: string, cookie: string | null, extra = 'code=abc'): Request =>
  new Request(`https://play.dogcity.space/api/dogcity/citizen/discord/callback?${extra}&state=${encodeURIComponent(state)}`, { headers: cookie ? { cookie: `${COOKIE}=${cookie}` } : {} })

test('discord: sem as 5 chaves nada liga; o state só vale assinado, inteiro e no prazo', () => {
  assert.equal(discordConfig({ ...ENV, DISCORD_BOT_TOKEN: '' }), null)
  assert.equal(discordConfig({ ...ENV, DISCORD_GUILD_ID: 'abc' }), null)
  assert.equal(CFG.invite, null)
  assert.equal(discordConfig({ ...ENV, DISCORD_INVITE_URL: 'https://discord.gg/dogcity' })!.invite, 'https://discord.gg/dogcity')
  assert.equal(discordConfig({ ...ENV, DISCORD_INVITE_URL: 'https://evil.example/x' })!.invite, null)
  const e = { a: CONTA, h: 'play.dogcity.space', n: 'abc', e: 2000 }
  const s = assinarEstado('k1', e)
  assert.deepEqual(lerEstado('k1', s, 1000), e)
  assert.equal(lerEstado('k1', s, 3000), null, 'vencido')
  assert.equal(lerEstado('k2', s, 1000), null, 'outro segredo')
  const [corpo, sig] = s.split('.')
  const outro = Buffer.from(JSON.stringify({ ...e, a: 'outra' })).toString('base64url')
  assert.equal(lerEstado('k1', `${outro}.${sig}`, 1000), null, 'conta trocada')
  assert.equal(lerEstado('k1', corpo, 1000), null)
})

test('discord: começar pede a sessão; com ela vai ao Discord com o state e o cookie do mesmo nonce', async () => {
  const { d } = banco(false)
  const req = new Request('https://play.dogcity.space/api/dogcity/citizen/discord', { headers: { 'x-forwarded-host': 'play.dogcity.space' } })
  assert.equal((await comecarDiscord(req, d, porta(null), CFG)).status, 401)
  assert.equal((await comecarDiscord(req, d, porta('bc1pana'), null)).status, 404, 'sem as chaves')
  const r = await comecarDiscord(req, d, porta('bc1pana'), CFG)
  assert.equal(r.status, 302)
  const destino = new URL(r.headers.get('location')!)
  assert.equal(destino.origin + destino.pathname, 'https://discord.com/oauth2/authorize')
  assert.equal(destino.searchParams.get('scope'), 'identify guilds.join')
  assert.equal(destino.searchParams.get('redirect_uri'), 'https://play.dogcity.space/api/dogcity/citizen/discord/callback')
  const st = lerEstado(CFG.clientSecret, destino.searchParams.get('state'), d.agora())!
  assert.equal(st.a, CONTA)
  const cookie = r.headers.get('set-cookie')!
  assert.ok(cookie.startsWith(`${COOKIE}=${st.n};`) && cookie.includes('HttpOnly') && cookie.includes('Secure'))
  // host fora da lista: a volta vai para o principal
  const r2 = await comecarDiscord(new Request('https://evil.example/api/dogcity/citizen/discord', { headers: { 'x-forwarded-host': 'evil.example' } }), d, porta('bc1pana'), CFG)
  assert.equal(new URL(r2.headers.get('location')!).searchParams.get('redirect_uri'), 'https://dogcity.space/api/dogcity/citizen/discord/callback')
})

test('discord: a volta recusa state de outro navegador ou vencido, e "Discord já usado"', async () => {
  const { d } = banco(false)
  const st = assinarEstado(CFG.clientSecret, { a: CONTA, h: 'play.dogcity.space', n: 'nonce1', e: d.agora() + 60_000 })
  const { f, pedidos } = discordFalso(false)
  assert.equal((await voltaDoDiscord(volta(st, null), d, porta(null), CFG, f)).status, 400, 'sem o cookie')
  assert.equal((await voltaDoDiscord(volta(st, 'outro'), d, porta(null), CFG, f)).status, 400, 'cookie de outro começo')
  const vencido = assinarEstado(CFG.clientSecret, { a: CONTA, h: 'play.dogcity.space', n: 'nonce1', e: d.agora() - 1 })
  assert.equal((await voltaDoDiscord(volta(vencido, 'nonce1'), d, porta(null), CFG, f)).status, 400)
  assert.equal(pedidos.length, 0, 'nada foi ao Discord')
  const cancelou = await voltaDoDiscord(volta(st, 'nonce1', 'error=access_denied'), d, porta(null), CFG, f)
  assert.match(await cancelou.text(), /Discord not linked/)
  const emUso = banco(false, true)
  const r = await voltaDoDiscord(volta(st, 'nonce1'), emUso.d, porta(null), CFG, f)
  assert.equal(r.status, 409)
  assert.match(r.headers.get('set-cookie')!, /Max-Age=0/, 'o cookie de uso único sai em toda resposta')
})

test('discord: quem ainda não é Citizen entra no servidor sem o cargo; quem já é entra com ele (ou recebe pelo bot se já estava lá)', async () => {
  const st = (n: string) => assinarEstado(CFG.clientSecret, { a: CONTA, h: 'play.dogcity.space', n, e: 1_800_000_060_000 })

  const visitante = banco(false)
  const novo = discordFalso(false)
  const r1 = await voltaDoDiscord(volta(st('a'), 'a'), visitante.d, porta(null), CFG, novo.f)
  assert.equal(r1.status, 200)
  assert.match(await r1.text(), /arrives the moment you become/)
  const entrar = novo.pedidos.find((p) => p.method === 'PUT')!
  assert.deepEqual(JSON.parse(entrar.body), { access_token: 'tok' }, 'sem cargo')
  assert.equal(visitante.papel(), 'none')

  const citizen = banco(true)
  const r2 = await voltaDoDiscord(volta(st('b'), 'b'), citizen.d, porta(null), CFG, discordFalso(false).f)
  assert.match(await r2.text(), /Citizen role is on/)
  assert.equal(citizen.papel(), 'granted')

  const jaEstava = banco(true)
  const f3 = discordFalso(true)
  const r3 = await voltaDoDiscord(volta(st('c'), 'c'), jaEstava.d, porta(null), CFG, f3.f)
  assert.match(await r3.text(), /Citizen role is on/)
  assert.equal(jaEstava.papel(), 'granted', 'quem já estava no servidor recebe o cargo pelo bot')
  const link = citizen.chamadas.find(([fn]) => fn === 'dogcity_citizen_discord_link')!
  assert.deepEqual(link[1], { p_account: CONTA, p_discord_id: USER, p_name: 'Ana' })
})
