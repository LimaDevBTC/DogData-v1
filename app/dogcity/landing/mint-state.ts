// ═══════════════════════════════════════════════════════════════════════════
// O CONTADOR DAS ESCRITURAS COMO MÁQUINA DE ESTADOS (brief landing v3, §4.2).
//
// Módulo PURO: recebe o que se sabe (fundo arrecadado, a altura do Bitcoin, o
// bloco B em que o fundo encheu) e devolve o estado e a copy da tela. Nenhum
// fetch, nenhum relógio, nenhum React: é o que o teste de vetores
// (mint-state.test.ts) exercita com dado simulado.
//
// Seis estados, um componente: A (enchendo), B0 (cheio, confirmando), B
// (fechado até o Founder), C (Founder), D (Whitelist), E (Partners), F (Public).
// O mesmo estado alimenta o herói, o botão vivo da navegação e, depois, a faixa
// global do site.
//
// ⚠️ A FASE É CALCULADA PELA MESMA FUNÇÃO DO MINTER. `phaseAt`, `phaseEnd` e
// `parseCalendar` abaixo são CÓPIA de dogcity-mint/packages/core/src/phase.ts
// (18/10/2026): o site e o minter não podem discordar sobre qual fase está
// aberta. Mudou lá, muda aqui; o teste de vetores pega a divergência de borda.
//
// ⚠️ B AINDA NÃO EXISTE. É o bloco em que o fundo de construção chegou a
// 10.000.000 $DOG. Vem do detector (/api/dogcity/mint-b, lib/dog/mint-b.ts), e SÓ
// com status "set" (6 confirmações, congelado); em "full_unconfirmed" a tela diz
// "THE FUND IS FULL" sem B. Se NEXT_PUBLIC_DOGCITY_MINT_B estiver preenchida, a
// variável vale como sobreposição manual (use-countdown.ts). Quando o calendário
// for inscrito, a fonte passa a ser a inscrição; o calendário em blocos é sempre
// B+288, B+720, B+3.744 e B+4.032 (docs §7).
//
// ⚠️ NUNCA NÚMERO DE EXEMPLO EM PRODUÇÃO. Sem dado do fundo o estado é
// `connecting`: a tela mostra só a frase do estado A, sem número.
// ═══════════════════════════════════════════════════════════════════════════

export const FUND_GOAL = 10_000_000
export const TOTAL_LOTS = 70_714
/** no Public, a contagem de escrituras so' ocupa o numero grande a partir daqui (abaixo, "US$2 AND UP") */
export const PUBLIC_COUNT_MIN = 5_000
/** confirmações de B antes de o calendário valer (estado B0 até lá) */
export const B_CONFIRMATIONS = 6
export const MINT_URL = "https://mint.dogcity.space"
// o DogData mora no dogdata.xyz: desde 22/10 a raiz do dogcity.space e' a landing, entao "/" so' recarregava a landing
export const DOGDATA_URL = "https://www.dogdata.xyz"
export const MINT_HOST = "mint.dogcity.space"
// o jogo mora em play.dogcity.space desde 22/10/2026; dogcity.space e' a landing
export const CITY_URL = "https://play.dogcity.space"

/** deslocamentos do calendário a partir de B (docs §7) */
export const CAL_OFFSETS = { founder: 288, whitelist: 720, partner: 3744, public: 4032 } as const

// ── cópia de dogcity-mint/packages/core/src/phase.ts ─────────────────────────
export const PHASES = ["CLOSED", "FOUNDER", "WHITELIST", "PARTNER", "PUBLIC"] as const
export type Phase = (typeof PHASES)[number]

export interface Calendar {
  founderStart: number
  whitelistStart: number
  partnerStart: number
  publicStart: number
}

const isHeight = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0

export function parseCalendar(c: unknown): Calendar {
  if (typeof c !== "object" || c === null) throw new Error("calendário ausente")
  const o = c as Record<string, unknown>
  const keys = ["founderStart", "whitelistStart", "partnerStart", "publicStart"] as const
  for (const k of keys) if (!isHeight(o[k])) throw new Error(`calendário: ${k} inválido`)
  const v = keys.map((k) => o[k] as number)
  for (let i = 1; i < v.length; i++) if (v[i] <= v[i - 1]) throw new Error("calendário: alturas não crescem")
  return { founderStart: v[0], whitelistStart: v[1], partnerStart: v[2], publicStart: v[3] }
}

