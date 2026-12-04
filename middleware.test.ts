// Rodar: npx tsx --test middleware.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { middleware } from './middleware'

function pedido(path: string, host = 'dogcity.space') {
  return new NextRequest(`https://${host}${path}`, { headers: { host } })
}

test('dogcity.space deixa /profile/x seguir para o app sem redirecionar para dogdata.xyz', () => {
  const res = middleware(pedido('/profile/x'))

  assert.equal(res.status, 200)
  assert.equal(res.headers.get('location'), null)
  assert.equal(res.headers.get('x-middleware-next'), '1')
  assert.ok(!Array.from(res.headers.values()).some((value) => value.includes('dogdata.xyz')))
})

test('a raiz continua servindo a landing por rewrite para /dogcity', () => {
  const res = middleware(pedido('/'))

  assert.equal(res.status, 200)
  assert.equal(res.headers.get('location'), null)
  assert.equal(new URL(res.headers.get('x-middleware-rewrite')!).pathname, '/dogcity')
})

test('/city e seus caminhos continuam indo para play.dogcity.space', () => {
  const res = middleware(pedido('/city/qualquer?lot=42'))

  assert.equal(res.status, 307)
  assert.equal(res.headers.get('location'), 'https://play.dogcity.space/city/qualquer?lot=42')
})

test('www.dogcity.space continua redirecionando para o apex', () => {
  const res = middleware(pedido('/profile/x?ref=alice', 'www.dogcity.space'))

  assert.equal(res.status, 308)
  assert.equal(res.headers.get('location'), 'https://dogcity.space/profile/x?ref=alice')
})
