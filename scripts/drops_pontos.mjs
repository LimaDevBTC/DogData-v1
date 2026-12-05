// Gera lib/game/drop/pontos.json: os pontos candidatos dos drops de 10.000 $DOG (FRENTE_DROPS_0312.md).
//
// Uso: node scripts/drops_pontos.mjs [pasta do dogcity-mundo] [--cidade|--zona]
//
// Regras (o contrato):
//   - pontos médios de arestas de CHÃO (`ponte: false`) do grafo de vias (public/dados/grafo_vias.json);
//   - sem as classes de túnel ou eclusa, e sem as arestas da AN7 elevada (nós CT_PONTE_AN7_*);
//   - mais duas decisões do script, as mais simples e seguras: sem as classes `alca` (rampa que sobe ao viaduto: o
//     ponto médio pode estar sob o tabuleiro) e `estrada_lunar` (sintética, liga a boca da eclusa);
//   - fora dos obstáculos: as pegadas (círculo, retângulo, polígono ou partes, no quadro local rotacionado como
//     src/catalogo/forma.ts) das peças do catálogo com sítio, com 10 m de folga; peça de raio > 1500 m (parque, cúpula) não conta,
//     como em src/mapa/cena.ts (o relevo dela já é o terreno);
//   - NOVO (03/12): só o ponto de via mais perto de cada casa do índice do jogo e de cada prédio do catálogo, a até 60 m da
//     pegada, dedupe a 25 m, com o id em `perto`. O espaçamento de 400 m caiu.
// Saída: [{ x, z }] com 1 casa decimal. O jogo põe a altura pelo terreno.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const aqui = dirname(fileURLToPath(import.meta.url))
const mundo = process.argv[2] ?? join(aqui, '..', '..', 'dogcity-mundo-wt-casas-travas')
const grafo = JSON.parse(readFileSync(join(mundo, 'public/dados/grafo_vias.json'), 'utf8'))
const catalogo = JSON.parse(readFileSync(join(mundo, 'public/dados/catalogo.json'), 'utf8'))
const modoZona = process.argv.includes('--zona')

const ESPACO = 400
const FOLGA = 10
const PASSO = 10
const RAIO_MAX_OBSTACULO = 1500

// ── obstáculos (cópia enxuta de src/catalogo/forma.ts) ─────────────────────
const sitioDe = (s) => ('x' in s ? [s.x, s.z] : [s.r * Math.sin((s.rumo * Math.PI) / 180), -s.r * Math.cos((s.rumo * Math.PI) / 180)])
function dentroPoli(x, z, p) {
  let d = false
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, zi] = p[i]
    const [xj, zj] = p[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) d = !d
  }
  return d
}
function dentroForma(f, lx, lz) {
  if (Array.isArray(f)) return dentroPoli(lx, lz, f)
  if ('partes' in f) return f.partes.some((p) => dentroForma(p, lx, lz))
  const cx = f.centro?.[0] ?? 0
  const cz = f.centro?.[1] ?? 0
  if ('circulo' in f) return (lx - cx) ** 2 + (lz - cz) ** 2 < f.circulo * f.circulo
  if ('retangulo' in f) return Math.abs(lx - cx) < f.retangulo[0] && Math.abs(lz - cz) < f.retangulo[1]
  return false
}
function raioDe(f) {
  if (Array.isArray(f)) return f.reduce((m, [x, z]) => Math.max(m, Math.hypot(x, z)), 0)
  if ('partes' in f) return f.partes.reduce((m, p) => Math.max(m, raioDe(p)), 0)
  const c = Math.hypot(f.centro?.[0] ?? 0, f.centro?.[1] ?? 0)
  if ('circulo' in f) return c + f.circulo
  if ('retangulo' in f) return c + Math.hypot(f.retangulo[0], f.retangulo[1])
  return 0
}
const obstaculos = []
function adicionarObstaculo(e) {
  if (!e.sitio || !e.pegada || e.categoria === 'planejada_sem_sitio') return
  if (!Array.isArray(e.pegada) && 'anel' in e.pegada) return
  if (raioDe(e.pegada) > RAIO_MAX_OBSTACULO) return
  const [sx, sz] = sitioDe(e.sitio)
  const psi = Math.PI - (((e.rotacao ?? 180) * Math.PI) / 180)
  obstaculos.push({ sx, sz, c: Math.cos(psi), s: Math.sin(psi), forma: e.pegada, r: raioDe(e.pegada) })
}
for (const e of catalogo.entradas) adicionarObstaculo(e)
function livre(x, z) {
  const pts = [[x, z]]
  for (let k = 0; k < 8; k++) pts.push([x + FOLGA * Math.cos((k * Math.PI) / 4), z + FOLGA * Math.sin((k * Math.PI) / 4)])
  for (const o of obstaculos) {
    if (Math.hypot(x - o.sx, z - o.sz) > o.r + FOLGA + 1) continue
    for (const [px, pz] of pts) {
      const dx = px - o.sx
      const dz = pz - o.sz
      // inverso de paraMundo: lx = dx*c - dz*s ; lz = dx*s + dz*c
      if (dentroForma(o.forma, dx * o.c - dz * o.s, dx * o.s + dz * o.c)) return false
    }
  }
  return true
}

