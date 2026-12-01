// A COTA DO JETPACK: as regras puras (30/11/2026). 3 min de voo por jogador por dia, com o relogio de quem guarda a cota
// (o servidor). Este arquivo nao importa nada e nao le relogio nenhum: todo `agora` chega por argumento, em ms desde 1970
// (UTC). Ele roda em tres lugares, byte a byte igual:
//   - no servidor (DogData, lib/game/jetpack/rules.ts, copia conferida por teste), que e' quem manda;
//   - no ensaio do jogo (?api=ensaio, src/jetpack/cota_ensaio.ts), para provar o fluxo sem rede;
//   - nos testes (testes/jetpack/cota_regras.test.ts).
//
// O DESENHO
//   Uma linha por jogador: o dia (UTC) e o quanto ele ja' voou nesse dia, mais o voo aberto, se houver. A linha so' muda
//   por estas funcoes, e quem grava confere a versao (compara-e-troca): duas abas nunca gastam a mesma cota.
//   O tempo cobrado e' sempre o do relogio do servidor entre dois carimbos dele (o inicio, cada batida, o fim). O cliente
//   nunca diz quanto voou. Pedido repetido nao cobra duas vezes (o intervalo ja' cobrado nao volta) nem devolve tempo.
//   O voo tem um ARRENDAMENTO: sem batida por `arrendamentoMs`, o voo morre e e' cobrado ate' a ultima batida mais o
//   arrendamento (o tempo que um cliente honesto ainda podia estar no ar). Recarregar, cair a rede ou fechar a aba nunca
//   da' voo de graca.
//   A CONCESSAO do voo e' o que restava no dia em que ele abriu. Atravessar a meia-noite UTC nao renova o voo aberto: o
//   trecho de depois da meia-noite e' cobrado do dia novo, e o voo acaba quando a concessao acaba.
//   Sem cota conferida nao ha' voo: quem chama trata todo erro como "nao autorizado".
//   O REGIME LIVRE (a fase de teste): quem guarda a cota (o servidor, por uma variavel de ambiente dele; nunca o
//   cliente) pode abrir os voos sem cobrar. O voo livre nasce marcado, nao gasta o dia e nao acaba por tempo; todo o
//   resto vale igual (um voo por conta, arrendamento, amostras conferidas). Desligado o regime, o voo livre que
//   ainda estiver aberto e' mandado pousar na batida seguinte.

export const COTA = {
  /** a cota de cada dia (ms). Nao acumula: o que sobrou some na virada */
  diariaMs: 180_000,
  /** de quanto em quanto o cliente bate (ms) */
  batidaMs: 4_000,
  /** sem batida por este tempo, o voo morre (ms) */
  arrendamentoMs: 12_000,
  /** abaixo disto nao abre voo (ms): nao vale decolar */
  minimoParaAbrirMs: 1_000,
  /** o maximo que um cliente honesto anda entre duas amostras (m/s), com folga sobre o teto do jogo (regras_voo.ts) */
  velHorizontalMaxMs: 34,
  velVerticalMaxMs: 26,
  /** a altura sobre o chao que o cliente pode dizer (m): o teto do jogo e' fixo (60 m sobre o terreno); isto e' a cerca */
  aglMaxM: 190,
  /** o mundo (os mesmos numeros de social/regras_rede.ts) */
  limiteXZ: 20_000,
  yMin: -1_000,
  yMax: 5_000,
  /** duas amostras a menos disto (ms) nao medem velocidade (o relogio de rede treme) */
  amostraMinMs: 400,
  /** folga somada a' distancia entre amostras (m): a amostra do cliente e a batida nao saem no mesmo instante */
  folgaDistanciaM: 14,
} as const;

export interface Ponto {
  x: number;
  y: number;
  z: number;
}

export interface VooAberto {
  id: string;
  /** o carimbo da aba que abriu (a mesma aba repetindo o pedido recebe o mesmo voo) */
  nonce: string;
  inicio: number;
  /** ate' que instante do servidor este voo ja' foi cobrado */
  cobradoAte: number;
  /** a ultima batida (ou o inicio) */
  batida: number;
  /** o que restava no dia quando o voo abriu: o teto deste voo */
  concedidoMs: number;
  cobradoMs: number;
  pos: Ponto;
  posEm: number;
  /** aberto no regime livre (a fase de teste): nao e' cobrado. Ausente = voo comum */
  livre?: true;
}

export interface EstadoCota {
  /** o dia UTC de `usoMs`, 'AAAA-MM-DD' */
  dia: string;
  usoMs: number;
  voo: VooAberto | null;
  /** o ultimo ponto de decolagem aceito: a volta segura se o pouso falhar */
  seguro: Ponto | null;
}

export type MotivoFim = 'pousou' | 'esgotou' | 'expirou' | 'rejeitado';
export type MotivoRejeicao = 'velocidade' | 'altitude' | 'limites';