export function phaseAt(height: unknown, cal: Calendar): Phase {
  if (!isHeight(height)) return "CLOSED"
  if (height >= cal.publicStart) return "PUBLIC"
  if (height >= cal.partnerStart) return "PARTNER"
  if (height >= cal.whitelistStart) return "WHITELIST"
  if (height >= cal.founderStart) return "FOUNDER"
  return "CLOSED"
}

export function phaseEnd(phase: Phase, cal: Calendar): number {
  switch (phase) {
    case "CLOSED": return cal.founderStart
    case "FOUNDER": return cal.whitelistStart
    case "WHITELIST": return cal.partnerStart
    case "PARTNER": return cal.publicStart
    case "PUBLIC": return Infinity
  }
}
// ── fim da cópia ─────────────────────────────────────────────────────────────

export function calendarFromB(B: number): Calendar {
  return parseCalendar({
    founderStart: B + CAL_OFFSETS.founder,
    whitelistStart: B + CAL_OFFSETS.whitelist,
    partnerStart: B + CAL_OFFSETS.partner,
    publicStart: B + CAL_OFFSETS.public,
  })
}

/** B vindo de variável de ambiente pública; vazio ou inválido = ainda não existe */
export function parseB(raw: string | undefined | null): number | null {
  if (raw == null) return null
  const t = String(raw).trim().replace(/[,_\s]/g, "")
  if (!/^\d+$/.test(t)) return null
  const n = Number(t)
  return isHeight(n) && n > 0 ? n : null
}

/** O que a landing lê de /api/dogcity/mint-b (a forma completa: lib/dog/mint-b.ts, MintBPublic). */
export interface MintBInfo {
  status: "filling" | "full_unconfirmed" | "set"
  /** só em `set`: o B definitivo. Em full_unconfirmed o B da API é provisório e NÃO entra aqui. */
  B: number | null
  raised: number | null
  tip: number | null
}

/**
 * Lê a resposta do detector. Corpo que não é objeto, sem `status` conhecido (503 com
 * { error }, texto) ou `set` sem B inteiro positivo = null: a landing mantém a última
 * leitura. O mesmo `parseB` da variável de ambiente decide o que é uma altura.
 */
export function parseMintB(j: unknown): MintBInfo | null {
  if (typeof j !== "object" || j === null) return null
  const o = j as Record<string, unknown>
  const status = o.status
  if (status !== "filling" && status !== "full_unconfirmed" && status !== "set") return null
  const B = status === "set" ? (typeof o.B === "number" ? parseB(String(o.B)) : null) : null
  if (status === "set" && B == null) return null
  const raised = typeof o.raised === "number" && Number.isFinite(o.raised) && o.raised >= 0 ? o.raised : null
  const tip = typeof o.tip === "number" && Number.isSafeInteger(o.tip) && o.tip > 0 ? o.tip : null
  return { status, B, raised, tip }
}

// ── formatação: en-US, sempre por extenso, nunca "9.89M" ────────────────────
export const fmtInt = (n: number) => Math.round(n).toLocaleString("en-US")

/** blocos x 10 min, sempre com "about" (brief §4.2) */
export function aboutBlocks(blocks: number): string {
  const min = Math.max(0, blocks) * 10
  if (min < 90) return `about ${Math.max(10, Math.round(min / 10) * 10)} minutes`
  const h = min / 60
  if (h < 72) return `about ${Math.round(h)} hours`
  return `about ${Math.round(h / 24)} days`
}

// ── o estado ────────────────────────────────────────────────────────────────
export type StateKind = "connecting" | "A" | "B0" | "B" | "C" | "D" | "E" | "F"

/** a régua das fases: cinco segmentos de LARGURA IGUAL (brief §4.2) */
export const RULER = [
  { phase: "CLOSED" as Phase, label: "CLOSED" },
  { phase: "FOUNDER" as Phase, label: "FOUNDER" },
  { phase: "WHITELIST" as Phase, label: "WHITELIST" },
  { phase: "PARTNER" as Phase, label: "PARTNERS" },
  { phase: "PUBLIC" as Phase, label: "PUBLIC" },
]

