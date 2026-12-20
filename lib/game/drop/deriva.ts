// ═══════════════════════════════════════════════════════════════════════════
// A DERIVA DA CAIXA (20/12/2026): o cargueiro solta a caixa num ponto (a soltura) e o vento a leva ate' o pouso, que so' o
// servidor sabe. Antes a caixa caia na vertical sobre o pouso, e a API entregava o ponto exato 40 s antes da soltura: um
// agente lendo a rota sabia onde a caixa ia cair uns 4 minutos antes de ela tocar o chao.
//
// O caminho, f = 0 na soltura e f = 1 no pouso:
//   P(f) = L + (S - L)(1 - f) + B(f)
// L e' o pouso (lugar.ts), S a soltura (a 250..500 m de L, rumo do vento sorteado) e B uma ponte aleatoria (passeio com
// passos sorteados a cada 10 s, preso em zero nas duas pontas). Os passos vem do HMAC do segredo, entao o futuro nao se
// adivinha: quem le a posicao da caixa agora e a soltura estima o pouso com erro de B(f)/f, que so' cai perto do chao
// (com SIGMA_M = 40: ~180 m na metade da queda, ~75 m a 30 s do pouso, a caixa ja' baixa e visivel para todos).
// Tudo deterministico por (segredo, slot): todas as instancias do servidor dao a mesma resposta.
// ═══════════════════════════════════════════════════════════════════════════
import { createHmac } from 'node:crypto'
import type { Ponto } from './lugar'

/** a distancia da soltura ao pouso (m) */
export const SOLTURA_MIN_M = 250
export const SOLTURA_MAX_M = 500
/** o intervalo entre dois nos da ponte (ms) */
export const NO_MS = 10_000
/** o desvio de cada passo da ponte, por eixo (m) */
export const SIGMA_M = 40

export interface Plano { x: number; z: number }
export interface Caixa { x: number; z: number; vx: number; vz: number }

const UNIDADE = 2 ** 48

function sorteio(segredo: string, rotulo: string): Buffer {
  return createHmac('sha256', segredo).update(rotulo).digest()
}

/** dois numeros em (0, 1) do HMAC, para Box-Muller */
function uniformes(mac: Buffer): [number, number] {
  return [(mac.readUIntBE(0, 6) + 0.5) / UNIDADE, (mac.readUIntBE(6, 6) + 0.5) / UNIDADE]
}

/** o ponto de soltura do slot: a SOLTURA_MIN..MAX_M do pouso, no rumo do vento do slot */
export function solturaDoSlot(slot: string, segredo: string, pouso: Ponto): Plano {
  const [a, b] = uniformes(sorteio(segredo, `${slot}:vento`))
  const ang = a * Math.PI * 2
  const d = SOLTURA_MIN_M + b * (SOLTURA_MAX_M - SOLTURA_MIN_M)
  return { x: pouso.x + Math.cos(ang) * d, z: pouso.z + Math.sin(ang) * d }
}

/** os nos da ponte (B_0 = B_n = 0) para uma queda de `quedaMs` */
export function nosDaPonte(slot: string, segredo: string, quedaMs: number): Plano[] {
  const n = Math.max(1, Math.round(quedaMs / NO_MS))
  const w: Plano[] = [{ x: 0, z: 0 }]
  for (let k = 1; k <= n; k++) {
    const [u1, u2] = uniformes(sorteio(segredo, `${slot}:rajada:${k}`))
    const r = Math.sqrt(-2 * Math.log(u1)) * SIGMA_M
    const prev = w[k - 1]
    w.push({ x: prev.x + r * Math.cos(2 * Math.PI * u2), z: prev.z + r * Math.sin(2 * Math.PI * u2) })
  }
  const fim = w[n]
  return w.map((p, k) => ({ x: p.x - (k / n) * fim.x, z: p.z - (k / n) * fim.z }))
}

/**
 * A posicao horizontal da caixa e a velocidade (m/s) em `t` (ms), entre `dropAt` e `landAt`. Fora disso: na soltura antes,
 * no pouso depois, parada. A velocidade so' revela o trecho de agora (no maximo 10 s a frente).
 */
export function caixaEm(
  slot: string, segredo: string, pouso: Ponto, dropAt: number, landAt: number, t: number,
): Caixa {
  const s = solturaDoSlot(slot, segredo, pouso)
  if (t <= dropAt) return { x: s.x, z: s.z, vx: 0, vz: 0 }
  if (t >= landAt) return { x: pouso.x, z: pouso.z, vx: 0, vz: 0 }
  const queda = landAt - dropAt
  const nos = nosDaPonte(slot, segredo, queda)
  const n = nos.length - 1
  const f = (t - dropAt) / queda
  const pos = f * n
  const k = Math.min(n - 1, Math.floor(pos))
  const u = pos - k
  const a = nos[k]
  const b = nos[k + 1]
  const bx = a.x + (b.x - a.x) * u
  const bz = a.z + (b.z - a.z) * u
  const segundosNo = queda / n / 1000
  return {
    x: pouso.x + (s.x - pouso.x) * (1 - f) + bx,
    z: pouso.z + (s.z - pouso.z) * (1 - f) + bz,
    vx: -(s.x - pouso.x) / (queda / 1000) + (b.x - a.x) / segundosNo,
    vz: -(s.z - pouso.z) / (queda / 1000) + (b.z - a.z) / segundosNo,
  }
}
