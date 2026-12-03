// ═══════════════════════════════════════════════════════════════════════════
// O LUGAR DO DROP: sorteado pelo servidor, determinístico e secreto.
//   índice = HMAC-SHA256(DROP_SECRET, slot) mod (quantos pontos candidatos há)
// Sem o DROP_SECRET ninguém prevê o lugar; sem ele no servidor a rota responde current = null (FALHA FECHADA: nunca há um
// sorteio com segredo vazio ou de fábrica). A lista fixa é pontos.json, gerada por scripts/drops_pontos.mjs.
// ═══════════════════════════════════════════════════════════════════════════
import { createHmac } from 'node:crypto'
import PONTOS from './pontos.json'

export interface Ponto { x: number; z: number }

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

/** o ponto do slot; null sem segredo válido ou sem candidatos */
export function pontoDoSlot(slot: string, segredo: string | null, pontos: readonly Ponto[] = PONTOS_CANDIDATOS): Ponto | null {
  if (!segredo || segredo.length < SEGREDO_MIN || pontos.length === 0) return null
  return pontos[indiceDoSlot(segredo, slot, pontos.length)]
}