// ── ZONA DE 2,5 KM: terra livre e água rasa perto da margem ─────────────────────
if (modoZona) {
  // As casas são carregadas por bloco no jogo e não fazem parte do catálogo
  // global. Para este modo elas entram na mesma regra de folga de 10 m.
  for (const f of readdirSync(join(mundo, 'public/dados/casas')).sort()) {
    if (!/^-?\d+_-?\d+\.json$/.test(f)) continue
    const bloco = JSON.parse(readFileSync(join(mundo, 'public/dados/casas', f), 'utf8'))
    for (const e of bloco.entradas ?? []) adicionarObstaculo(e)
  }

  const agua = JSON.parse(readFileSync(join(mundo, 'public/dados/agua.json'), 'utf8'))
  const dentro = (poly, x, z) => dentroPoli(x, z, poly)
  const distSegmento = (x, z, a, b) => {
    const dx = b[0] - a[0], dz = b[1] - a[1]
    const den = dx * dx + dz * dz
    const t = den === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / den))
    return Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t))
  }
  const distBorda = (poly, x, z) => {
    let d = Infinity
    for (let i = 0; i < poly.length; i++) d = Math.min(d, distSegmento(x, z, poly[i], poly[(i + 1) % poly.length]))
    return d
  }
  const regiaoAgua = (x, z) => {
    for (const c of agua.canais) if (dentro(c.poly, x, z)) return { id: c.id, bordas: [c.poly] }
    const le = agua.lagoPraca
    if (dentro(le.polyExterno, x, z) && !dentro(le.polyIlha, x, z)) return { id: 'LAGO_PRACA', bordas: [le.polyExterno, le.polyIlha] }
    for (const c of agua.corpos) if (dentro(c.poly, x, z)) return { id: c.id, bordas: [c.poly] }
    return null
  }

  // Rotas publicadas pelo jogo são corredores vedados ao drop. A margem de
  // 25 m cobre o casco do iate e espaço de manobra, não só sua linha central.
  const rotas = []
  for (const f of ['rota_iate.json', 'rota_iate_mar.json']) {
    try { rotas.push(JSON.parse(readFileSync(join(mundo, 'public/dados', f), 'utf8')).pontos ?? []) } catch { /* rota opcional */ }
  }
  const emRota = (x, z) => rotas.some((r) => {
    for (let i = 1; i < r.length; i++) if (distSegmento(x, z, r[i - 1], r[i]) < 25) return true
    return false
  })
  const barcosLotes = JSON.parse(readFileSync(join(mundo, 'public/dados/barcos_lotes.json'), 'utf8'))
  const piers = Object.values(barcosLotes.blocos).flat()
    .filter((p) => p.m === 'pier')
    .map((p) => p.longo?.c ?? p.curto?.c).filter(Boolean)
  const emPier = (x, z) => piers.some(([px, pz]) => Math.hypot(x - px, z - pz) < 35)

  const RAIO = 5000
  const PASSO_ZONA = 300
  const LINHA = PASSO_ZONA * Math.sqrt(3) / 2
  const pontos = []
  let aguaDescartadaFunda = 0, aguaDescartadaRota = 0, aguaDescartadaPier = 0, obstaculo = 0
  let linha = 0
  for (let z = -RAIO; z <= RAIO; z += LINHA, linha++) {
    const desloca = linha % 2 ? PASSO_ZONA / 2 : 0
    for (let x = -RAIO + desloca; x <= RAIO; x += PASSO_ZONA) {
      if (Math.hypot(x, z) > RAIO) continue
      if (!livre(x, z)) { obstaculo++; continue }
      const regiao = regiaoAgua(x, z)
      if (regiao) {
        const margem = Math.min(...regiao.bordas.map((p) => distBorda(p, x, z)))
        if (margem > 120) { aguaDescartadaFunda++; continue }
        if (emRota(x, z)) { aguaDescartadaRota++; continue }
        if (emPier(x, z)) { aguaDescartadaPier++; continue }
      }
      pontos.push({ x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, ...(regiao ? { agua: true } : {}) })
    }
  }
  if (pontos.length < 500 || pontos.length > 1200) throw new Error(`modo --zona gerou ${pontos.length} pontos; esperado 500..1200`)
  writeFileSync(join(aqui, '..', 'lib/game/drop/pontos.json'), JSON.stringify(pontos) + '\n')
  console.log(JSON.stringify({
    modo: 'zona', raio: RAIO, passo: PASSO_ZONA, obstaculos: obstaculos.length,
    pontos: pontos.length, agua: pontos.filter((p) => p.agua).length,
    descartes: { obstaculo, aguaFunda: aguaDescartadaFunda, rotaBarco: aguaDescartadaRota, pier: aguaDescartadaPier },
  }))
  process.exit(0)
}

