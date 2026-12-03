// ═══════════════════════════════════════════════════════════════════════════
// O RELÓGIO DOS DROPS: dois por dia, às 12:00 e às 00:00 EM PONTO no horário do Leste dos EUA (America/New_York, ET, com
// horário de verão). Decisão do fundador de 03/12/2026: sai o céu de Miami (meio-dia e meia-noite solares), entra o
// relógio de parede de Nova York. O slot `AAAA-MM-DD-noon|midnight` leva a DATA DE ET do 12:00 ou do 00:00.
// Linha do tempo de um drop: FRENTE_DROPS_0312.md.
// ═══════════════════════════════════════════════════════════════════════════

const DIA_MS = 86400000
const HORA_MS = 3_600_000

const FORMATO_ET = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

/** o relógio de parede de ET num instante: [ano, mês, dia, hora, minuto, segundo] */
function paredeET(ms: number): [number, number, number, number, number, number] {
  const o: Record<string, number> = {}
  for (const p of FORMATO_ET.formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = Number(p.value)
  return [o.year, o.month, o.day, o.hour, o.minute, o.second]
}

/**
 * O instante UTC (ms) em que o relógio de ET marca `hora`:00:00 do dia y-m-d, ou NaN se a data não existe.
 * ET é UTC-5 (inverno) ou UTC-4 (verão); a troca é às 02:00, então 00:00 e 12:00 nunca caem num horário repetido ou
 * inexistente: de dois candidatos, só um volta a marcar a hora pedida.
 */
function paredeEmUtc(y: number, m: number, d: number, hora: number): number {
  const base = Date.UTC(y, m - 1, d, hora)
  const x = new Date(base)
  if (x.getUTCFullYear() !== y || x.getUTCMonth() !== m - 1 || x.getUTCDate() !== d) return NaN
  for (const off of [4, 5]) {
    const t = base + off * HORA_MS
    const [ay, am, ad, ah, ai, as] = paredeET(t)
    if (ay === y && am === m && ad === d && ah === hora && ai === 0 && as === 0) return t
  }
  return NaN
}

// ── a linha do tempo de um drop ────────────────────────────────────────────

export type DropKind = 'noon' | 'midnight'

export const ANNOUNCE_ANTES_MS = 60_000
export const POUSO_DEPOIS_MS = 210_000
export const ABERTA_MS = 30 * 60_000

export interface Janela {
  slot: string
  kind: DropKind
  announceAt: number
  dropAt: number
  landAt: number
  expiresAt: number
}

const SLOT_RE = /^(\d{4})-(\d{2})-(\d{2})-(noon|midnight)$/

/**
 * O instante (ms) do drop do slot: 12:00 (noon) ou 00:00 (midnight) em ponto, horário de ET, do dia `AAAA-MM-DD` do
 * slot; null se o slot não tem a forma `AAAA-MM-DD-noon|midnight` ou a data não existe (2026-02-30 não passa).
 * 12:00 ET = 17:00 UTC no inverno e 16:00 UTC no verão; 00:00 ET = 05:00 / 04:00 UTC.
 */
export function dropAtDe(slot: string): number | null {
  const m = SLOT_RE.exec(slot)
  if (!m) return null
  const t = paredeEmUtc(Number(m[1]), Number(m[2]), Number(m[3]), m[4] === 'noon' ? 12 : 0)
  return Number.isFinite(t) ? t : null
}

/** o slot que vem antes (a 12 h de distância no relógio de ET), ou null se o slot é inválido */
export function slotAnterior(slot: string): string | null {
  const m = SLOT_RE.exec(slot)
  if (!m || dropAtDe(slot) === null) return null
  if (m[4] === 'noon') return `${m[1]}-${m[2]}-${m[3]}-midnight`
  const ontem = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - DIA_MS).toISOString().slice(0, 10)
  return `${ontem}-noon`
}

/** a janela completa de um slot (null = slot inválido) */
export function janela(slot: string): Janela | null {
  const dropAt = dropAtDe(slot)
  if (dropAt === null) return null
  return {
    slot,
    kind: slot.endsWith('-noon') ? 'noon' : 'midnight',
    announceAt: dropAt - ANNOUNCE_ANTES_MS,
    dropAt,
    landAt: dropAt + POUSO_DEPOIS_MS,
    expiresAt: dropAt + POUSO_DEPOIS_MS + ABERTA_MS,
  }
}

const dataUtc = (t: number) => new Date(t).toISOString().slice(0, 10)

/**
 * Os slots em volta de `ms` (a data de ET de ontem, de hoje e de amanhã, os dois de cada; cada drop cai no mesmo dia UTC da sua data de ET), em ordem de dropAt.
 * Dois slots de um dia estão a 12 h um do outro: as janelas (aviso a expiração, ~35 min) nunca se sobrepõem.
 */
export function slotsEm(ms: number): Janela[] {
  const out: Janela[] = []
  for (const delta of [-1, 0, 1]) {
    const d = dataUtc(ms + delta * DIA_MS)
    for (const kind of ['midnight', 'noon'] as const) {
      const j = janela(`${d}-${kind}`)
      if (j) out.push(j)
    }
  }
  return out.sort((a, b) => a.dropAt - b.dropAt)
}

/** o slot cuja janela [announceAt, expiresAt) contém `ms`, ou null */
export function janelaAtual(ms: number): Janela | null {
  return slotsEm(ms).find((j) => ms >= j.announceAt && ms < j.expiresAt) ?? null
}

/** o próximo slot cujo dropAt ainda não passou e que não é o `atual` */
export function proximaJanela(ms: number, atual: Janela | null): Janela | null {
  return slotsEm(ms).find((j) => j.dropAt > ms && j.slot !== atual?.slot) ?? null
}
