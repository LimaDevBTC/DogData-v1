#!/usr/bin/env node
import { createHash } from 'node:crypto'

const PRIZES = ['dog_motors_supercar', 'custom_building', 'black_cyber_dog', 'runestone']

export async function sortearStandalone(blockHashHex) {
  if (typeof blockHashHex !== 'string' || !/^[0-9a-fA-F]{64}$/.test(blockHashHex)) {
    throw new Error('invalid block hash: expected 64 hexadecimal characters')
  }
  const { default: foundersData } = await import('../public/data/founders-972336.json', { with: { type: 'json' } })
  const restantes = foundersData.founders.slice().sort((a, b) => a.n - b.n)
  const addresses = new Set(restantes.map((founder) => founder.address.toLowerCase()))
  if (restantes.length < 4 || addresses.size !== restantes.length) {
    throw new Error('invalid or duplicate Founders list')
  }
  const seed = blockHashHex.toLowerCase()
  return PRIZES.map((prize, index) => {
    const round = index + 1
    const h = createHash('sha256').update(`${seed}:${round}`, 'utf8').digest('hex')
    const idx = Number(BigInt(`0x${h}`) % BigInt(restantes.length))
    const [winner] = restantes.splice(idx, 1)
    return { round, prize, n: winner.n, address: winner.address }
  })
}

// Importável para auditoria/testes, mas continua sendo um CLI Node standalone.
if (process.argv[1]?.endsWith('/founders_draw.mjs') || process.argv[1]?.endsWith('\\founders_draw.mjs')) {
  sortearStandalone(process.argv[2]).then((winners) => {
    console.log(JSON.stringify(winners, null, 2))
  }).catch((error) => {
    console.error('Uso: node scripts/founders_draw.mjs <blockhash de 64 hex>')
    if (error instanceof Error) console.error(error.message)
    process.exitCode = 1
  })
}