export function estadoInicial(agora: number): EstadoCota {
  return { dia: diaUtc(agora), usoMs: 0, voo: null, seguro: null };
}

const DIA_MS = 86_400_000;

function num(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** o dia UTC de um instante, 'AAAA-MM-DD' */
export function diaUtc(agora: number): string {
  return new Date(Math.floor(agora / DIA_MS) * DIA_MS).toISOString().slice(0, 10);
}

/** a proxima meia-noite UTC depois de `agora` (ms) */
export function proximoReset(agora: number): number {
  return (Math.floor(agora / DIA_MS) + 1) * DIA_MS;
}

/** o ponto e' um lugar do mundo? (numero finito, dentro dos limites) */
export function pontoValido(p: unknown): p is Ponto {
  if (!p || typeof p !== 'object') return false;
  const o = p as Record<string, unknown>;
  return num(o.x) && num(o.y) && num(o.z) && Math.abs(o.x) <= COTA.limiteXZ && Math.abs(o.z) <= COTA.limiteXZ && o.y >= COTA.yMin && o.y <= COTA.yMax;
}

function copiaPonto(p: Ponto): Ponto {
  return { x: p.x, y: p.y, z: p.z };
}

/** o estado como ele vale em `agora`: dia novo zera o uso (o voo aberto segue com a concessao dele) */
function noDia(e: EstadoCota, agora: number): EstadoCota {
  const hoje = diaUtc(agora);
  return e.dia === hoje ? e : { ...e, dia: hoje, usoMs: 0 };
}

/** quanto resta hoje (ms), sem contar o que um voo aberto ainda vai gastar */
export function restanteHoje(e: EstadoCota, agora: number): number {
  if (e.dia !== diaUtc(agora)) return COTA.diariaMs;
  return Math.max(0, COTA.diariaMs - e.usoMs);
}

/**
 * Cobra do voo aberto o intervalo [voo.cobradoAte, ate), preso na concessao. O trecho de cada dia entra no uso do dia
 * dele; so' o do dia de `ate` fica no estado (o de ontem ja' nao vale nada). Devolve o estado novo.
 */
function cobrarAte(e: EstadoCota, ate: number): EstadoCota {
  const voo = e.voo;
  if (!voo || !(ate > voo.cobradoAte)) return e;
  // o voo livre anda o carimbo e nao cobra nada
  if (voo.livre) return { ...e, voo: { ...voo, cobradoAte: ate } };
  const sobraVoo = Math.max(0, voo.concedidoMs - voo.cobradoMs);
  const fim = Math.min(ate, voo.cobradoAte + sobraVoo);
  let dia = e.dia;
  let uso = e.usoMs;
  let t = voo.cobradoAte;
  let cobrado = 0;
  while (t < fim) {
    const d = diaUtc(t);
    if (d !== dia) {
      dia = d;
      uso = 0;
    }
    const fatia = Math.min(fim, proximoReset(t)) - t;
    uso = Math.min(COTA.diariaMs, uso + fatia);
    cobrado += fatia;
    t += fatia;
  }
  return { ...e, dia, usoMs: uso, voo: { ...voo, cobradoAte: ate, cobradoMs: voo.cobradoMs + cobrado } };
}

function fechar(e: EstadoCota): EstadoCota {
  return { ...e, voo: null };
}

/** o voo aberto ainda tem arrendamento em `agora`? */
export function vooVivo(e: EstadoCota, agora: number): boolean {
  return !!e.voo && agora - e.voo.batida <= COTA.arrendamentoMs;
}

/**
 * Acerta o estado para `agora`: o voo que perdeu o arrendamento e' cobrado ate' a ultima batida mais o arrendamento e
 * fecha; o dia novo zera o uso. Toda leitura e toda operacao passam por aqui primeiro.
 */
export function reconciliar(e: EstadoCota, agora: number): { estado: EstadoCota; expirou: boolean } {
  let s = e;
  let expirou = false;
  if (s.voo && !vooVivo(s, agora)) {
    s = fechar(cobrarAte(s, s.voo.batida + COTA.arrendamentoMs));
    expirou = true;
  }
  return { estado: noDia(s, agora), expirou };
}

/** o que o jogador ve (e o que o cliente guarda): nunca leva o id do voo de outra aba */
export interface Leitura {
  serverTime: number;
  dayQuotaMs: number;
  /** o que resta hoje (ms). Com voo aberto, ja' descontado o que ele gastou ate' a ultima cobranca */
  remainingMs: number;
  resetAt: number;
  /** ha' um voo aberto com arrendamento (desta ou de outra aba) */
  flying: boolean;
  /** quando o arrendamento do voo aberto acaba (ms), ou 0 */
  leaseEndsAt: number;
  safe: Ponto | null;
  /** o regime livre esta' ligado (a fase de teste): o voo nao gasta a cota */
  unlimited: boolean;
}

export function leitura(e: EstadoCota, agora: number, livre = false): Leitura {
  const s = reconciliar(e, agora).estado;
  return {
    serverTime: agora,
    dayQuotaMs: COTA.diariaMs,
    remainingMs: restanteHoje(s, agora),
    resetAt: proximoReset(agora),
    flying: !!s.voo,
    leaseEndsAt: s.voo ? s.voo.batida + COTA.arrendamentoMs : 0,
    safe: s.seguro ? copiaPonto(s.seguro) : null,
    unlimited: livre,
  };
}

export type ErroCota = 'invalid' | 'busy' | 'exhausted' | 'gone' | 'rejected';

export interface Resultado<T> {
  /** o estado a gravar (sempre: ate' o erro pode ter cobrado ou fechado um voo morto) */
  estado: EstadoCota;
  ok: T | null;
  erro: ErroCota | null;
  /** 'busy': em quanto tempo o arrendamento do outro voo acaba (ms). 'rejected': o motivo */
  tenteEmMs?: number;
  motivo?: MotivoRejeicao;
}

export interface VooConcedido {
  flightId: string;
  /** quanto este voo pode durar a partir de agora (ms) */
  leftMs: number;
  grantedMs: number;
  leaseMs: number;
  beatMs: number;
  serverTime: number;
  remainingMs: number;
  resetAt: number;
  /** voo do regime livre: `leftMs` nao desce */
  unlimited: boolean;
}

function textoCurto(v: unknown, min: number, max: number): v is string {
  return typeof v === 'string' && v.length >= min && v.length <= max && /^[A-Za-z0-9_-]+$/.test(v);
}

function concedido(s: EstadoCota, agora: number): VooConcedido {
  const voo = s.voo!;
  return {
    flightId: voo.id,
    leftMs: Math.max(0, voo.concedidoMs - voo.cobradoMs),
    grantedMs: voo.concedidoMs,
    leaseMs: COTA.arrendamentoMs,
    beatMs: COTA.batidaMs,
    serverTime: agora,
    remainingMs: restanteHoje(s, agora),
    resetAt: proximoReset(agora),
    unlimited: voo.livre === true,
  };
}

/**
 * Abre um voo. `id` e' o id novo que o servidor sorteou (so' vale se o voo abrir). A mesma aba (o mesmo nonce) repetindo
 * o pedido recebe o voo que ja' tem; outra aba com um voo vivo recebe 'busy'. `livre` e' o regime de quem guarda a cota.
 */
export function iniciar(e: EstadoCota, pedido: { id: string; nonce: unknown; pos: unknown }, agora: number, livre = false): Resultado<VooConcedido> {
  let s = reconciliar(e, agora).estado;
  if (!textoCurto(pedido.nonce, 8, 64) || !pontoValido(pedido.pos) || !textoCurto(pedido.id, 8, 64)) return { estado: s, ok: null, erro: 'invalid' };
  if (s.voo) {
    if (s.voo.nonce !== pedido.nonce) return { estado: s, ok: null, erro: 'busy', tenteEmMs: Math.max(0, s.voo.batida + COTA.arrendamentoMs - agora) };
    // a mesma aba de novo: cobra ate' agora e devolve o mesmo voo (o pedido repetido nao abre outro nem zera nada)
    s = cobrarAte(s, agora);
    // o regime mudou com o voo aberto: ele fecha, e o pedido seguinte abre outro no regime de agora
    if ((s.voo!.livre === true) !== livre || s.voo!.concedidoMs - s.voo!.cobradoMs <= 0) return { estado: fechar(s), ok: null, erro: 'exhausted' };
    return { estado: s, ok: concedido(s, agora), erro: null };
  }
  const resta = livre ? COTA.diariaMs : restanteHoje(s, agora);
  if (resta < COTA.minimoParaAbrirMs) return { estado: s, ok: null, erro: 'exhausted' };
  const pos = copiaPonto(pedido.pos);
  s = {
    ...s,
    seguro: pos,
    voo: { id: pedido.id, nonce: pedido.nonce, inicio: agora, cobradoAte: agora, batida: agora, concedidoMs: resta, cobradoMs: 0, pos, posEm: agora, ...(livre ? { livre: true as const } : {}) },
  };
  return { estado: s, ok: concedido(s, agora), erro: null };
}

export interface Batida {
  /** quanto o voo ainda pode durar (ms) */
  leftMs: number;
  remainingMs: number;
  serverTime: number;
  resetAt: number;
  /** a concessao acabou: o cliente desce agora (o voo ja' fechou aqui) */
  land: boolean;
  /** voo do regime livre: `leftMs` nao desce */
  unlimited: boolean;
}

/** a amostra do cliente cabe no que um jetpack honesto faz desde a ultima? */
export function amostraPlausivel(voo: VooAberto, pos: Ponto, agl: number, agora: number): MotivoRejeicao | null {
  if (!num(agl) || agl < -5 || agl > COTA.aglMaxM) return 'altitude';
  const dt = agora - voo.posEm;
  if (dt < COTA.amostraMinMs) return null;
  const s = dt / 1000;
  const dh = Math.hypot(pos.x - voo.pos.x, pos.z - voo.pos.z);
  const dv = Math.abs(pos.y - voo.pos.y);
  if (dh > COTA.velHorizontalMaxMs * s + COTA.folgaDistanciaM) return 'velocidade';
  if (dv > COTA.velVerticalMaxMs * s + COTA.folgaDistanciaM) return 'velocidade';
  return null;
}

/**
 * A batida do voo: cobra o tempo do servidor desde a ultima cobranca, confere a amostra e renova o arrendamento.
 * 'gone' = este voo nao esta' mais aberto (acabou, expirou, ou e' de outra aba): o cliente pousa.
 */
export function bater(e: EstadoCota, pedido: { flightId: unknown; pos: unknown; agl: unknown }, agora: number, livre = false): Resultado<Batida> {
  let s = reconciliar(e, agora).estado;
  if (!s.voo || typeof pedido.flightId !== 'string' || s.voo.id !== pedido.flightId) return { estado: s, ok: null, erro: 'gone' };
  s = cobrarAte(s, agora);
  const voo = s.voo!;
  if (!pontoValido(pedido.pos)) return { estado: fechar(s), ok: null, erro: 'rejected', motivo: 'limites' };
  const motivo = amostraPlausivel(voo, pedido.pos, pedido.agl as number, agora);
  if (motivo) return { estado: fechar(s), ok: null, erro: 'rejected', motivo };
  // o voo livre so' vale enquanto o regime livre vale: desligado, ele pousa aqui
  const sobra = voo.livre && !livre ? 0 : Math.max(0, voo.concedidoMs - voo.cobradoMs);
  const base = { remainingMs: restanteHoje(s, agora), serverTime: agora, resetAt: proximoReset(agora), unlimited: voo.livre === true && livre };
  if (sobra <= 0) return { estado: fechar(s), ok: { leftMs: 0, land: true, ...base }, erro: null };
  s = { ...s, voo: { ...voo, batida: agora, pos: copiaPonto(pedido.pos), posEm: agora } };
  return { estado: s, ok: { leftMs: sobra, land: false, ...base }, erro: null };
}

export interface Fim {
  /** quanto este voo custou (ms); 0 se ele ja' estava fechado */
  chargedMs: number;
  remainingMs: number;
  serverTime: number;
  resetAt: number;
}

/** O pouso: cobra ate' agora e fecha. Repetido, ou para um voo que ja' fechou, responde ok sem cobrar nada. */
export function encerrar(e: EstadoCota, pedido: { flightId: unknown }, agora: number): Resultado<Fim> {
  let s = reconciliar(e, agora).estado;
  const base = { serverTime: agora, resetAt: proximoReset(agora) };
  if (!s.voo || typeof pedido.flightId !== 'string' || s.voo.id !== pedido.flightId) {
    return { estado: s, ok: { chargedMs: 0, remainingMs: restanteHoje(s, agora), ...base }, erro: null };
  }
  s = cobrarAte(s, agora);
  const custo = s.voo!.cobradoMs;
  s = fechar(s);
  return { estado: s, ok: { chargedMs: custo, remainingMs: restanteHoje(s, agora), ...base }, erro: null };
}

/** o estado que veio do armazenamento e' um EstadoCota inteiro? (dado de fora: nunca confie) */
export function estadoValido(v: unknown): v is EstadoCota {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  if (typeof o.dia !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.dia)) return false;
  if (!num(o.usoMs) || o.usoMs < 0 || o.usoMs > COTA.diariaMs) return false;
  if (o.seguro !== null && !pontoValido(o.seguro)) return false;
  if (o.voo === null) return true;
  if (!o.voo || typeof o.voo !== 'object') return false;
  const f = o.voo as Record<string, unknown>;
  return (
    textoCurto(f.id, 8, 64) &&
    textoCurto(f.nonce, 8, 64) &&
    num(f.inicio) &&
    num(f.cobradoAte) &&
    num(f.batida) &&
    num(f.posEm) &&
    num(f.concedidoMs) &&
    f.concedidoMs >= 0 &&
    f.concedidoMs <= COTA.diariaMs &&
    num(f.cobradoMs) &&
    f.cobradoMs >= 0 &&
    f.cobradoMs <= COTA.diariaMs &&
    (f.livre === undefined || f.livre === true) &&
    pontoValido(f.pos)
  );
}
