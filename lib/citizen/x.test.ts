// DOG Citizen x X (063, 08/12): o state assinado, o PKCE, a leitura do users/me e as rotas sem as chaves.
import test from 'node:test'
import assert from 'node:assert/strict'
import { apagarCookie, assinarEstado, cookieDoInicio, urlDoJogo, desafioPkce, idadeEmDias, lerCookieInicio, lerEstado, novoVerificador, quemSou, urlDeAutorizacao, xConfig } from './x'
import type { Busca } from './discord'
import { comecarX, voltaDoX, type PortaHttp } from './http'
import type { CitizenDeps } from './service'

const SEG = 'segredo-do-app-do-x-com-mais-de-20'

test('x: sem as 2 chaves (ou com chaves ruins) o X não liga', () => {
  assert.equal(xConfig({}), null)
  assert.equal(xConfig({ X_CLIENT_ID: 'curto', X_CLIENT_SECRET: SEG }), null)
  assert.equal(xConfig({ X_CLIENT_ID: 'aBcD1234efGH5678', X_CLIENT_SECRET: 'curto' }), null)
  assert.deepEqual(xConfig({ X_CLIENT_ID: 'aBcD1234efGH5678', X_CLIENT_SECRET: SEG }), { clientId: 'aBcD1234efGH5678', clientSecret: SEG })
})

test('x: o state assinado vale só com a mesma chave e dentro do prazo', () => {
  const e = { a: '00000000-0000-0000-0000-000000000001', h: 'play.dogcity.space', n: 'a'.repeat(32), e: 2_000 }
  const s = assinarEstado(SEG, e)
  assert.deepEqual(lerEstado(SEG, s, 1_000), e)
  assert.equal(lerEstado(SEG, s, 3_000), null, 'vencido')
  assert.equal(lerEstado('outro-segredo-com-mais-de-20-letras', s, 1_000), null, 'outra chave')
  assert.equal(lerEstado(SEG, s.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), 1_000), null, 'adulterado')
})