// ── SATOSHI PLAZA (decisão do fundador, 03/12 noite): o drop cai SÓ na Satoshi Plaza ─────────────────────
// A proposta do Vavá (dogcity-mundo#661): 24 pontos em dois anéis em volta do centro da praça, nos caminhos de granito
// do GPS (I1 r 115 e I2 r 175, src/cidade/piso_praca.ts), rumos 15° + 30°·k (entre as alamedas). Um ponto que cai
// dentro ou a menos de FOLGA de uma peça (a Pata de Diamante, o jardim do White Paper, o Dog Social Club) anda pelo
// mesmo anel, 1° de cada vez, até ficar livre. `node scripts/drops_pontos.mjs <mundo> --cidade` volta à regra de antes
// (a via em frente às casas e prédios do mapa inteiro).
if (!process.argv.includes('--cidade')) {
  // a laje da praça (PRACA) é o próprio chão aqui, não obstáculo; o resto do catálogo (aderecos, monumentos, prédios) conta
  const laje = catalogo.entradas.find((e) => e.id === 'PRACA')
  if (laje) {
    const [lx, lz] = sitioDe(laje.sitio)
    for (let i = obstaculos.length - 1; i >= 0; i--) if (obstaculos[i].forma === laje.pegada && obstaculos[i].sx === lx && obstaculos[i].sz === lz) obstaculos.splice(i, 1)
  }
  const ANEIS = [115, 175]
  const pts = []
  for (const r of ANEIS) {
    for (let k = 0; k < 12; k++) {
      const base = 15 + 30 * k
      let achou = null
      for (let d = 0; d <= 20 && !achou; d++) {
        for (const rumo of d === 0 ? [base] : [base + d, base - d]) {
          const a = (rumo * Math.PI) / 180
          const x = r * Math.sin(a)
          const z = -r * Math.cos(a)
          if (livre(x, z)) { achou = { x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, perto: `SATOSHI_PLAZA_R${r}_${String(((rumo % 360) + 360) % 360).padStart(3, '0')}` }; break }
        }
      }
      if (!achou) throw new Error(`sem lugar livre no anel ${r} perto do rumo ${base}`)
      pts.push(achou)
    }
  }
  writeFileSync(join(aqui, '..', 'lib/game/drop/pontos.json'), JSON.stringify(pts) + '\n')
  console.log(JSON.stringify({ modo: 'satoshi_plaza', obstaculos: obstaculos.length, pontos: pts.length, deslocados: pts.filter((p) => Number(p.perto.slice(-3)) % 30 !== 15).map((p) => p.perto) }))
  process.exit(0)
}

// ── arestas ────────────────────────────────────────────────────────────────
const classeFora = (c) => /tunel|eclusa|^alca$|^estrada_lunar$/.test(c)
const candidatos = []
let descartes = { ponte: 0, classe: 0, an7: 0, obstaculo: 0 }
for (const a of grafo.arestas) {
  if (a.ponte !== false) { descartes.ponte++; continue }
  if (classeFora(a.classe)) { descartes.classe++; continue }
  if (a.a.includes('AN7') || a.b.includes('AN7')) { descartes.an7++; continue }
  const na = grafo.nos[a.a]
  const nb = grafo.nos[a.b]
  if (!na || !nb) continue
  // o ponto médio de antes e, agora, amostras a cada ~10 m ao longo da aresta (via de chão, a mesma geometria): a via
  // mais perto de uma casa quase nunca é o ponto médio de uma aresta de 100 m
  const comp = Math.hypot(nb.x - na.x, nb.z - na.z)
  const n = Math.max(1, Math.round(comp / PASSO))
  for (let k = 0; k <= n; k++) {
    const t = k / n
    const x = na.x + (nb.x - na.x) * t
    const z = na.z + (nb.z - na.z) * t
    if (Math.abs(x) > 12000 || Math.abs(z) > 12000) continue
    if (!livre(x, z)) { descartes.obstaculo++; continue }
    candidatos.push({ x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 })
  }
}