export interface CountdownInput {
  raised: number | null
  goal?: number | null
  B: number | null
  tip: number | null
  /** o detector disse que a meta foi atingida (B ainda sem 6 confirmações): estado B0 mesmo sem `raised` */
  fundFull?: boolean
  /** escrituras cunhadas (só o estado F usa; sem ele, F mostra o preço) */
  inscribed?: number | null
  /** pedidos pagos que já seguram um lote (/api/mint/status `claimed`, 22/10/2026): o contador das fases abertas */
  claimed?: number | null
  /** o minter aceita pedidos agora (/api/dogcity/minter). null = não confirmado (sem leitura ou erro): numa fase aberta a
   *  landing NÃO mostra o botão de mint. Ausente (simulações) = não trava. */
  minterAccepting?: boolean | null
}

export interface Cta { label: string; href: string; external?: boolean }

// ── a fase Partners na landing (13/11/2026, fundador) ──
// O herói e a seção #partners (../sections/partners-phase.tsx) ligam PARTNER_TEASE_BLOCKS antes da fase e ficam até o
// Public. A lista é o corte do mint (blocos 975,943-946, o mesmo parceiros.txt do MINT_PARTNERS_URL).
export const PARTNER_TEASE_BLOCKS = 144
export const PARTNER_CUT_BLOCK = 975_943
export type PartnersMode = "tease" | "open" | null
const CHECK_WALLET: Cta = { label: "Check your wallet", href: "#partners" }

export interface CountdownState {
  kind: StateKind
  /** id interno da fase (CLOSED, FOUNDER...) quando há calendário */
  phase: Phase | null
  label: string
  number: string | null
  unit: string | null
  sub: string | null
  h1: string
  primary: Cta
  secondary: Cta
  /** linha fina de Founder: só no estado A */
  founderLine: boolean
  /** o trilho: fundo (0..1) ou a régua das fases (0..1 em cinco segmentos iguais) */
  rail:
    | { mode: "connecting" }
    | { mode: "fund"; fraction: number; readout: string; full: boolean }
    | { mode: "phases"; fraction: number; current: number; readout: string }
  /** rótulo para leitor de tela do número */
  aria: string
  /** leitura compacta para a navegação (desktop e celular) */
  nav: { desktop: string; mobile: string; cta: string; href: string; external?: boolean }
  /** a fase Partners na landing: "tease" nos últimos PARTNER_TEASE_BLOCKS da whitelist, "open" na fase */
  partners: PartnersMode
  /** calendário absoluto quando B existe */
  calendar: Calendar | null
  B: number | null
  tip: number | null
}

const FIND: Cta = { label: "Find your lot", href: "#lookup" }
const ENTER: Cta = { label: "Enter the city", href: CITY_URL, external: true }
const CALENDAR: Cta = { label: "See the calendar", href: "#calendar" }
const MINT_AT: Cta = { label: `Mint at ${MINT_HOST}`, href: MINT_URL, external: true }

const H1_A = "At 10,000,000 $DOG the mint clock starts. Every lot in DogCity becomes a deed on Bitcoin."

const PHASE_NAME: Record<Phase, string> = {
  CLOSED: "CLOSED", FOUNDER: "FOUNDER", WHITELIST: "WHITELIST", PARTNER: "PARTNERS", PUBLIC: "PUBLIC",
}

function rulerFraction(phase: Phase, tip: number, cal: Calendar, B: number): { fraction: number; current: number } {
  const i = PHASES.indexOf(phase)
  if (phase === "PUBLIC") return { fraction: 1, current: i }
  const start = phase === "CLOSED" ? B : [cal.founderStart, cal.whitelistStart, cal.partnerStart][i - 1]
  const end = phaseEnd(phase, cal)
  const within = Math.max(0, Math.min(1, (tip - start) / Math.max(1, end - start)))
  return { fraction: (i + within) / PHASES.length, current: i }
}

const OPEN_PHASES: Phase[] = ["FOUNDER", "WHITELIST", "PARTNER", "PUBLIC"]

