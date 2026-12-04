export const EVENTO_EM = '2026-12-08T03:00:00Z'
export const PORTAS_EM = '2026-12-08T02:45:00Z'

/** Ausente ou inválida significa que a altura ainda não foi anunciada. */
export function seedHeightFromEnv(value = process.env.FOUNDERS_DRAW_SEED_HEIGHT): number | null {
  if (value === undefined || value.trim() === '') return null
  const height = Number(value)
  return Number.isSafeInteger(height) && height >= 0 ? height : null
}

export const SEED_HEIGHT = seedHeightFromEnv()