// ── casas e prédios: só entra o ponto de via mais perto de cada um ─────────
// (decisão do fundador, 03/12: a caixa cai na rua ou calçada EM FRENTE a uma casa construída ou a um prédio do jogo)
const ALCANCE = 60 // m: a via mais perto tem de estar a no máximo isto do sítio da casa/prédio
const DEDUPE = 25 // m: dois pontos a menos disto entre si viram um só
const RAIO_MAX_PREDIO = 400
// peças do catálogo que são paisagem, estátua, rota, interior ou ponto de apoio: não são "prédio" para o drop
const PAISAGEM = new Set(['NPC_GUIA', 'RUNESTONE', 'SELO_BTC', 'PATA_DIAMANTE', 'BUSTO_SATOSHI', 'ADERECOS_PRACA', 'LEONIDAS_ESTATUA',
  'LEONIDAS_CAVERNA', 'IATE', 'SPHERE_INTERIOR', 'WEITSMAN_PASSEIO', 'DOG_MOTORS_PIER', 'FONTE_PRACA', 'SPACEPORT'])

const alvos = []
for (const f of readdirSync(join(mundo, 'public/dados/casas')).sort()) {
  if (!/^-?\d+_-?\d+\.json$/.test(f)) continue
  const j = JSON.parse(readFileSync(join(mundo, 'public/dados/casas', f), 'utf8'))
  for (const e of j.entradas ?? []) {
    const x = e.x ?? e.sitio?.x
    const z = e.z ?? e.sitio?.z
    if (typeof x === 'number' && typeof z === 'number') alvos.push({ id: e.id, tipo: 'casa', x, z, borda: (e.pegadaMundo ?? []).flat() })
  }
}
const nCasasIndice = alvos.length
for (const e of catalogo.entradas) {
  if (!e.sitio || !e.pegada || e.categoria === 'planejada_sem_sitio' || e.categoria === 'infraestrutura' || PAISAGEM.has(e.id) || /^POSTO_/.test(e.id)) continue
  if (raioDe(e.pegada) > RAIO_MAX_PREDIO) continue
  const [x, z] = sitioDe(e.sitio)
  alvos.push({ id: e.id, tipo: 'predio', x, z, r: raioDe(e.pegada) })
}

// distância da via à casa/prédio: casa = ao sítio ou ao vértice mais perto da pegada; prédio = ao sítio menos o raio da pegada
function distAte(t, c) {
  if (t.tipo === 'predio') return Math.max(0, Math.hypot(c.x - t.x, c.z - t.z) - t.r)
  let d = Math.hypot(c.x - t.x, c.z - t.z)
  for (const [vx, vz] of t.borda) d = Math.min(d, Math.hypot(c.x - vx, c.z - vz))
  return d
}

// para cada alvo, o candidato de via mais perto (a no máximo ALCANCE da pegada); ordem estável pelo id
alvos.sort((a, b) => (a.id < b.id ? -1 : 1))
const escolhidos = []
let semVia = 0
for (const t of alvos) {
  let melhor = null
  let dm = Infinity
  for (const c of candidatos) {
    const d = distAte(t, c)
    if (d < dm) { dm = d; melhor = c }
  }
  if (!melhor || dm > ALCANCE) { semVia++; if (process.env.DEBUG_SEMVIA) console.error("sem via", t.id, t.tipo, Math.round(dm)); continue }
  escolhidos.push({ x: melhor.x, z: melhor.z, perto: t.id, tipo: t.tipo, d: dm })
}
// dedupe: pontos a menos de DEDUPE m entre si, fica o do alvo mais perto da via
escolhidos.sort((a, b) => a.d - b.d || (a.perto < b.perto ? -1 : 1))
const pontos = []
for (const p of escolhidos) {
  if (pontos.every((q) => Math.hypot(p.x - q.x, p.z - q.z) >= DEDUPE)) pontos.push(p)
}
pontos.sort((a, b) => (a.perto < b.perto ? -1 : 1))
writeFileSync(join(aqui, '..', 'lib/game/drop/pontos.json'), JSON.stringify(pontos.map(({ x, z, perto }) => ({ x, z, perto }))) + '\n')
console.log(JSON.stringify({
  arestas: grafo.arestas.length, obstaculos: obstaculos.length, descartes, candidatosDeVia: candidatos.length,
  alvos: { casasNoIndice: nCasasIndice, predios: alvos.length - nCasasIndice }, semViaAte60m: semVia, aposMelhorVia: escolhidos.length,
  pontos: pontos.length, casas: pontos.filter((p) => p.tipo === 'casa').length, predios: pontos.filter((p) => p.tipo === 'predio').length,
}))
