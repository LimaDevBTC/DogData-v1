// ═══════════════════════════════════════════════════════════════════════════
// O LUGAR DO DROP: sorteado pelo servidor, determinístico e secreto.
//   índice = HMAC-SHA256(DROP_SECRET, slot) mod (quantos pontos candidatos há)
// Sem o DROP_SECRET ninguém prevê o lugar; sem ele no servidor a rota responde current = null (FALHA FECHADA: nunca há um
// sorteio com segredo vazio ou de fábrica). A lista fixa é pontos.json, gerada por scripts/drops_pontos.mjs.
// ═══════════════════════════════════════════════════════════════════════════
import { createHmac } from 'node:crypto'
import PONTOS from './pontos.json'
import { slotAnterior } from './relogio'

/** `perto`: referência informativa; `agua`: a caixa deve boiar na lâmina d'água. */
export interface Ponto { x: number; z: number; perto?: string; agua?: true }

export interface Zona { x: number; z: number; r: number }

/** raio que a API revela no lugar do ponto exato durante todo o drop */
export const RAIO_ZONA_M = 500

/** a lista fixa de pontos candidatos (só x e z; o jogo põe a altura pelo terreno) */
export const PONTOS_CANDIDATOS: readonly Ponto[] = PONTOS as Ponto[]

/** um segredo curto é segredo adivinhável: abaixo disto a rota trata como ausente */
export const SEGREDO_MIN = 16

/** o DROP_SECRET do ambiente, ou null (ausente ou curto demais) */
export function segredoDoDrop(): string | null {
  const s = process.env.DROP_SECRET
  return typeof s === 'string' && s.length >= SEGREDO_MIN ? s : null
}

/** o índice sorteado para o slot: 48 bits do HMAC módulo n (o viés é de 1 em 10^11) */
export function indiceDoSlot(segredo: string, slot: string, n: number): number {
  const mac = createHmac('sha256', segredo).update(slot).digest()
  return mac.readUIntBE(0, 6) % n
}

/**
 * Círculo aproximado do slot. O HMAC separado impede que o deslocamento revele
 * bits do sorteio do ponto. O comprimento (não a área) é uniforme em [0, 0,8r].
 */
export function zonaDoSlot(slot: string, segredo: string | null, ponto: Ponto | null): Zona | null {
  if (!segredo || segredo.length < SEGREDO_MIN || !ponto) return null
  const mac = createHmac('sha256', segredo).update(`${slot}:zona`).digest()
  const unidade = 2 ** 48
  const angulo = (mac.readUIntBE(0, 6) / unidade) * Math.PI * 2
  const comprimento = (mac.readUIntBE(6, 6) / unidade) * RAIO_ZONA_M * 0.8
  return {
    x: ponto.x + Math.cos(angulo) * comprimento,
    z: ponto.z + Math.sin(angulo) * comprimento,
    r: RAIO_ZONA_M,
  }
}

const mesmoLugar = (a: Ponto, b: Ponto) => a.x === b.x && a.z === b.z

/** quantos slots para trás a regra "não repete o anterior" olha para saber o ponto de verdade do anterior */
const PROFUNDIDADE = 12

function sorteio(slot: string, segredo: string, pontos: readonly Ponto[], fundo: number): Ponto {
  const i = indiceDoSlot(segredo, slot, pontos.length)
  const p = pontos[i]
  const ant = fundo > 0 && pontos.length > 1 ? slotAnterior(slot) : null
  if (ant === null) return p
  return mesmoLugar(p, sorteio(ant, segredo, pontos, fundo - 1)) ? pontos[(i + 1) % pontos.length] : p
}

/**
 * O ponto do slot; null sem segredo válido ou sem candidatos. A caixa nunca cai no mesmo ponto (a mesma casa) em dois
 * slots seguidos: se o sorteio do slot repete o do slot ANTERIOR (a regra do relógio de ET), vale o próximo índice
 * (i + 1 módulo n). O anterior é resolvido pela mesma regra, uns poucos slots para trás (determinístico).
 */
export function pontoDoSlot(slot: string, segredo: string | null, pontos: readonly Ponto[] = PONTOS_CANDIDATOS): Ponto | null {
  if (!segredo || segredo.length < SEGREDO_MIN || pontos.length === 0) return null
  return sorteio(slot, segredo, pontos, PROFUNDIDADE)
}
