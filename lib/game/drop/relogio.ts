// ═══════════════════════════════════════════════════════════════════════════
// O RELÓGIO DOS DROPS: o céu de Miami, o mesmo do jogo.
// `solDeMiami` e `horaReal` são CÓPIA FIEL de dogcity-mundo/src/mundo/diretor.ts (o único desvio: THREE.MathUtils.clamp
// virou Math.min/Math.max). Se uma mudar, a outra muda junto: o teste (relogio.test.ts) confere contra valores fixos.
// Em cima delas, a linha do tempo de um drop (FRENTE_DROPS_0312.md): dois por dia, ao meio-dia e à meia-noite do jogo.
// ═══════════════════════════════════════════════════════════════════════════

// ── cópia de dogcity-mundo/src/mundo/diretor.ts ────────────────────────────

/** Miami (graus; longitude leste positiva) */
const LATITUDE_MIAMI = 25.7617
const LONGITUDE_MIAMI = -80.1918
const DIA_MS = 86400000
/** dia juliano do instante 0 do Unix e da época J2000 */
const JD_UNIX = 2440587.5
const J2000 = 2451545
const RAD = Math.PI / 180

/**
 * Nascer e pôr do sol em Miami (ms UTC) no dia k (dias desde J2000, contados pela passagem meridiana local).
 * Equação do nascer do sol da NOAA. Erro de ~1 minuto, invisível no jogo.
 */
export function solDeMiami(k: number): { nascer: number; por: number } {
  const j = k - LONGITUDE_MIAMI / 360
  const m = (357.5291 + 0.98560028 * j) % 360
  const c = 1.9148 * Math.sin(m * RAD) + 0.02 * Math.sin(2 * m * RAD) + 0.0003 * Math.sin(3 * m * RAD)
  const lambda = (m + c + 180 + 102.9372) % 360
  const transito = J2000 + j + 0.0053 * Math.sin(m * RAD) - 0.0069 * Math.sin(2 * lambda * RAD)
  const sinDecl = Math.sin(lambda * RAD) * Math.sin(23.4397 * RAD)
  const cosDecl = Math.sqrt(1 - sinDecl * sinDecl)
  const fi = LATITUDE_MIAMI * RAD
  const cosOmega = (Math.sin(-0.833 * RAD) - Math.sin(fi) * sinDecl) / (Math.cos(fi) * cosDecl)
  const omega = Math.acos(Math.min(1, Math.max(-1, cosOmega))) / RAD
  const ms = (jd: number) => (jd - JD_UNIX) * DIA_MS
  return { nascer: ms(transito - omega / 360), por: ms(transito + omega / 360) }
}

/**
 * Hora do jogo (0..24) pelo céu de Miami: do nascer (6) ao pôr (18) do sol o dia corre em linha reta, e a noite
 * também (18 -> 6, meia-noite no meio dela).
 */
export function horaReal(ms = Date.now()): number {
  const k = Math.round(ms / DIA_MS + JD_UNIX - J2000 + LONGITUDE_MIAMI / 360)
  const hoje = solDeMiami(k)
  if (ms >= hoje.nascer && ms <= hoje.por) return 6 + (12 * (ms - hoje.nascer)) / (hoje.por - hoje.nascer)
  const [poente, nascente] = ms < hoje.nascer ? [solDeMiami(k - 1).por, hoje.nascer] : [hoje.por, solDeMiami(k + 1).nascer]
  return (18 + (12 * (ms - poente)) / (nascente - poente)) % 24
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

/** o início (ms) do dia UTC `AAAA-MM-DD`; NaN se a data não existe (2026-02-30 não passa) */
function inicioDoDia(y: number, m: number, d: number): number {
  const t = Date.UTC(y, m - 1, d)
  const x = new Date(t)
  return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? t : NaN
}

/** o primeiro instante de [lo, hi] em que f passa a ser >= alvo (f crescente no intervalo), ao milissegundo */
function buscaBinaria(f: (ms: number) => number, alvo: number, lo: number, hi: number): number {
  let a = lo
  let b = hi
  while (b - a > 1) {
    const mid = Math.floor((a + b) / 2)
    if (f(mid) >= alvo) b = mid
    else a = mid
  }
  return b
}

/**
 * O instante (ms) em que o jogo passa pelo meio-dia (horaReal = 12) ou pela meia-noite (horaReal = 0) dentro do dia UTC
 * do slot, ou null se o slot não tem a forma `AAAA-MM-DD-noon|midnight`. O meio-dia cai por volta das 17h UTC e a
 * meia-noite por volta das 05h UTC; nas duas janelas de busca horaReal é monotônica (a meia-noite pelo deslocado
 * (hora + 12) % 24, que passa por 12 sem o salto de 24 para 0).
 */
export function dropAtDe(slot: string): number | null {
  const m = SLOT_RE.exec(slot)
  if (!m) return null
  const dia = inicioDoDia(Number(m[1]), Number(m[2]), Number(m[3]))
  if (!Number.isFinite(dia)) return null
  if (m[4] === 'noon') return buscaBinaria((t) => horaReal(t), 12, dia + 12 * 3_600_000, dia + 22 * 3_600_000)
  return buscaBinaria((t) => (horaReal(t) + 12) % 24, 12, dia, dia + 12 * 3_600_000)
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
 * Os slots em volta de `ms` (o dia UTC de ontem, de hoje e de amanhã, os dois de cada), em ordem de dropAt.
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
