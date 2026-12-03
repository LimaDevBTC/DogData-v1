// Gera lib/game/drop/pontos.json: os pontos candidatos dos drops de 10.000 $DOG (FRENTE_DROPS_0312.md).
//
// Uso: node scripts/drops_pontos.mjs [pasta do dogcity-mundo]   (padrão: ../dogcity-mundo)
//
// Regras (o contrato):
//   - pontos médios de arestas de CHÃO (`ponte: false`) do grafo de vias (public/dados/grafo_vias.json);
//   - sem as classes de túnel ou eclusa, e sem as arestas da AN7 elevada (nós CT_PONTE_AN7_*);
//   - mais duas decisões do script, as mais simples e seguras: sem as classes `alca` (rampa que sobe ao viaduto: o
//     ponto médio pode estar sob o tabuleiro) e `estrada_lunar` (sintética, liga a boca da eclusa);
//   - fora dos obstáculos: as pegadas (círculo, retângulo, polígono ou partes, no quadro local rotacionado como
//     src/catalogo/forma.ts) das peças do catálogo com sítio, com 10 m de folga; peça de raio > 1500 m (parque, cúpula) não conta,
//     como em src/mapa/cena.ts (o relevo dela já é o terreno);
//   - a ~400 m ou mais uns dos outros (guloso, na ordem do arquivo, que é estável).
// Saída: [{ x, z }] com 1 casa decimal. O jogo põe a altura pelo terreno.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const aqui = dirname(fileURLToPath(import.meta.url))
const mundo = process.argv[2] ?? join(aqui, '..', '..', 'dogcity-mundo')
const grafo = JSON.parse(readFileSync(join(mundo, 'public/dados/grafo_vias.json'), 'utf8'))
const catalogo = JSON.parse(readFileSync(join(mundo, 'public/dados/catalogo.json'), 'utf8'))

const ESPACO = 400
const FOLGA = 10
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
for (const e of catalogo.entradas) {
  if (!e.sitio || !e.pegada || e.categoria === 'planejada_sem_sitio') continue
  if (!Array.isArray(e.pegada) && 'anel' in e.pegada) continue
  if (raioDe(e.pegada) > RAIO_MAX_OBSTACULO) continue
  const [sx, sz] = sitioDe(e.sitio)
  const psi = Math.PI - (((e.rotacao ?? 180) * Math.PI) / 180)
  obstaculos.push({ sx, sz, c: Math.cos(psi), s: Math.sin(psi), forma: e.pegada, r: raioDe(e.pegada) })
}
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
  const x = (na.x + nb.x) / 2
  const z = (na.z + nb.z) / 2
  if (Math.abs(x) > 12000 || Math.abs(z) > 12000) continue
  if (!livre(x, z)) { descartes.obstaculo++; continue }
  candidatos.push({ x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 })
}
const pontos = []
for (const p of candidatos) {
  if (pontos.every((q) => Math.hypot(p.x - q.x, p.z - q.z) >= ESPACO)) pontos.push(p)
}
writeFileSync(join(aqui, '..', 'lib/game/drop/pontos.json'), JSON.stringify(pontos) + '\n')
console.log(JSON.stringify({ arestas: grafo.arestas.length, obstaculos: obstaculos.length, descartes, candidatosAntesDoEspaco: candidatos.length, pontos: pontos.length }))