test('x: PKCE S256 (vetor da RFC 7636) e a URL de autorização', () => {
  assert.equal(desafioPkce('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  const v = novoVerificador()
  assert.match(v, /^[A-Za-z0-9_-]{43,128}$/)
  const u = new URL(urlDeAutorizacao({ clientId: 'aBcD1234efGH5678', clientSecret: SEG }, 'https://play.dogcity.space/api/dogcity/citizen/x/callback', 'st', v))
  assert.equal(u.origin + u.pathname, 'https://x.com/i/oauth2/authorize')
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(u.searchParams.get('code_challenge'), desafioPkce(v))
  assert.equal(u.searchParams.get('scope'), 'users.read tweet.read')
  assert.deepEqual(lerCookieInicio(`${'b'.repeat(32)}.${v}`), { nonce: 'b'.repeat(32), verificador: v })
  assert.equal(lerCookieInicio('xx.yy'), null)
})

test('x: users/me lido com id, @, data de criação e seguidores; resposta estranha vira null', async () => {
  const resp = (corpo: unknown, status = 200): Busca => async () => new Response(JSON.stringify(corpo), { status })
  assert.deepEqual(await quemSou('t', resp({ data: { id: '12345', username: 'dogdamassa', created_at: '2021-03-04T05:06:07.000Z', public_metrics: { followers_count: 42 } } })), {
    id: '12345',
    handle: 'dogdamassa',
    criadaEm: '2021-03-04T05:06:07.000Z',
    seguidores: 42,
  })
  assert.equal(await quemSou('t', resp({ data: { id: '12345', username: 'tem espaço', created_at: '2021-03-04T05:06:07Z' } })), null)
  assert.equal(await quemSou('t', resp({ data: { id: '12345', username: 'ok' } })), null, 'sem data de criação não serve para o filtro')
  assert.equal(await quemSou('t', resp({}, 401)), null)
  assert.equal(idadeEmDias('2026-09-09T00:00:00.000Z', Date.parse('2026-12-08T12:00:00.000Z')), 90)
})

test('x: sem chaves as rotas respondem 404; sem sessão a página pede login; o começo põe o cookie do PKCE', async () => {
  const porta = { sessao: async () => null, freioIp: async () => false } as unknown as PortaHttp
  const d = { rpc: async () => '00000000-0000-0000-0000-000000000009', agora: () => 1_000 } as unknown as CitizenDeps
  const req = new Request('https://play.dogcity.space/api/dogcity/citizen/x')
  assert.equal((await comecarX(req, d, porta, null)).status, 404)
  assert.equal((await voltaDoX(req, d, porta, null)).status, 404)
  const cfg = { clientId: 'aBcD1234efGH5678', clientSecret: SEG }
  assert.equal((await comecarX(req, d, porta, cfg)).status, 401)
  const comSessao = { ...porta, sessao: async () => 'bc1pqqq' } as unknown as PortaHttp
  const r = await comecarX(req, d, comSessao, cfg)
  assert.equal(r.status, 302)
  assert.match(r.headers.get('Location') ?? '', /^https:\/\/x\.com\/i\/oauth2\/authorize\?/)
  assert.match(r.headers.get('Set-Cookie') ?? '', /^dg_x=[0-9a-f]{32}\.[A-Za-z0-9_-]{43,128}; Path=\/api\/dogcity\/citizen\/x; Domain=dogcity\.space; Max-Age=600; HttpOnly; SameSite=Lax; Secure$/)
  // a volta sem o cookie do mesmo navegador: expirado, e o cookie é apagado
  const v = await voltaDoX(new Request('https://play.dogcity.space/api/dogcity/citizen/x/callback?code=c&state=s'), d, porta, cfg)
  assert.equal(v.status, 302)
  assert.equal(v.headers.get('Location'), 'https://play.dogcity.space/city/?x_volta=expirou')
  assert.match(v.headers.get('Set-Cookie') ?? '', /Max-Age=0/)
  // o X recusado pelo jogador: de volta ao jogo, sem nada mudar
  const est = assinarEstado(SEG, { a: 'conta-1', h: 'dogcity.space', n: 'a'.repeat(32), e: Date.now() + 60_000 })
  const comCookie = (url: string) => new Request(url, { headers: { cookie: `dg_x=${'a'.repeat(32)}.${'b'.repeat(43)}` } })
  const c = await voltaDoX(comCookie(`https://dogcity.space/api/dogcity/citizen/x/callback?error=access_denied&state=${encodeURIComponent(est)}`), d, porta, cfg)
  assert.equal(c.headers.get('Location'), 'https://play.dogcity.space/city/?x_volta=cancelado')
})

test('x: o cookie do início vale em todo dogcity.space (o jogo começa no play, o X volta a dogcity.space)', () => {
  const n = 'a'.repeat(32)
  const v = 'b'.repeat(43)
  assert.equal(urlDoJogo('ok', {}), 'https://play.dogcity.space/city/?x_volta=ok')
  assert.equal(urlDoJogo('nova', { DOGCITY_JOGO_URL: 'http://localhost:5180/city/' }), 'http://localhost:5180/city/?x_volta=nova')
  assert.equal(urlDoJogo('ok', { DOGCITY_JOGO_URL: 'https://evil.example/city/' }), 'https://play.dogcity.space/city/?x_volta=ok')
  for (const h of ['dogcity.space', 'play.dogcity.space', 'www.dogcity.space']) {
    assert.match(cookieDoInicio(n, v, h, 600), /; Domain=dogcity\.space;/)
    assert.match(apagarCookie(h), /; Domain=dogcity\.space;/)
  }
  assert.doesNotMatch(cookieDoInicio(n, v, 'www.dogdata.xyz', 600), /Domain=/)
  assert.doesNotMatch(cookieDoInicio(n, v, 'localhost:3000', 600), /Domain=/)
  assert.doesNotMatch(cookieDoInicio(n, v, 'evildogcity.space', 600), /Domain=/)
})