/** A fase pela altura, travada pelo estado real do minter: fase aberta sem `accepting: true` não anuncia mint. */
export function countdownState(input: CountdownInput): CountdownState {
  const st = countdownByHeight(input)
  if (input.minterAccepting === undefined || input.minterAccepting === true) return st
  if (st.phase == null || !OPEN_PHASES.includes(st.phase)) return st
  const name = st.phase === "PARTNER" ? "PARTNERS" : st.phase
  // 22/10/2026: SEM leitura ainda (null) não é "o minter recusou". Antes da primeira leitura a landing dizia "not taking
  // orders" com o mint aberto (a leitura do cliente só sai depois da hidratação, ~16 s com o palco). Sem leitura: a fase
  // pela altura, sem o botão de mint, e uma linha neutra. A recusa de verdade (false) segue como era.
  if (input.minterAccepting === null) {
    return {
      ...st,
      label: `${name} PHASE`,
      sub: "Checking the minter…",
      primary: FIND, secondary: CALENDAR,
      aria: `${name} phase by block height, checking the minter`,
      nav: { desktop: `${name} PHASE`, mobile: name, cta: "FIND MY LOT", href: "#lookup" },
    }
  }
  return {
    ...st,
    label: `${name} PHASE · OPENING SHORTLY`,
    sub: "The minter is not taking orders right now. This page checks again on its own.",
    primary: FIND, secondary: CALENDAR,
    aria: `${name} phase by block height, but the minter is not taking orders right now`,
    nav: { desktop: `${name} PHASE · OPENING SHORTLY`, mobile: "OPENING SHORTLY", cta: "FIND MY LOT", href: "#lookup" },
  }
}

