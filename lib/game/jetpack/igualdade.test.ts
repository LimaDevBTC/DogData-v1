// Rodar: npx tsx --test lib/game/jetpack/igualdade.test.ts
//   (com o jogo ao lado, compara AO VIVO também: DOGCITY_MUNDO_DIR=/caminho/do/dogcity-mundo npx tsx --test ...)
//
// As regras puras da cota do jetpack no servidor (rules.ts) são CÓPIA, byte a byte, das do jogo (dogcity-mundo
// src/jetpack/cota_regras.ts: "roda em três lugares, byte a byte igual"). É a mesma regra de lib/game/points (cópia com
// teste de igualdade), só que aqui o arquivo é um só e não importa nada, então a soma de verificação é a do ARQUIVO
// (sha256 dos bytes) e não a de uma bateria de saídas: byte igual, conta igual.
//
// A soma abaixo foi tirada do arquivo do JOGO em 30/11/2026 (árvore de trabalho da cota do jetpack; o arquivo ainda não
// tinha commit no dogcity-mundo). Reprovou: o servidor e o jogo deixaram de concordar; copie o arquivo de novo do jogo
// (`cp <jogo>/src/jetpack/cota_regras.ts lib/game/jetpack/rules.ts`) e só então atualize a soma. Nunca edite rules.ts à
// mão e nunca ajuste a soma sem copiar.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { COTA } from './rules'

const SOMA_JOGO = 'b743779fe0dc9902f2d40f43111681face90e79d661117943b8b5282c6dc94fe'

const AQUI = dirname(fileURLToPath(import.meta.url))
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const copia = () => readFileSync(join(AQUI, 'rules.ts'))

test('rules.ts é o arquivo do jogo, byte a byte (soma gravada)', () => {
  assert.equal(sha(copia()), SOMA_JOGO)
})

test('os números que o contrato da rota promete (3 min por dia, batida de 4 s, arrendamento de 12 s)', () => {
  assert.deepEqual([COTA.diariaMs, COTA.batidaMs, COTA.arrendamentoMs, COTA.minimoParaAbrirMs], [180_000, 4_000, 12_000, 1_000])
})

// ── ao vivo: com o repositório do jogo ao lado, compara com o arquivo dele ───────────────────────────────────────────
const JOGO = process.env.DOGCITY_MUNDO_DIR ? resolve(process.env.DOGCITY_MUNDO_DIR) : resolve(process.cwd(), '..', 'dogcity-mundo')
const ARQUIVO_JOGO = join(JOGO, 'src/jetpack/cota_regras.ts')
const temJogo = existsSync(ARQUIVO_JOGO)

test('ao vivo: o arquivo do jogo de hoje é o mesmo', { skip: temJogo ? false : `sem o jogo em ${JOGO} (DOGCITY_MUNDO_DIR)` }, () => {
  const doJogo = readFileSync(ARQUIVO_JOGO)
  assert.ok(doJogo.equals(copia()), 'rules.ts difere de src/jetpack/cota_regras.ts do jogo: copie de novo')
  // e a soma do jogo de hoje é a gravada acima
  assert.equal(sha(doJogo), SOMA_JOGO)
})
