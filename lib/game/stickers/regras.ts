// Os stickers numerados do DOG (migração 069): a edição e a leitura do que o banco devolve. Sem rede nem banco.
// O dia é o dia de jogo do check-in (vira às 08:00 UTC): quem joga à noite nas Américas recebe a data do próprio dia.
/** runs: a tiragem de cada modelo. O 0 é o comum (o presente); o 1 e o 2 são os raros (as missões) */
export const EDITION = { id: 'christmas-2026', start: '2026-11-25', end: '2027-01-06', runs: [50, 25, 25] } as const

export const editionOpen = (day: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= EDITION.start && day <= EDITION.end

export interface Sticker { design: number; number: number; day: string }
export type ClaimKind = 'gift' | 'mission'
export type ClaimStatus = 'new' | 'already' | 'sold_out' | 'gift_first'

export function readKind(body: unknown): ClaimKind | null {
  const k = (body as { kind?: unknown } | null)?.kind
  return k === 'gift' || k === 'mission' ? k : null
}

export function readSticker(row: unknown): Sticker | null {
  const r = row as { design?: unknown; number?: unknown; day?: unknown } | null
  if (!r || typeof r !== 'object') return null
  const { design, number, day } = r
  if (typeof design !== 'number' || !Number.isInteger(design) || design < 0 || design >= EDITION.runs.length) return null
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > EDITION.runs[design]) return null
  return typeof day === 'string' && editionOpen(day) ? { design, number, day } : null
}

/** a linha da função do banco -> o que a rota responde; null = o banco devolveu algo que não se entende (503) */
export function readClaim(rows: unknown): { status: ClaimStatus; sticker: Sticker | null } | null {
  const r = (Array.isArray(rows) ? rows[0] : null) as { status?: unknown } | null
  if (!r) return null
  if (r.status === 'sold_out' || r.status === 'gift_first') return { status: r.status, sticker: null }
  if (r.status !== 'new' && r.status !== 'already') return null
  const sticker = readSticker(r)
  return sticker && { status: r.status, sticker }
}