function countdownByHeight(input: CountdownInput): CountdownState {
  const goal = input.goal && input.goal > 0 ? input.goal : FUND_GOAL
  const { raised, B, tip } = input
  const base = { calendar: null as Calendar | null, B, tip, partners: null as PartnersMode }

  // ── B conhecido: o calendário manda (o fundo encheu, por definição) ──
  if (B != null) {
    const cal = calendarFromB(B)
    const conf = tip != null ? tip - B + 1 : null
    // B conhecido e a ponta ainda não chegou: nada de voltar ao total do fundo (era o "pisca" da primeira pintura);
    // só o rótulo, e o número entra quando a altura chegar
    // 23/10 (revisão da landing): sem a altura, a tela já fala do MINT, que é o fato permanente desde B; antes caía no
    // "FUND FULL" com a régua do fundo, e o herói passava por três mensagens no primeiro segundo
    if (tip == null) return {
      ...stateB0(goal, raised, { ...base, calendar: cal }, B),
      label: `THE MINT · FROM BLOCK ${fmtInt(B)}`, number: null, unit: "READING THE CHAIN", sub: null,
      h1: "Every lot becomes a deed on Bitcoin. The mint runs by block height, on a calendar inscribed on chain.",
      rail: { mode: "connecting" },
      aria: `The mint runs from block ${fmtInt(B)}, reading the chain`,
      nav: { desktop: "FIND YOUR LOT", mobile: "", cta: "FIND MY LOT", href: "#lookup" },
    }
    if (conf == null || conf < B_CONFIRMATIONS) return stateB0(goal, raised, { ...base, calendar: cal }, B)
    const phase = phaseAt(tip, cal)
    const ruler = rulerFraction(phase, tip, cal, B)
    const rail = { mode: "phases" as const, ...ruler, readout: `BLOCK ${fmtInt(tip)}` }
    const common = { ...base, calendar: cal, phase, rail, founderLine: false }
    if (phase === "CLOSED") {
      const left = cal.founderStart - tip
      return {
        ...common, kind: "B",
        label: `FUND FULL AT BLOCK ${fmtInt(B)}`,
        number: fmtInt(left), unit: "BLOCKS TO THE FOUNDER MINT",
        sub: `${aboutBlocks(left)} · opens at block ${fmtInt(cal.founderStart)}`,
        h1: "Founders mint first, free. Then every wallet with a lot mints its own.",
        primary: FIND, secondary: CALENDAR,
        aria: `${fmtInt(left)} blocks to the Founder mint, which opens at block ${fmtInt(cal.founderStart)}`,
        nav: { desktop: `MINT OPENS IN ${fmtInt(left)} BLOCKS`, mobile: `${fmtInt(left)} BLOCKS`, cta: "FIND MY LOT", href: "#lookup" },
      }
    }
    const end = phaseEnd(phase, cal)
    // o contador vivo do mint (22/10/2026): "27 deeds claimed · 3 on Bitcoin · " na frente da linha de baixo
    const cl = input.claimed, ib = input.inscribed
    const conta = typeof cl === "number" && Number.isFinite(cl) && cl > 0
      ? `${fmtInt(cl)} ${cl === 1 ? "deed" : "deeds"} claimed${typeof ib === "number" && Number.isFinite(ib) && ib >= 0 ? ` · ${fmtInt(ib)} on Bitcoin` : ""} · `
      : ""
    const open = (name: string) => ({
      desktop: `${name} PHASE OPEN · MINT`, mobile: `${name} OPEN`, cta: "MINT", href: MINT_URL, external: true,
    })
    if (phase === "FOUNDER") {
      const left = end - tip
      return {
        ...common, kind: "C", label: "FOUNDER PHASE · OPEN",
        number: fmtInt(left), unit: "BLOCKS LEFT FOR FOUNDERS",
        sub: `${conta}${aboutBlocks(left)} · ends at block ${fmtInt(end)}`,
        h1: `Founders are minting their own lots free. The Whitelist opens at block ${fmtInt(cal.whitelistStart)}, from US$1 a lot.`,
        primary: MINT_AT, secondary: FIND,
        aria: `Founder phase open, ${fmtInt(left)} blocks left for Founders`,
        nav: open("FOUNDER"),
      }
    }
    if (phase === "WHITELIST") {
      const left = end - tip
      return {
        ...common, kind: "D", label: "WHITELIST · OPEN",
        number: fmtInt(left), unit: "BLOCKS LEFT TO CLAIM YOUR LOT",
        sub: `${conta}${aboutBlocks(left)} · ends at block ${fmtInt(end)}`,
        h1: `Every wallet with a lot at block 966,670 mints its own lot at half its public price, from US$1. Unclaimed lots go on sale at block ${fmtInt(cal.partnerStart)}.`,
        primary: { label: "Mint your lot", href: MINT_URL, external: true }, secondary: FIND,
        aria: `Whitelist open, ${fmtInt(left)} blocks left to claim your lot`,
        nav: open("WHITELIST"),
        // a véspera do Partners: o $DOG holder segue com o botão dele, e quem chega pelas coleções acha o seu
        ...(left <= PARTNER_TEASE_BLOCKS ? { partners: "tease" as const, secondary: CHECK_WALLET } : {}),
      }
    }
    if (phase === "PARTNER") {
      const left = end - tip
      return {
        ...common, kind: "E", label: "PARTNERS · OPEN",
        number: fmtInt(left), unit: "BLOCKS TO THE PUBLIC MINT",
        sub: `${conta}${aboutBlocks(left)} · the public mint opens at block ${fmtInt(end)}`,
        h1: `Hold one of 36 Ordinals collections? Mint a lot in DogCity: one per wallet, held at block ${fmtInt(PARTNER_CUT_BLOCK)}, from US$1.50.`,
        primary: MINT_AT, secondary: CHECK_WALLET, partners: "open",
        aria: `Partners phase open, ${fmtInt(left)} blocks to the public mint`,
        nav: open("PARTNERS"),
      }
    }
    // PUBLIC
    const ins = input.inscribed
    // 18/11 (abertura do Public): a contagem so' vira o numero grande quando impressiona; antes disso o herói vende o preço
    const hasCount = typeof ins === "number" && Number.isFinite(ins) && ins >= PUBLIC_COUNT_MIN
    // a contagem fica sozinha no número; "/ 70,714" desce para a unidade (o número
    // grande não pode carregar 15 caracteres)
    return {
      ...common, kind: "F", label: "PUBLIC MINT · OPEN",
      number: hasCount ? fmtInt(ins as number) : "US$2",
      unit: hasCount ? `/ ${fmtInt(TOTAL_LOTS)} DEEDS INSCRIBED` : "AND UP · BY LOCATION AND SIZE",
      sub: conta ? conta.replace(/ · $/, "") : null,
      h1: "Anyone mints any unclaimed lot from US$2, priced by its location and size. Up to 10 lots in one payment, every 144 blocks.",
      primary: MINT_AT, secondary: FIND,
      aria: hasCount
        ? `Public mint open, ${fmtInt(ins as number)} of ${fmtInt(TOTAL_LOTS)} deeds inscribed`
        : "Public mint open, from US$2 a lot",
      nav: open("PUBLIC"),
    }
  }

  // ── B desconhecido ──
  // o detector já disse que o fundo encheu (B só aguarda as 6 confirmações): é B0 mesmo sem o número
  if (input.fundFull) return stateB0(goal, raised != null && Number.isFinite(raised) ? raised : null, base, null)
  if (raised == null || !Number.isFinite(raised)) {
    return {
      // sem dado ainda: nada de "LIVE" (não há nada vivo para mostrar)
      ...base, kind: "connecting", phase: null,
      label: "THE DEED COUNTDOWN", number: null, unit: null, sub: null,
      h1: H1_A, primary: FIND, secondary: ENTER, founderLine: true,
      rail: { mode: "connecting" },
      aria: "Connecting to the construction fund",
      nav: { desktop: "FIND YOUR LOT", mobile: "", cta: "FIND MY LOT", href: "#lookup" },
    }
  }
  if (raised >= goal) return stateB0(goal, raised, base, null)

  // A: quanto falta. Arredonda o que falta PARA CIMA e a porcentagem PARA BAIXO:
  // a tela nunca diz que falta menos, nem que encheu, antes de ser verdade.
  const toGo = Math.ceil(goal - raised)
  const pct = Math.floor((raised / goal) * 10000) / 100
  const pctTxt = pct.toFixed(2)
  return {
    ...base, kind: "A", phase: null,
    label: "THE DEED COUNTDOWN · LIVE",
    number: fmtInt(toGo), unit: "$DOG TO GO", sub: null,
    h1: H1_A, primary: FIND, secondary: ENTER, founderLine: true,
    rail: {
      mode: "fund", fraction: Math.max(0, Math.min(1, raised / goal)), full: false,
      readout: `${fmtInt(Math.floor(raised))} / ${fmtInt(goal)} $DOG · ${pctTxt}%`,
    },
    aria: `${fmtInt(toGo)} $DOG to go, ${pctTxt}% of ${fmtInt(goal)}`,
    nav: { desktop: `${fmtInt(toGo)} $DOG TO GO · FIND YOUR LOT`, mobile: `${fmtInt(toGo)} TO GO`, cta: "FIND MY LOT", href: "#lookup" },
  }
}

function stateB0(goal: number, raised: number | null, base: { calendar: Calendar | null; B: number | null; tip: number | null }, B: number | null): CountdownState {
  // o número é o valor REAL arrecadado (que passa da meta), nunca a meta escrita como se
  // fosse o arrecadado; sem o dado do fundo, só a unidade diz que a meta foi atingida
  const real = raised != null && Number.isFinite(raised) ? Math.floor(raised) : null
  return {
    ...base, partners: null, kind: "B0", phase: null,
    label: "THE FUND IS FULL",
    number: real != null ? fmtInt(real) : null,
    unit: real != null ? "$DOG RAISED · GOAL REACHED" : "GOAL REACHED",
    sub: B != null ? `filled at block ${fmtInt(B)}` : null,
    h1: "The construction fund is full. The mint calendar is set from the block that filled it.",
    primary: FIND, secondary: CALENDAR, founderLine: false,
    rail: {
      mode: "fund", fraction: 1, full: true,
      readout: `${fmtInt(Math.max(goal, Math.floor(raised ?? goal)))} / ${fmtInt(goal)} $DOG · 100.00%`,
    },
    aria: real != null ? `The construction fund is full: ${fmtInt(real)} $DOG raised, goal ${fmtInt(goal)}` : "The construction fund is full",
    nav: { desktop: "THE FUND IS FULL · FIND YOUR LOT", mobile: "FUND FULL", cta: "FIND MY LOT", href: "#lookup" },
  }
}

/** as cinco fases do calendário, com o bloco absoluto quando B existe (brief §4.6) */
export function calendarRows(B: number | null) {
  const cal = B != null ? calendarFromB(B) : null
  return [
    { phase: "CLOSED" as Phase, name: "CLOSED", span: "B to B+288 · about 48 hours", price: null,
      text: "Nobody mints. The Founder list is cut at block B and its root is inscribed on chain.",
      startsAt: B },
    { phase: "FOUNDER" as Phase, name: "FOUNDER", span: "B+288 to B+720 · about 3 days", price: "FREE",
      text: "Founders mint their own lot, paying only the network fee and postage.",
      startsAt: cal?.founderStart ?? null },
    { phase: "WHITELIST" as Phase, name: "WHITELIST", span: "B+720 to B+3,744 · about 21 days", price: "FROM US$1",
      text: "Every wallet with a lot mints its own lot at half its public price.",
      startsAt: cal?.whitelistStart ?? null },
    { phase: "PARTNER" as Phase, name: "PARTNERS", span: "B+3,744 to B+4,032 · about 48 hours", price: "FROM US$1.50",
      text: "Holders of partner collections mint unclaimed lots at a quarter off the public price.",
      startsAt: cal?.partnerStart ?? null },
    { phase: "PUBLIC" as Phase, name: "PUBLIC", span: "From B+4,032", price: "FROM US$2",
      text: "Anyone mints any unclaimed lot, priced by location and size, up to 10 per wallet every 144 blocks.",
      startsAt: cal?.publicStart ?? null },
  ]
}
