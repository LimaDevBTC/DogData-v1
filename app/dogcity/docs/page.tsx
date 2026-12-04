// ═══════════════════════════════════════════════════════════════════════════
// DogCity Documentation, V1 (/dogcity/docs), página pública, texto em inglês.
//
// Nasceu como transcrição de marketing/DOGCITY-DOCS-V1.md (aprovado em
// 13/09/2026; o markdown foi APAGADO em 17/10). ⚠️ DESDE 20/09 ESTA PÁGINA MANDA. O markdown
// ficou na curva de piso 1 m² com alvo de 46,66 km² (§3 dele), na reserva de
// 15% e no split 30/15/55 da praça (§5 dele); aqui já valem piso 24 m², alvo
// 46,66 km² (29/09/2026: as 70.016 carteiras com lote, empresas sob o teto elevado;
// era 46,17), reserva 1% e o split desmentido pela medição. Ressincronizar
// esta página A PARTIR do markdown REVERTE o contrato público. O markdown
// carrega um aviso no topo dizendo a mesma coisa; se aquele aviso sumir,
// este comentário continua valendo. A liberdade de APRESENTAÇÃO continua
// valendo: markdown vira componente (tabela, bloco de dados, cartão), nunca
// reescrita de conteúdo.
//
// ⚠️ SEÇÃO 8 DO MARKDOWN ("Notes for whoever writes the copy") FICOU DE FORA
// DE PROPÓSITO. Aquela seção não é conteúdo do documento: são instruções
// internas para quem escreve copy A PARTIR dele (o que pode repetir, o que
// não pode, o rung institucional que "não é público", números vivos que não
// devem ser impressos sem conferir antes). Publicar aquela seção verbatim
// numa página pública contradiria a própria seção, ela mesma diz que certas
// frases "não devem aparecer em lugar nenhum onde este documento for citado".
// O índice abaixo lista as seções 1 a 7; a 8 nunca chega ao HTML.
//
// Página sem animação de scroll/framer-motion (documento de leitura, não
// precisa disso), mas o <Layout> da casa É "use client" (usa useRouter) e
// todo outro page.tsx que o usa também é "use client", sem essa diretiva o
// build falha ao tentar serializar `setCurrentPage={() => {}}` para dentro de
// um Client Component. A metadata (que "use client" não pode exportar) mora
// no layout.tsx irmão deste arquivo.
// ═══════════════════════════════════════════════════════════════════════════

"use client"

import { CityLayout } from "../city-layout"
// ⚠️ A RAZÃO ENTREGUE/PROMETIDA VEM DE UMA FONTE SÓ. Todo número da subseção
// "What the ground actually delivers" é saída do gerador e morre na próxima
// rodada, então ele não pode ser digitado aqui: vive em `ENTREGA`, em
// ../dogcity-data.ts, com a data da medição e o comando que remede.
import { ENTREGA } from "../dogcity-data"

/** todas as filhas da City Charter no ordinals.com (16/11): as escrituras em ordem, as novas entram sozinhas */
const CHARTER_CHILDREN_URL = "https://ordinals.com/children/d7dc12d0df773e1cbf9605ae8b1e09f38f7cde5f9fb797651fb698aa7964e794i0"
import { ATLAS_PLATES, ATLAS_SHEETS, ATLAS_PDF_MB } from "../atlas/atlas-data"
// DOG MOTORS e DC Points (15/11/2026): os preços e os tetos vêm do código que o servidor usa, nunca digitados aqui
import { CAR_MODELS, CAR_MODEL_IDS } from "@/lib/game/cars/catalog"
import { ECONOMIA } from "@/lib/game/points/ajustes_economia"
// proveniência on-chain: ids, tamanhos e diagrama vêm de UM módulo, o mesmo da landing
import {
  PIECES, ProvenanceDiagram, REHEARSAL_DEED, REHEARSAL_DEED_BYTES, LANDMARK_001, VERIFY_URL,
  MERKLE_ROOT, LOT_COUNT, fmtBytes, shortId, inscriptionUrl,
} from "../provenance"

// ── mesmas constantes de hairline de ../motion.tsx, copiadas localmente ────
// (aquele arquivo é "use client"; esta página é Server Component de propósito
// e não precisa de nenhum hook de lá, só destas duas strings)
const HAIR = "border-white/10"
const HAIR_SOFT = "border-white/[0.06]"

// ═══════════════════════════════════════════════════════════════════════════
// primitivas de tipografia e layout
// ═══════════════════════════════════════════════════════════════════════════

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <div className="font-mono text-[10px] md:text-[11px] tracking-[0.3em] text-lava">{children}</div>
}

function P({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <p className={`text-[13px] md:text-[15px] text-mist leading-relaxed mt-3 max-w-3xl ${className}`}>{children}</p>
}

function Sub({ children }: { children: React.ReactNode }) {
  return <h3 className="font-display font-bold text-base md:text-lg text-snow mt-10 first:mt-0">{children}</h3>
}

function ExtLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-lava hover:text-lava-light underline underline-offset-2 break-all"
    >
      {children}
    </a>
  )
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="font-mono text-[12px] md:text-[13px] text-snow bg-white/[0.06] px-1.5 py-0.5">{children}</code>
}

// a linha rotulo/valor que aparece nos blocos monoespaçados do documento
function Row({
  label, value, note, indent,
}: {
  label: string
  value?: string
  note?: string
  indent?: boolean
}) {
  return (
    <div className={`flex flex-wrap items-baseline gap-x-3 gap-y-0.5 ${indent ? "pl-4 border-l border-white/10 ml-1" : ""}`}>
      <span className="text-dusty">{label}</span>
      {value && <span className="text-snow tabular-nums">{value}</span>}
      {note && <span className="text-dusty">{note}</span>}
    </div>
  )
}

// bloco monoespaçado com borda, para dados congelados no bloco 966.670
function DataBlock({ children }: { children: React.ReactNode }) {
  return (
    <div className={`mt-4 border ${HAIR} bg-white/[0.02] px-5 py-4 md:px-6 md:py-5 font-mono text-[11px] md:text-xs space-y-1.5 max-w-2xl`}>
      {children}
    </div>
  )
}

function Table({ head, rows }: { head: string[]; rows: (string | React.ReactNode)[][] }) {
  return (
    <div className={`mt-4 border ${HAIR} overflow-x-auto max-w-3xl`}>
      <table className="w-full text-[12px] md:text-[13px] border-collapse min-w-[340px]">
        <thead>
          <tr className={`border-b ${HAIR}`}>
            {head.map((h) => (
              <th key={h} className="text-left font-mono text-[9px] md:text-[10px] tracking-[0.14em] text-dusty px-3 py-2 md:px-4 font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={`border-b ${HAIR_SOFT} last:border-b-0`}>
              {r.map((c, j) => (
                <td key={j} className="px-3 py-2 md:px-4 text-snow align-top tabular-nums">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function NumberedList({ items }: { items: { lead: string; text: string }[] }) {
  return (
    <ol className="mt-4 space-y-3 max-w-3xl">
      {items.map((it, i) => (
        <li key={i} className="text-[13px] md:text-[15px] text-mist leading-relaxed flex gap-3">
          <span className="font-mono text-lava shrink-0 tabular-nums">{i + 1}.</span>
          <span>
            <strong className="text-snow">{it.lead}</strong> {it.text}
          </span>
        </li>
      ))}
    </ol>
  )
}

// ── The Build (seção 8): estudos de projeto renderizados sobre quadras reais (dogcity-mundo, plano/the_build). WebP de
//    1200 px na página e de 2400 px no clique, em public/city/the-build/. <img> comum, como as outras figuras desta página.
const BUILD_GALLERY = [
  { slug: "brownstone-heights", alt: "Design study of Brownstone Heights: a row of brownstone rowhouses with stone stoops and iron rails, and a corner store.", caption: "BROWNSTONE HEIGHTS" },
  { slug: "harbor-canals", alt: "Design study of Harbor Canals: a New England house with dormers and a white picket fence on the lake front.", caption: "HARBOR CANALS" },
  { slug: "arroyo", alt: "Design study of Arroyo: a California Craftsman house with a gabled porch on tapered columns over river stone piers.", caption: "ARROYO" },
  { slug: "timberline", alt: "Design study of Timberline: steep roofed mountain houses among tall pines.", caption: "TIMBERLINE" },
  { slug: "atomic-heights", alt: "Design study of Atomic Heights: mid-century townhouses with butterfly roofs and breeze block screens, ranch houses across the street.", caption: "ATOMIC HEIGHTS" },
  { slug: "the-spit", alt: "Design study of The Spit: a coastal modern estate with glass walls, a pool, a guest house, a tennis court and a row of palms.", caption: "THE SPIT" },
  { slug: "bay-shore", alt: "Design study of Bay Shore: Cape Cod houses in white, navy and yellow behind white picket fences.", caption: "BAY SHORE" },
]

function BuildFigure({ slug, alt, caption, small = false }: { slug: string; alt: string; caption: string; small?: boolean }) {
  return (
    <figure className={small ? "m-0" : "m-0 mt-6 max-w-3xl"}>
      <a
        href={`/city/the-build/${slug}_2400.webp`}
        target="_blank"
        rel="noopener noreferrer"
        className={`group relative block border ${HAIR} bg-white/[0.02] overflow-hidden`}
      >
        <img src={`/city/the-build/${slug}_1200.webp`} alt={alt} className="w-full h-auto" loading="lazy" />
        {!small && (
          <span className={`absolute bottom-0 right-0 border-l border-t ${HAIR} bg-void/85 backdrop-blur-sm font-mono text-[10px] tracking-[0.14em] text-lava group-hover:text-lava-light px-3 py-2`}>
            OPEN FULL SIZE →
          </span>
        )}
      </a>
      <figcaption className={`mt-3 border-t ${HAIR_SOFT} pt-3 font-mono text-[9px] md:text-[10px] tracking-[0.14em] text-mist leading-relaxed`}>
        {caption}
      </figcaption>
    </figure>
  )
}

function BulletList({ items }: { items: { lead: string; text: string }[] }) {
  return (
    <ul className="mt-4 space-y-3 max-w-3xl">
      {items.map((it, i) => (
        <li key={i} className="text-[13px] md:text-[15px] text-mist leading-relaxed flex gap-3">
          <span className="text-lava shrink-0">·</span>
          <span>
            <strong className="text-snow">{it.lead}</strong> {it.text}
          </span>
        </li>
      ))}
    </ul>
  )
}

// mini cabeçalho para os quatro "sinais" da seção 4 (não são numerados no
// documento original, são cabeçalhos em negrito seguidos de parágrafo)
function Signal({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-5 max-w-3xl">
      <div className="font-display font-bold text-snow text-sm md:text-base">{title}</div>
      <div className="text-[13px] md:text-[15px] text-mist leading-relaxed mt-1.5">{children}</div>
    </div>
  )
}

// ── índice: seções 1 a 9 do documento ───────────────────────────────────────
// A primeira entrada (proveniência on-chain) não tem número de propósito: o texto cita as
// seções 1 a 9 por número ("section 4") e os links públicos usam o id; renumerar quebraria os dois.
const TOC = [
  { id: "fully-on-bitcoin", n: "", label: "Fully on Bitcoin" },
  { id: "what-is-dogcity", n: "1", label: "What DogCity is" },
  { id: "the-snapshot", n: "2", label: "The snapshot" },
  { id: "how-land-follows-the-coins", n: "3", label: "How land follows the coins" },
  { id: "person-from-a-service", n: "4", label: "Person from a service" },
  { id: "financial-district", n: "5", label: "The Financial District" },
  { id: "founders-program", n: "6", label: "The Founders Program" },
  { id: "the-mint", n: "7", label: "How the mint works" },
  { id: "after-the-deed", n: "8", label: "After the deed" },
  { id: "dc-points", n: "", label: "DC Points" },
  { id: "dog-motors", n: "", label: "DOG MOTORS" },
  { id: "an7-race", n: "", label: "The AN7 race" },
  { id: "merging-lots", n: "", label: "Merging lots" },
  { id: "landmarks", n: "", label: "Landmarks" },
  { id: "referrals", n: "", label: "Ambassadors" },
  { id: "not-yet", n: "9", label: "What this is not, yet" },
]

function Section({
  id, n, eyebrow, title, children,
}: {
  id: string
  n: string
  /** substitui "SECTION n" (a seção de proveniência não tem número) */
  eyebrow?: string
  title: string
  children: React.ReactNode
}) {
  return (
    <section id={id} className={`relative border-t ${HAIR_SOFT} scroll-mt-24`}>
      <div className="py-14 md:py-20">
        <Eyebrow>{eyebrow ?? `SECTION ${n}`}</Eyebrow>
        <h2 className="font-display font-bold text-2xl md:text-[32px] text-snow mt-3 leading-tight max-w-2xl">
          {title}
        </h2>
        <div className="mt-6">{children}</div>
      </div>
    </section>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
export default function DogCityDocsPage() {
  return (
    <CityLayout>
      <div className="bg-void text-snow">
        {/* ── cabeçalho do documento ─────────────────────────────────────── */}
        <div className="max-w-6xl mx-auto px-6 md:px-10 pt-10 pb-8 md:pt-16 md:pb-10">
          <Eyebrow>PUBLIC DOCUMENTATION · V1</Eyebrow>
          <h1 className="font-display font-bold text-snow text-[30px] leading-[1.05] md:text-[48px] md:leading-[1.03] mt-3 max-w-3xl">
            DogCity Documentation
          </h1>
          <div className="mt-5 font-mono text-[11px] md:text-xs text-dusty leading-relaxed max-w-2xl space-y-1">
            <div><span className="text-mist">STATUS</span> · public documentation, first version</div>
          </div>
          <P className="max-w-2xl">
            What DogCity is, how the snapshot was built and verified, how land is sized, how the
            project tells a person from a service, and what the Financial District is. Where each
            wallet lives follows from the rules in section 4 and is drawn in the city plan below;
            the lookup on the DogCity page answers it for any address, from the same registry.
          </P>

          {/* ── o mapa ──────────────────────────────────────────────────── */}
          <figure className="m-0 mt-8 max-w-3xl">
            <a
              href="/city/carta-v12.svg"
              target="_blank"
              rel="noopener noreferrer"
              className={`group relative block border ${HAIR} bg-white/[0.02] overflow-hidden`}
            >
              {/* 29/09/2026: era o mapa topográfico de 13/09 (a cidade antiga). Agora a carta
                  da cidade atual (dogcity-mundo, tag cidade-966670-v4, 18/10: 23 quadras redesenhadas e o Anel 2 como reserva de madeira; antes, v3 de 13/10: 19 lotes da beira do LAGO02 realocados para fora da nova orla; antes, v2 de 12/10: sobras junto da agua e trevos sem a reta): a imagem é o WebP de
                  2000 px e o clique abre o SVG de 5,9 MB. <img> comum, não next/image. */}
              <img
                src="/landing/citymap-2000-v11.webp"
                alt="City plan of DogCity at block 966,670: Satoshi Plaza, the road web, the Spit along the bay, the Bay Shore and its two peninsulas, the great lake with its front row, the park that closes Ring 1, Ring 2 beyond it (the city's timber reserve), every lot coloured by tier."
                className="w-full h-auto"
                loading="lazy"
              />
              <span
                className={`absolute bottom-0 right-0 border-l border-t ${HAIR} bg-void/85 backdrop-blur-sm
                  font-mono text-[10px] tracking-[0.14em] text-lava group-hover:text-lava-light px-3 py-2`}
              >
                OPEN FULL SIZE →
              </span>
            </a>
            <figcaption className={`mt-3 border-t ${HAIR_SOFT} pt-3 font-mono text-[9px] md:text-[10px] tracking-[0.14em] text-mist leading-relaxed`}>
              THE CITY AT BLOCK 966,670 · CLICK TO OPEN AT FULL RESOLUTION
            </figcaption>
          </figure>

          {/* ── o atlas ─────────────────────────────────────────────────── */}
          <section aria-labelledby="city-atlas" className={`mt-8 max-w-3xl border-t ${HAIR_SOFT} pt-6`}>
            <Eyebrow>CITY ATLAS</Eyebrow>
            <h2 id="city-atlas" className="font-display font-bold text-xl md:text-2xl text-snow mt-2">
              The city as a book of {ATLAS_PLATES.length} plates
            </h2>
            <P>
              The atlas draws the same registry as the city plan: relief, water, tiers, streets and landmarks, then{" "}
              {ATLAS_SHEETS.length} registry sheets that place every lot. It closes with the cemetery, the indexes and a
              pre-release specimen of the on-chain deed. Browse the plates, look up the sheet of any lot id, or download
              the whole book.
            </P>
            <div className="mt-4 flex flex-wrap gap-4 font-mono text-[11px] tracking-[0.14em]">
              <a href="/dogcity/atlas" className="text-lava hover:text-lava-light">OPEN THE ATLAS →</a>
              <a href="/city/atlas/dogcity-atlas.pdf" className="text-lava hover:text-lava-light">DOWNLOAD THE PDF ({ATLAS_PDF_MB} MB) →</a>
            </div>
          </section>
        </div>

        {/* ── corpo: índice + seções ──────────────────────────────────────── */}
        <div className="max-w-6xl mx-auto px-6 md:px-10 grid grid-cols-1 lg:grid-cols-[190px_minmax(0,1fr)] gap-x-10">
          {/* índice: barra horizontal rolável no celular, coluna fixa a partir de lg */}
          <nav aria-label="Table of contents" className="lg:border-t lg:border-white/[0.06] lg:pt-8">
            <div className="font-mono text-[9px] tracking-[0.25em] text-dusty mb-3 hidden lg:block">
              CONTENTS
            </div>
            <div className="flex gap-2 overflow-x-auto pb-4 lg:hidden min-w-0 -mx-6 px-6">
              {TOC.map((t) => (
                <a
                  key={t.id}
                  href={`#${t.id}`}
                  className={`shrink-0 whitespace-nowrap border ${HAIR} font-mono text-[10px] tracking-[0.1em] text-mist hover:text-lava hover:border-white/[0.35] px-3 py-1.5`}
                >
                  {t.n ? `${t.n}. ` : ""}{t.label}
                </a>
              ))}
            </div>
            <ul className="hidden lg:block space-y-2.5 lg:sticky lg:top-24">
              {TOC.map((t) => (
                <li key={t.id}>
                  <a href={`#${t.id}`} className="block text-[12px] text-mist hover:text-lava leading-snug">
                    <span className="text-dusty font-mono mr-1.5 inline-block w-2.5">{t.n || "·"}</span>
                    {t.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div>
            {/* ═══════════════════ PROVENIÊNCIA ON-CHAIN ═══════════════════
                Sem número: abre o corpo sem renumerar 1 a 9 (ver o comentário do TOC). Ids, tamanhos e
                diagrama vêm de ../provenance.tsx, o mesmo módulo da landing. Os tamanhos foram conferidos
                em ordinals.com em 20/10/2026. A escritura de ensaio NÃO é escritura da cidade (pai descartável). */}
            <Section id="fully-on-bitcoin" n="" eyebrow="ON-CHAIN PROVENANCE" title="Fully on Bitcoin">
              <P className="mt-0">
                Every deed is an inscription of about 1.5 KB that draws itself. It holds no image and
                points at no server: when it is opened, it asks the Bitcoin chain for the pieces of the
                city it is made from, through recursive inscriptions (<Code>/content/&lt;id&gt;</Code>),
                and draws its lot from them. No server, no IPFS, no hosted image. Everything a deed
                shows comes from the chain.
              </P>

              <div className="mt-8 max-w-xl">
                <ProvenanceDiagram tone="docs" />
              </div>

              <Sub>The pieces</Sub>
              <P className="mt-3">
                Six inscriptions are on Bitcoin mainnet today. Each link opens the inscription on
                ordinals.com. The deeds come with the mint (section 7); the first was inscribed at block 972,626,{" "}
                <a href="https://ordinals.com/inscription/aed41aaf0a460bfaed11dce156bf508ecbd4a6f0163c6062344305885d3d0f52i0" target="_blank" rel="noopener noreferrer" className="text-lava hover:text-lava-light">inscription 127,709,989</a>.
              </P>
              {/* tabela própria (não o <Table>): no celular o link da inscrição desce para baixo do nome em vez de
                  sumir numa terceira coluna fora da tela */}
              <div className={`mt-4 border ${HAIR} max-w-3xl`}>
                <div className={`hidden md:grid grid-cols-[1.5fr_1fr_auto] gap-x-4 border-b ${HAIR} px-4 py-2 font-mono text-[10px] tracking-[0.14em] text-dusty`}>
                  <span>PIECE</span>
                  <span>SIZE</span>
                  <span>INSCRIPTION</span>
                </div>
                <ul>
                  {PIECES.map((p) => (
                    <li
                      key={p.key}
                      className={`grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[1.5fr_1fr_auto] gap-x-4 gap-y-1.5 items-start border-b ${HAIR_SOFT} last:border-b-0 px-3 py-3 md:px-4 text-[12px] md:text-[13px] text-snow`}
                    >
                      <div className="min-w-0">
                        <div>{p.name}</div>
                        <div className="text-[11px] md:text-xs text-dusty leading-snug">{p.role}</div>
                      </div>
                      <div className="text-right md:text-left tabular-nums whitespace-nowrap">
                        <div>{fmtBytes(p.bytes)}</div>
                        {p.onChain && (
                          <div className="text-[11px] md:text-xs text-dusty">{fmtBytes(p.onChain)} on chain<span className="hidden md:inline">, brotli</span></div>
                        )}
                      </div>
                      <a
                        href={inscriptionUrl(p.id)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={p.id}
                        className="col-span-2 md:col-span-1 font-mono text-[11px] md:text-xs text-lava hover:text-lava-light underline underline-offset-2 whitespace-nowrap"
                      >
                        {shortId(p.id)}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>

              <Sub>The chain of provenance</Sub>
              <P className="mt-3">
                R is the city&apos;s DID. The City Charter is the child of R, and every lot deed is a
                child of the Charter. Only the first valid deed of each lot counts. The ground layer is
                also a child of the Charter, and so is the mint calendar, inscribed at block 972,421 once B was known.
                Landmark deeds are children of the Charter too, but a landmark is not a lot: it is not among the
                lots the Merkle root commits, and it never counts as the deed of a lot (see Landmarks).
              </P>
              <P>
                The Charter carries the Merkle root <Code>{MERKLE_ROOT}</Code>, which commits the
                geometry of all {LOT_COUNT.toLocaleString("en-US")} lots. Each deed proves its own lot
                against that root.
              </P>

              <Sub>How to verify</Sub>
              <NumberedList
                items={[
                  {
                    lead: "Follow the parents.",
                    text: "Open a deed on ordinals.com. Its parent must be the City Charter, and the Charter's parent must be R, the inscription in the table above.",
                  },
                  {
                    lead: "Check the proof.",
                    text: "The deed proves its lot against the Merkle root carried by the Charter.",
                  },
                  {
                    lead: "Rebuild it.",
                    text: "Anyone can regenerate the HTML of a deed from these pieces, byte for byte, and compare it with the inscription. The public verifier does exactly that:",
                  },
                ]}
              />
              <div className="mt-4 font-mono text-[11px] tracking-[0.14em]">
                <a href={VERIFY_URL} target="_blank" rel="noopener noreferrer" className="text-lava hover:text-lava-light">
                  OPEN THE VERIFIER →
                </a>
              </div>

              <Sub>Every deed, live</Sub>
              <P className="mt-3">
                The City Charter&apos;s children page on ordinals.com lists every deed of the city in the order it was
                inscribed, and new deeds appear there as they are minted. The first three children are not deeds: the
                surroundings layer, the mint calendar and the founders list. Landmark deeds also appear there; each one
                says LANDMARK in its title and is not the deed of a lot.
              </P>
              <div className="mt-4 font-mono text-[11px] tracking-[0.14em]">
                <a href={CHARTER_CHILDREN_URL} target="_blank" rel="noopener noreferrer" className="text-lava hover:text-lava-light">
                  SEE EVERY DEED ON BITCOIN →
                </a>
              </div>

              <Sub>A rehearsal on mainnet</Sub>
              <P className="mt-3">
                A test deed of {fmtBytes(REHEARSAL_DEED_BYTES)} is inscribed on mainnet:{" "}
                <ExtLink href={inscriptionUrl(REHEARSAL_DEED)}>{shortId(REHEARSAL_DEED)}</ExtLink>. Its
                parent is a disposable inscription, not the City Charter, so it is a rehearsal and not a
                deed of the city. It draws correctly on ordinals.com and in the Xverse wallet.
              </P>
            </Section>

            {/* ═══════════════════════════ 1 ═══════════════════════════ */}
            <Section id="what-is-dogcity" n="1" title="What DogCity is, in one page">
              <P className="mt-0">
                DogCity is a virtual city built on real lunar terrain. Bitcoin&apos;s territory sits
                on Mare Tranquillitatis, one of the Moon&apos;s dark basaltic plains, mapped from real
                NASA data rather than a procedural landscape invented for the game.
              </P>
              <P>
                Every wallet that holds $DOG receives a place on that terrain. Not a place you
                buy, not a place you pick: a place decided by that wallet&apos;s own history on the
                Bitcoin blockchain. For 70,016 wallets that place is a lot. For the 15,802 that hold
                less than the smallest lot the city can draw, it is a marble headstone in the city
                cemetery, and the headstone carries the right to mint a lot later (section 3). The city is not a real-estate product. It is a permanent record of
                on-chain activity, rendered as a place you can walk through.
              </P>
              <P>Three ideas carry the whole design:</P>
              <BulletList
                items={[
                  {
                    lead: "Location is not for sale.",
                    text: "A wallet's position comes from its on-chain history at one fixed block. Nothing that can be paid for, licence, contribution, or partnership, moves it.",
                  },
                  {
                    lead: "The city is a photograph, not a ledger.",
                    text: "A lot's position, size, and district are frozen at the snapshot block, forever. Spending an old coin afterward does not move the building.",
                  },
                  {
                    // 24/10/2026 (fundador): a casa não acompanha mais o saldo. Prédio que muda de tamanho quando o dono compra
                    // ou vende $DOG seria uma cidade instável e um inferno de construir; o tamanho vem do lote e do código de
                    // construção (seção 8), e o saldo vivo decide só a participação (drops, recompensas, eventos).
                    lead: "A building, once built, stays.",
                    text: "Its size comes from its lot and the building code of its district (section 8), never from a balance. Selling $DOG never shrinks a house. What a wallet's live $DOG balance decides is taking part: drops, rewards and events.",
                  },
                ]}
              />
              <P>
                $DOG is the only asset involved. DogCity does not launch a new token, and holding a
                lot is not equity, an investment, or a yield.
              </P>
            </Section>

            {/* ═══════════════════════════ 2 ═══════════════════════════ */}
            <Section id="the-snapshot" n="2" title="The snapshot">
              <Sub>What happened</Sub>
              <P className="mt-3">
                On 12 September 2026 a single Bitcoin block decided the land allocation of every
                address holding $DOG on chain. Nothing was claimed, nothing was signed, nothing was
                registered. The chain was read once, at one height, and the result was frozen.
              </P>
              <DataBlock>
                <Row label="block" value="966,670" />
                <Row label="time" value="12 September 2026, 11:26:45 UTC" />
                <Row label="block hash" value="00000000000000000001151e3718cd3766940941fa7815f7eaeb1b8588acd927" />
                <Row label="rune" value="DOG-GO-TO-THE-MOON" note="(id 840000:3, 5 decimals)" />
              </DataBlock>

              <Sub>What was counted</Sub>
              <DataBlock>
                <Row label="wallets holding $DOG" value="85,818" />
                <Row label="UTXOs" value="239,432" />
                <Row label="$DOG" value="99,975,593,202.33" />
              </DataBlock>
              <P>
                The rune&apos;s total supply is 100,000,000,000. The count is 24,406,797.66 short of
                that figure, and the difference is burned $DOG: destroyed on chain, owned by nobody.
                What the snapshot counts is what the chain still holds, which is not the same as
                what circulates. Four addresses widely known to be dead ends, the Bitcoin burn
                address among them, hold 889,806 $DOG each, one full airdrop allocation, and the
                city gives each of them a lot like any other address: the rule is the chain, and
                the chain cannot tell a lost key from a patient one. The project&apos;s own API
                publishes the burn figure at <Code>/api/dog-rune/stats</Code>.
              </P>

              <Sub>How it was built</Sub>
              <P className="mt-3">
                A snapshot is not a photograph of today. It is a photograph of one moment, and the
                chain kept moving after it.
              </P>
              <NumberedList
                items={[
                  {
                    lead: "",
                    text: "The full set of DOG coins was frozen from a state the node had already confirmed, at a height above the snapshot block.",
                  },
                  {
                    lead: "",
                    text: "Every DOG transaction that happened after block 966,670 was then undone, one at a time: coins created after the block were removed, coins spent after the block were put back where they were.",
                  },
                  {
                    lead: "",
                    text: "The result is the set of coins that existed at 11:26:45 UTC, and nothing else.",
                  },
                ]}
              />
              <P>
                Balance, coin age, UTXO count, and Runestone ownership were all derived from that
                same frozen set, so every number in the snapshot describes the same instant.
                Runestone ownership was pinned to the block too, not copied from today: 31 stones
                changed hands in the hours after the snapshot, and using a fresh list would have
                credited 8 wallets that did not hold one at the block and missed 13 that did.
              </P>

              <Sub>How it was verified</Sub>
              <P className="mt-3">
                The method can be checked, which is the point. Two things had to be true, and if
                either was off by a single unit the work was wrong.
              </P>
              <BulletList
                items={[
                  {
                    lead: "Supply conservation.",
                    text: "A transfer moves coins, it never creates or destroys them. Rolling the chain back must leave the total untouched. The difference came to zero, exactly.",
                  },
                  {
                    lead: "Set identity.",
                    text: "Every coin spent after the block had to reappear, and every coin created after it had to disappear. The two sides matched to the unit, and no wallet came out holding a negative balance.",
                  },
                ]}
              />
              <P>
                These checks are not decoration. While the list was being closed they caught real
                mistakes, including two source files that looked identical and were four blocks
                apart from each other. A negative balance is impossible, so when one appeared it
                proved the inputs were wrong, not the arithmetic. The list was only declared
                finished when both checks came to zero.
              </P>

              <Sub>The result, sealed</Sub>
              <P className="mt-3">
                The snapshot is a file. Its fingerprint is published so it cannot be quietly
                changed: if a single number inside it moves, the hash stops matching.
              </P>
              <DataBlock>
                <Row label="dog_snapshot_966670.json" value="42.3 MB" />
                <Row label="sha256" value="dc3a8df4a5af3cc2c5ff7ea888c8f1811e21c8a78c70e121cd5ab19f80154e75" />
              </DataBlock>
              <DataBlock>
                <Row label="dog_snapshot_966670_utxos.json" value="38.8 MB" />
                <Row label="sha256" value="ccac1c2f5fd64b31359a8f37c52236cc3543f9a950904296e9aeabe44ca96bdf" />
              </DataBlock>
              <P>
                The first file holds one row per wallet: balance, coin age, UTXO count, airdrop
                history, Runestone count. The second holds every counted UTXO, by wallet.
              </P>

              <Sub>Who the snapshot found</Sub>
              <Table
                head={["Group", "Wallets"]}
                rows={[
                  ["Received the airdrop and still hold", "26,943"],
                  ["Never received the airdrop, bought on the market", "58,875"],
                  ["Hold a Runestone", "29,011"],
                  ["Hold a Runestone and received the airdrop", "24,942"],
                  ["Never sold a single coin of their airdrop", "19,279"],
                  ["Never sold, and still hold their Runestone", "18,633"],
                ]}
              />
              <P>
                Those last 18,633 received DOG when it was given away, held every coin of it, and
                kept the Runestone that brought it to them. On chain, that is the longest patience
                the data can show.
              </P>
              <Sub>Every wallet has a tier</Sub>
              <P className="mt-3">
                Every wallet in the snapshot sits on the same ladder of thirteen tiers, whether or
                not it ever received the airdrop. The ladder measures what a wallet did with its
                $DOG from the day it first acquired it: the first acquisition is the starting point
                and the balance at block 966,670 is the result. For a wallet that received the
                original airdrop, the starting point is the airdrop itself, measured exactly as the
                airdrop page always has. A wallet that bought on the open market and showed the
                same conviction lands in the same tier.
              </P>
              <Table
                head={["Tier", "From the first acquisition", "Wallets"]}
                rows={[
                  ["Satoshi Visionary", "+1,000% or more", "1,908"],
                  ["BTC Maximalist", "+500% to +1,000%", "673"],
                  ["Rune Master", "+200% to +500%", "986"],
                  ["Ordinal Believer", "+50% to +200%", "1,550"],
                  ["DOG Supporter", "above 0% and below +50%", "2,614"],
                  ["Diamond Paws", "holds exactly its first acquisition", "21,423"],
                  ["$DOG Soldier", "never sold, below one airdrop allocation", "45,999"],
                  ["HODL Hero", "90% or more retained", "564"],
                  ["Steady Holder", "75% to 90% retained", "691"],
                  ["Profit Taker", "50% to 75% retained", "1,524"],
                  ["Early Exit", "25% to 50% retained", "1,466"],
                  ["Panic Seller", "10% to 25% retained", "1,372"],
                  ["Paper Hands", "less than 10% retained", "5,015"],
                ]}
              />
              <P>
                Three rules hold the ladder together. To sit in any accumulation tier, or in
                Diamond Paws, a wallet must hold at least one full airdrop allocation, 889,806
                $DOG, at the snapshot: that is where every airdrop wallet started, so the bar is the
                same for everyone. A wallet whose first acquisition was below 10,000 $DOG does not
                climb the multiplier ladder, however much it grew, and counts as a DOG Supporter.
                The six selling tiers measure what was sold, so they carry no minimum.
              </P>
              <P>
                Receiving the airdrop earns the Original Airdrop Receiver badge (26,943 wallets). A
                wallet that held a Runestone at the snapshot gets the stone planted in the front
                garden of its lot (29,011 wallets). Neither one changes a tier, a lot size or an
                address. Companies, known by a public label or by the institutional behavior
                measured in section 4, are not on the ladder: 33 were found at the snapshot, and 32
                of them have their own address inside Satoshi Plaza (section 5). The 33rd, Merlin
                Chain, held 1 $DOG at the block and receives a headstone like any wallet below the
                line of section 3. For 158 wallets the chain record
                of the first acquisition is incomplete, so the starting point is the oldest coin
                each one still held at the snapshot.
              </P>
            </Section>

            {/* ═══════════════════════════ 3 ═══════════════════════════ */}
            <Section id="how-land-follows-the-coins" n="3" title="How land follows the coins">
              <P className="mt-0">Lot area grows with the square root of a wallet&apos;s $DOG balance, between a floor and a cap:</P>
              <DataBlock>
                <Row label="area" value="clamp( 0.986443 x sqrt(DOG), 24 m2, 40,000 m2 )" />
                <Row label="curve target" value="46.66 km2" note="(the sum over every wallet that receives a lot, companies under the raised cap of section 5)" />
                <Row label="ground in the registry" value="58.53 km2" note="(what the 70,016 lots actually hold, below)" />
              </DataBlock>
              <P>
                Square root is the whole point. Doubling a balance does not double the land, it
                multiplies it by 1.41. A city where land grew in a straight line with money would be
                owned by six wallets.
              </P>
              <Table
                head={["A wallet holding", "Receives a lot of"]}
                rows={[
                  ["1,000 $DOG", "31 m2"],
                  ["20,000 $DOG", "140 m2"],
                  ["101,779 $DOG (the median holder)", "315 m2"],
                  ["889,806 $DOG (one full airdrop allocation)", "931 m2"],
                  ["10,000,000 $DOG", "3,119 m2"],
                  ["1,644,000,000 $DOG and above", "40,000 m2 (the residential cap)"],
                ]}
              />
              <P>
                Six wallets reach that ceiling, and all six are companies: they sit in the Financial
                District inside Satoshi Plaza, where section 5 raises the ceiling to 150,000 m2.
              </P>
              <P>The number that answers the whale question before it is asked:</P>
              <DataBlock>
                <Row label="Top 20 wallets, share of supply" value="33.02%" />
                <Row label="Top 20 wallets, share of land" value="1.36%" />
              </DataBlock>
              <P>
                The largest wallet on the chain holds 56 times more $DOG than the twentieth largest,
                and receives 6.9 times the land, both of them companies in Satoshi Plaza under the
                raised cap. That is the square root curve at work: it rewards size without letting
                size erase everyone smaller.
              </P>

              <Sub>What the ground actually delivers</Sub>
              <P className="mt-3">
                The curve is the target. The ground is drawn in rows and blocks, and a row rarely
                ends exactly where its last lot does: the ground left at the end of a row is shared
                equally among the lots of that row, and never handed to a wallet from further down
                the ladder. Near the water the same rule covers the scraps of ground left between
                the front row and the blocks behind it: each scrap was added to the lot that touches
                it, 192 lots in all, none of them past twice the size it had, and the dead-end lanes
                that served no lot were removed. Around the second lake a shore road now closes the loop, and the 19 lots that stood on its edge were moved to the band just outside it: same wallets, same tier, same area. Lots that face the water run to the water line, and on the Spit a lot
                runs from the perimeter avenue to the beach, so eight lots there pass the 40,000 m2
                residential cap: the cap limits the target, not the ground a waterfront lot reaches.
                Measured on the registry ({ENTREGA.medidaEm}), the median lot holds{" "}
                {ENTREGA.mediana} times its target, and only {ENTREGA.abaixoDe095} lot holds less
                than 0.95 of it, a company lot in Satoshi Plaza. Your
                deed states the area the registry holds, and that area, not the target, is what the
                fingerprint seals and what this site answers when you look your wallet up.
              </P>

              <Sub>Below the smallest lot: the cemetery</Sub>
              <P className="mt-3">
                The floor of that curve is not decoration. At 24 m2 a lot is still ground a person
                can stand on. Below it the curve hands out tiles, not land, and the smallest of them
                would not fit the 1.70 m figure the city is drawn around. So the floor sets a cut,
                and the cut is derived, never chosen: 591.95 $DOG is the balance a lot that size
                takes on the published curve.
              </P>
              <DataBlock>
                <Row label="smallest lot the city builds" value="24 m2" />
                <Row label="balance a lot that size takes" value="591.95 $DOG" note="(0.986443 x sqrt(591.95) = 24)" indent />
                <Row label="wallets below the line" value="15,802" note="(18.4% of the 85,818)" />
                <Row label="their combined share of supply" value="0.0019%" indent />
                <Row label="wallets that receive a lot" value="70,016" note="(69,984 in the neighborhoods, 32 companies in Satoshi Plaza)" />
              </DataBlock>
              <P>
                A wallet below the line receives a marble headstone in the City Cemetery, an open
                field cemetery in the American pattern: identical stones, aligned rows, constant
                spacing. It is a field, not a wall of niches and not a crypt. It stands just
                outside the perimeter avenue, facing Ring 2, the ring its wallets can come back
                to, on the city&apos;s main axis opposite the mouth of the bay: 540 by 178 m at
                bearing 231.25, about 7 km from Satoshi Plaza. A 790 m cypress avenue leads to
                its gate from the arterial ring, across Ring 2 and under the perimeter avenue.
                The stones face the city in balance order, so the wallet closest to the line
                stands in the first row by the gate, and each stone carries its number, its
                address and its balance at the block.
              </P>
              <P>
                The headstone is a right to mint a lot later, not a closed door. A wallet that holds
                above the line again, takes the same 10,000 $DOG building licence any other wallet
                takes in order to build, and mints the deed, receives land in Ring 2, the expansion
                ring, at a future block that has not been announced yet. Until then Ring 2 is a forest,
                the city&apos;s timber reserve. Ring 1 froze at the snapshot and nobody moves into it
                afterward.
              </P>
              <P>
                Those 15,802 addresses do not leave the record. Every headstone has a fixed number
                and position in the registry, and the cemetery goes into the registry&apos;s merkle
                root next to the lots, under the same single fingerprint that seals the final list. Deleting 15,802 addresses in silence would break the public
                audit, and the audit is what makes the map worth anything.
              </P>
            </Section>

            {/* ═══════════════════════════ 4 ═══════════════════════════ */}
            <Section id="person-from-a-service" n="4" title="How we tell a person from a service">
              <P className="mt-0">
                This is the part of the project most worth explaining slowly, because it is where
                the city almost got it wrong, and the record of getting it wrong is what makes the
                final answer trustworthy.
              </P>

              <Sub>Where this ruler came from</Sub>
              <P className="mt-3">
                The project&apos;s first version of this system only classified wallets that had
                received the original $DOG airdrop. A wallet that never received the airdrop, no
                matter how much it accumulated by buying on the open market, carried no tier and had
                no path to a strong position in the city, however hard it tried.
              </P>
              <P>
                A member of the community, the user @R_irion66036 on X, pointed this out publicly,
                in this post:{" "}
                <ExtLink href="https://x.com/r_irion66036/status/2098835847101477099">
                  https://x.com/r_irion66036/status/2098835847101477099
                </ExtLink>
              </P>
              <P>
                That criticism was correct, and it changed the project. The ruler was rebuilt to
                order all 85,818 wallets in the snapshot by measured on-chain accumulation,
                independent of whether a wallet ever received the airdrop. Location is set by
                history, not by money: no contribution and no draw moves a wallet, and each lot is
                reserved for the wallet that earned it until the claim window closes (section 7).
                That is the whole point of the city, a record of who was here. But arriving today shuts nobody out.
                Every $DOG wallet already holds a lot from its own on-chain history and can build on
                the land it already owns. The Founders are the 138 wallets that funded the city up to
                block 972,336, and that list is closed (section 6).
              </P>
              <P>
                The airdrop itself did not disappear from the picture. It became the Original
                Airdrop Receiver badge: every wallet that received the original airdrop carries this
                mark permanently, on the record as part of the first community. The badge is
                identity and legacy, never land and never a return: it pays out nothing, it never
                changes lot size, and since 28 September 2026 it no longer decides a tier or an
                address either.
              </P>
              <P>
                The address follows the tier from section 2, the same ladder for every wallet. The
                tier chooses the district, and the DOG-time ruler described below orders the wallets
                inside it. The waterfronts are finite, so they go to the top of the ladder in this
                order: first the Spit, the causeway that closes the bay, facing the water on both
                sides (592 lots); then the Bay Shore on the opposite margin, its beach row and its
                two peninsulas; then the canal fronts and the front row that circles the great
                lake; then the rows behind the Bay Shore, the lake and the canals; and then the
                body of the city, from Satoshi Plaza outward. Each tier closes its own rows before
                the next one starts, so a smaller lot from further down the ladder never fills a
                gap left inside a higher tier&apos;s district. Companies are not on the ladder and
                have their own address inside Satoshi Plaza (section 5).
              </P>
              <P>
                Ring 1 ends in a park, a green belt about half a kilometre wide that wraps the last
                row of lots. Past it, still inside the perimeter avenue, lies Ring 2. Today it is a
                forest, the city&apos;s timber reserve, and it is still the expansion ring of section 3:
                it opens at a future block and holds no lot from this snapshot.
              </P>

              <Sub>Why the problem exists</Sub>
              <P className="mt-3">
                The rebuilt ruler needed to be a single measure that could order every wallet: how
                much a wallet accumulated, and for how long it held. Call it DOG-time: for every
                coin a wallet holds, multiply its amount by its age in days, and add it all up. One
                number, the same question for everyone, no need to know whether a wallet received
                the airdrop, bought on the market, or both.
              </P>
              <P>
                The first time that ruler was run in full, half of its own top ranks were not
                people. Some wallets held tens of thousands of deposits, one per transaction, every
                single day for the project&apos;s entire history. Others had received deposits from
                nearly a thousand different addresses. A ruler built to reward patient accumulation
                was, at the very top, rewarding infrastructure: exchange wallets, bridges, and
                addresses the project itself uses to distribute funds.
              </P>

              <Sub>Why it is hard</Sub>
              <P className="mt-3">
                The obvious fix, exclude anything that looks like a business, runs into a structural
                wall: <strong className="text-snow">custody consolidates</strong>. An
                exchange&apos;s wallet does not receive from the public. It receives from the
                exchange&apos;s own internal transfers, which have already gathered everything
                together. That gives it few counterparties, old coin age, and little turnover per
                address, exactly the signature the ruler was designed to reward. In the one sense
                that matters most to a ruler built on patience, a service&apos;s wallet looks better
                than a person&apos;s. Nothing about the shape of the coins on chain says &quot;this
                is a business.&quot; The information that a wallet belongs to a company lives in a
                label, not in its transaction history.
              </P>

              <Sub>The metrics we tested and rejected</Sub>
              <P className="mt-3">
                Every one of these was measured against the real wallet population, not judged by
                eye. Each line is the number that killed it.
              </P>
              <NumberedList
                items={[
                  {
                    lead: "Counting deposits or UTXOs.",
                    text: "One wallet had 195 separate deposits and zero signed transactions in its entire history: it bought, repeatedly, and never once proved it controlled the coins by spending them. Counting deposits measures buying, not conviction.",
                  },
                  {
                    lead: "Buying whole airdrop allocations",
                    text: "(a wallet's deposits arriving in exact multiples of 889,806 $DOG, the size of one airdrop allocation). 68 wallets bought ten or more whole allocations and mostly never sold. Worse: five of those wallets received the deposits as the airdrop payout of their own Runestones (holding 38, 16, 13, 14, and 24 stones). A filter meant to catch accumulation would have punished exactly the holders the project promises to reward.",
                  },
                  {
                    lead: "A repeated, identical deposit value.",
                    text: "This only finds the market's own standard lot size: 88,980.60 $DOG, one tenth of an airdrop allocation, shows up in hundreds of perfectly ordinary wallets.",
                  },
                  {
                    lead: "Signatures per day of the wallet's active window.",
                    text: "A cutoff of one signature per day catches 20,871 wallets, a quarter of the entire city.",
                  },
                  {
                    lead: "Turnover",
                    text: "(signatures divided by remaining UTXOs). This catches holders who are consolidating, not cashing out: one wallet held 68 exact airdrop allocations inside a single UTXO and had signed 106 times just to merge them into it. The denominator collapses to one and the ratio explodes, flagging patience as suspicious.",
                  },
                  {
                    lead: "Distinct payers, counted only from the surviving UTXO",
                    text: "(the coins still held at the snapshot). This measure is nearly identical, mathematically, to counting UTXOs (a correlation of 0.9995 across 413 of the top 500 wallets). It rewards a wallet that sweeps its coins into one output, because sweeping erases the wallet's own deposit history, and it punishes a wallet that simply keeps everything it was ever sent.",
                  },
                  {
                    lead: "Distinct payers, counted from a wallet's complete history.",
                    text: "A known exchange address showed 763 distinct payers across 1,334 transactions, which briefly looked like a real line to draw. It was not: a confirmed retail wallet showed 633 distinct payers too, because it had bought 129 whole airdrop allocations from 633 different people and never sold a single coin. It measured right alongside the exchange. A cutoff proposed from a small sample would have wrongly flagged several confirmed people and retail wallets along with it.",
                  },
                ]}
              />

              <Sub>What works, and why</Sub>
              <P className="mt-3">
                The instrument that survived is not one rule but three, plus a hard exit condition,
                and each targets a different shape of custody.
              </P>
              <Signal title="Circadian rhythm">
                A service operates continuously; a person sleeps. Measuring the concentration of a
                wallet&apos;s deposit times around the clock (a statistical test on the hour of day,
                in UTC, each deposit arrived) separates the two: a person&apos;s deposits cluster
                around the hours they are awake, a service&apos;s do not cluster at all.
                <DataBlock>
                  <Row label="rule" value="100 or more deposits, AND a concentration score below 0.15" />
                </DataBlock>
                <span className="block mt-3">
                  The threshold has to scale with how many deposits a wallet has, because a small
                  sample looks randomly clustered by chance alone. Tested against the full
                  population of comparable wallets, the rule caught 3 out of 71 candidates, and all
                  3 had signed 300 or more transactions each: a service hiding inside what looked
                  like a control group. Zero honest wallets were wrongly caught.
                </span>
              </Signal>
              <Signal title="The 889,806 package">
                A marketplace trades in whole airdrop allocations or exact fractions of one; an
                exchange moves any amount at all, set by whatever a customer chooses to send. Every
                verified exchange address shows close to zero deposits landing on a package
                boundary. Across the whole city, 27.5% of wallets are wallets where every single
                deposit landed on a package boundary, and 67.4% are wallets where none did. The
                number sits squarely at one of two ends: it is either a retail signature or it is
                not.
              </Signal>
              <Signal title="Overlap between who pays and who gets paid">
                A custodian or a bridge address tends to return funds to close to the same address
                that deposited them, because that is what custody and bridging mean. An exchange
                almost never does: a customer deposits to one address and withdraws to another.
                Measured across the clearest three reference points available: a confirmed person
                showed 0% overlap, a confirmed exchange showed 2%, and an independently confirmed
                cross-chain bridge address showed 63%, consistent with a bridge&apos;s normal
                behavior of partial redemption (some coins migrate across and stay, some come
                back). This is the one test that proves custody by mechanism rather than by
                threshold.
              </Signal>
              <Signal title="A marketplace-fee check, used only to confirm a person, never to exclude a service">
                Confirmed retail wallets pay a marketplace fee on 86 to 100% of their purchases. It
                cannot exclude a service on its own, because some professional trading activity also
                runs through the same marketplace.
              </Signal>

              <Sub>How we calibrated against outside truth</Sub>
              <P className="mt-3">
                The strongest evidence available anywhere in the project is a wallet whose owner
                asked to be verified and paid to prove it: those addresses live in the project&apos;s
                verified-address list, separate from the labels the project deduces on its own from
                chain data. Three such verified exchange hot wallets, Gate.io, MEXC, and Bitget, sat
                at the very top of the raw accumulation ruler. Reaching the conclusion &quot;this is
                a service&quot; for all three, using only blind measurement (circadian rhythm,
                distinct destinations, volume) before ever looking at which address belonged to
                which company, is what validated the instrument. That gives confidence in what the
                same instrument says where no label exists yet.
              </P>
              <P>
                The DOG-to-Stacks bridge, an address the founder confirmed directly, measured at 63%
                overlap between depositors and recipients, exactly the bridge signature described
                above: some transfers show a full round trip, most show partial redemption
                consistent with migrating funds across chains and holding them there.
              </P>

              <Sub>What the ruler does not reach, honestly</Sub>
              <P className="mt-3">
                The ruler only has enough signal to classify where the money actually concentrates.
                It cannot classify the whole city, and it does not try to.
              </P>
              <DataBlock>
                <Row label="circadian rhythm signal (100+ deposits)" value="120 wallets" note="0.14% · concentrate 28% of supply" />
                <Row label="overlap signal (20+ deposits)" value="1,170" note="1.36%" />
                <Row label="any shape signal at all (10+ deposits)" value="3,353" note="3.91% · concentrate 52% of supply" />
                <Row label="too few deposits to read (under 10)" value="82,465" note="96.09%" />
                <Row label="of those, never sent DOG at all" value="58,695" note="excluded by rule, see below" indent />
                <Row label="genuinely no signal either way" value="23,770" note="27.70%" indent />
              </DataBlock>
              <P>
                In the top 500 wallets specifically, 57% have 10 or more deposits, 38% have 20 or
                more, and 10% have 100 or more: the signal is concentrated exactly where it matters,
                at the top of the city.
              </P>

              <Sub>The rule that protects everyone else</Sub>
              <P className="mt-3">
                A wallet only ever carries the institutional tag if it has sent $DOG at least once,
                in addition to matching one of the signals above. This is not a technicality: the
                right of appeal described in section 5 only works for a wallet that notices it was
                tagged and pushes back. A wallet that received the airdrop and never touched it
                again cannot appeal, so it must never be exposed to a tag in the first place. That
                single rule protects 58,695 wallets, 68% of the entire city, that have never signed
                a transaction of any kind.
              </P>
              <P>
                Applied once, on the top 500 wallets, the current rule flagged 21 wallets holding
                13,660,491,106 $DOG (13.66% of the supply). Eight of the 21 sit in the top 10,
                fifteen in the top 60. Thirteen of the 21 were caught by only one of the four
                signals and carry no independent label: those are the fragile calls, and the ones
                most likely to be appealed.
              </P>
            </Section>

            {/* ═══════════════════════════ 5 ═══════════════════════════ */}
            <Section id="financial-district" n="5" title="The Financial District">
              <Sub>What it is and why it exists</Sub>
              <P className="mt-3">
                A wallet&apos;s position in the residential city is earned by patient personal
                accumulation. An exchange, a bridge, or a trading desk never competed on that axis
                in the first place, and placing one at the back of the line for holding the coins
                its own customers sent it is not neutrality, it is punishing the entities that
                brought the project attention and liquidity. The Financial District exists to give
                institutions their own address, sized by what they hold, without asking the
                residential ruler to bend around them.
              </P>

              <Sub>A privilege, not a punishment</Sub>
              <P className="mt-3">
                Moving a wallet with institutional behavior into the Financial District is not a
                penalty. It is the arrangement that leaves both sides better off, and both sides
                need to be argued, because the point is that nobody loses.
              </P>
              <P>
                For the institution, it is a privilege. It receives an address in the city&apos;s
                commercial center, where visibility is worth something, instead of disappearing into
                the middle of a residential line that measures a quality it never competed for in
                the first place. An exchange that brought $DOG a listing and press attention earns a
                storefront, not a punishment.
              </P>
              <P>
                For everyone else, it is also a gain. Residential lots go to the wallets that
                actually live in those neighborhoods, and no person loses ground to an address that
                is holding coins on behalf of other people.
              </P>
              <P>
                The residential ruler measures personal accumulation, and an institution never
                competed on that axis to begin with. Taking it out of that line is not removing it
                from the city, it is placing it where what it does is exactly what counts. The right
                of appeal for this tag, documented later in this section, still stands either way: a
                wallet flagged by mistake, whose owner states the wallet is personal, trades it for
                a lot of the same standing drawn from the project&apos;s reserve.
              </P>

              <Sub>Where it is</Sub>
              <P className="mt-3">
                The Financial District sits inside Satoshi Plaza, the city&apos;s central precinct
                (everything within 1,420 meters of the center, 6.33 km2 total), rather than in a
                ring further out. The plaza was already larger than its current civic program
                needed, and placing the district there gives it the most prominent address in the
                city without taking a single lot away from the residential fabric.
              </P>
              <DataBlock>
                <Row label="Satoshi Plaza" value="6.33 km2" />
                <Row label="Plaza Lake" value="2.63 km2" indent />
                <Row label="dry land in the ring, outside the precinct wall" value="1.2 km2" indent />
                <Row label="Financial District, as generated (21 lots)" value="0.40 km2" note="(403,911 m2)" indent />
              </DataBlock>
              <P>
                An earlier version of this page split the plaza into 30% district, 15% project
                reserve and 55% civic core. That split counted dry land the plaza does not have:
                the Plaza Lake takes 2.63 of the 3.79 km2 of the ring. The measured need turned out
                far smaller than the estimate and fits three times over in the dry land that
                remains, without touching the water. The largest company lot, 104,004 m2, reaches
                69% of the raised cap.
              </P>
              <P>
                Since 28 September 2026 the rule is wider: every company goes here, whether it is
                known by a public label (an exchange, a marketplace, a bridge, a desk, a treasury) or
                by the institutional behavior measured in section 4. That is 33 wallets at the
                snapshot, 32 of them with a lot here: Merlin Chain held 1 $DOG at the block and has a
                headstone instead. None of them competes with a person for a residential lot, and
                none of them sits outside the plaza.
              </P>

              <Sub>How land is sized inside the district</Sub>
              <P className="mt-3">
                The district uses the same square-root curve as the rest of the city, with its
                ceiling raised from 40,000 m2 to 150,000 m2. The residential cap of 40,000 m2 would
                tie the four largest institutions at the same maximum size, which erases exactly the
                size difference a financial district is supposed to show. Under the raised cap the
                curve still holds, and the district is its own proof: its largest wallet holds
                14,552 times the balance of its smallest, 12,948,142,549 $DOG against 889,806, and
                receives 38.6 times the land, 104,004 m2 against 2,691. Measured against the
                closed snapshot, the 32 companies with a lot hold 30.27% of the supply and take
                600,476 m2 in total, or 0.60 km2, with the largest reaching 104,004 m2, about two
                thirds of the raised ceiling. The district is built and the whole of it fits with
                room to spare in the dry ring between the precinct wall and the Plaza Lake.
              </P>
              <P>
                $DOG is listed on 20 exchanges today (source: CoinGecko, 13 September 2026), 14
                custodial and 6 on-chain. The project has confirmed the deposit address of 5 of the
                14 custodial exchanges so far.
              </P>

              <Sub>How you enter</Sub>
              <P className="mt-3">
                Two doors, and it matters which is which. The preferred door is partnership: the
                exchange or institution comes to the project, proves who it is, and the two enter an
                agreement. Nothing about that has changed and it is still how we want this to work.
                <br /><br />
                The second door is the one that is actually open today, and the page has to say so.
                At the snapshot the project ran the person-versus-service ruler of section 4 over
                the largest wallets and marked 21 of them as institutional. Those 21 were placed in
                the Financial District by that measurement, not by a handshake, because the city had
                to be generated and every wallet had to land somewhere. Any wallet marked this way
                has the right of appeal described below, and a successful appeal moves it to a
                residential lot of the same standard from the reserve. An exchange that has not
                reached out and was not marked is not placed there by deduction. A wallet that
                carries a public label as a company is placed there by that label.
              </P>

              <Sub>The right of appeal</Sub>
              <P className="mt-3">
                Not every institutional wallet will have come forward for a partnership by the time
                the city goes live, and the measurement in section 4 exists precisely to catch the
                ones that have not, without silently mislabeling anyone. Any wallet automatically
                tagged as institutional keeps a right of appeal: its owner can state that the wallet
                is personal and trade it for a lot of the same standing drawn from the project&apos;s
                own reserve, no different in size or quality from the one it gave up.
              </P>
              <P>
                That right only works because the project holds a standing reserve everywhere it
                might be needed. The project keeps 1% of the lots in every neighborhood of the city,
                the Spit included, scattered throughout each one rather than gathered into a single
                block, so that a
                lot of comparable standing is always available near wherever an appeal happens to
                land. The measurement in section 4 flagged 21 wallets, and the reserve covers every
                possible appeal many times over.
              </P>
              <P>
                It was 15% while the project still thought it had land to spare, then 2%, and now 1%.
                The reason it keeps shrinking is worth stating plainly, because it is the same reason
                every time: every point of reserve costs a point of area for everyone else. The large
                land bank the project wants for itself belongs in the expansion ring, not in the
                middle of Ring 1, and the reserve inside the neighborhoods exists for one job only,
                which is to back the right of appeal.
              </P>
            </Section>

            {/* ═══════════════════════════ 6 ═══════════════════════════ */}
            <Section id="founders-program" n="6" title="The Founders Program">
              <P className="mt-0">
                Founders are a separate track from the residential city: a way to fund and unlock
                the city&apos;s construction, layered on top of a wallet&apos;s own lot from section
                3, never a substitute for it. A wallet&apos;s Original Airdrop Receiver badge, tier, and lot never
                change because of anything in this section.
              </P>

              {/* ⚠️ O ENDEREÇO PUBLICADO AQUI DE PROPÓSITO, e este comentário é o motivo.
                  Ele é uma SEGUNDA FONTE DE VERDADE, fora da tela que recebe dinheiro. Se a
                  landing for comprometida por script injetado ou por extensão de navegador, a
                  pessoa tem onde conferir antes de pagar. Trocar o endereço exige trocar AQUI,
                  em `dogcity-data.ts` e na segunda declaração dentro do modal de pagamento. */}
              <Sub>The construction fund address</Sub>
              <P className="mt-0">
                These are the only addresses the construction fund uses. They are published here
                on purpose, away from the screen that takes the payment, so that anyone can check
                what a payment screen shows before sending anything. If an address on any page
                does not match one of these, do not send, and tell us.
              </P>
              <DataBlock>
                <Row label="$DOG" value="bc1pxk7aw9ug55jkkz02z7ayhlkxxq92ya0ctegcwm5j8jumgaavjlkqdylk2p" />
                <Row label="BITCOIN" value="bc1qkq43gqyr7gjzj0mxz0v7e0nzs3cm59g9jspc63" />
              </DataBlock>
              <P>
                The strongest check is not this page either: a connected wallet shows the
                destination in its own confirmation screen, which no script on our site can
                change. Prefer that path.
              </P>

              <Sub>What a Founder is</Sub>
              <P className="mt-3">
                A Founder is any wallet that contributes to the city&apos;s construction fund before
                the fund reaches 10,000,000 $DOG. There is no cap on the number of Founders: what
                closes the door is time, not a seat count. Contributions are counted per wallet and
                add up across several transactions, and a wallet&apos;s Founder number is assigned
                by order of arrival, meaning its first contribution, never by how much it eventually
                gives. Contributing more later never moves the number. Only $DOG put into the fund
                makes a Founder: a licence paid in Bitcoin does not (see Paying a rung, below).
              </P>

              <Sub>Three axes</Sub>
              <P className="mt-3">
                Everything a Founder receives sits under one of three ideas:{" "}
                <strong className="text-snow">Seen</strong>, the building stands on opening day and
                carries a marker only Founders have; <strong className="text-snow">Remembered</strong>,
                the name on the Founders&apos; Monument and the number on the facade; and{" "}
                <strong className="text-snow">First</strong>, mints before the doors open and sits
                inside every test and update before anyone else.
              </P>

              <Sub>The ladder</Sub>
              <P className="mt-3">
                Every rung includes everything in the rung below it. The Founder benefits in this
                ladder belong to wallets that put $DOG into the fund; a rung paid only in Bitcoin
                brings its building licence and item pack and nothing more.
              </P>
              <div className="mt-4 space-y-3 max-w-3xl">
                {[
                  {
                    name: "Citizen",
                    threshold: "any amount",
                    text: "A name on the Founders' Monument in order of arrival, a permanent Founder number never issued again, access to the Founders Club on its island in the city's bay, and one entry in the Founders' draw. There is no building licence below 10,000 $DOG: the recognition is permanent either way, and the order number is the one thing that cannot be obtained later.",
                  },
                  {
                    name: "Personal",
                    threshold: "10,000 $DOG",
                    text: "Adds a one time, permanent building licence, for a residence from the district catalogue; minting first, free, in the Founder phase, so the building stands on day one; early access to the game, to every test and every update; the Founder's light on the building of the lot the Founder holds, visible from above at night; and a base item pack (yard and house number plaque).",
                  },
                  {
                    name: "Commercial",
                    threshold: "50,000 $DOG",
                    text: "Adds the commercial licence: a commercial building, a mixed-use one (a commercial ground floor, homes on the floors above, a penthouse on the top floor) or a residence, on the lot that holds the licence, within the storeys the building code of its district gives that lot (section 8); an extended item pack (leisure ground, garden, lighting); and an orange Cyber $DOG parked on the lot.",
                  },
                  {
                    name: "Patron",
                    threshold: "500,000 $DOG",
                    text: "Adds a DOG MOTORS car of its owner's choice (it replaced naming a street on Dec 4, 2026) and a custom building designed outside the district catalogue, with whatever mix of uses its owner wants. This is the one exception to the rule that every district keeps its own architecture, which is why the privilege stops here: personality lives in the items around a house, not in the house itself. The black Cyber $DOG takes the place of the orange one, and the DOG helicopter is added (section 8).",
                  },
                ].map((r) => (
                  <div key={r.name} className={`border ${HAIR} bg-white/[0.02] px-5 py-4 md:px-6`}>
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="font-display font-bold text-snow text-base md:text-lg">{r.name}</span>
                      <span className="font-mono text-[11px] tracking-[0.1em] text-lava">{r.threshold}</span>
                    </div>
                    <p className="mt-2 text-[13px] md:text-sm text-mist leading-relaxed">{r.text}</p>
                  </div>
                ))}
              </div>
              <P>
                <strong className="text-snow">Moving up.</strong> The payments applied to a lot add
                up, so a lot with Personal pays only the difference to Commercial or Patron. Nobody
                buys two licences for the same lot. Moving up changes what a building is used for,
                never how big it is: its size comes from the lot and the building code of its
                district (section 8).
              </P>

              <Sub>Paying a rung in $DOG or in Bitcoin</Sub>
              <P className="mt-3">
                Personal, Commercial and Patron can be paid in $DOG or in Bitcoin. Four rules
                govern it.
              </P>
              <BulletList
                items={[
                  {
                    lead: "The price stays in $DOG.",
                    text: "A licence is worth 10,000, 50,000 or 500,000 $DOG. In Bitcoin you pay the same value, quoted live from the median of exchange prices: Kraken, Coinbase and Bitstamp for BTC/USD, and Kraken, Gate.io and MEXC for DOG/USD (Gate.io and MEXC price DOG in USDT, counted here as dollars). The quote needs at least two independent exchanges for each pair, and exchanges more than 5% away from the median are left out. If that cannot be met, there is no quote and nothing can be paid in Bitcoin until it can. A quote holds for 15 minutes. A lot that already counts $DOG or Bitcoin toward a licence is quoted only the difference to the rung it is moving to, and a lot that already holds a rung is not quoted for it.",
                  },
                  {
                    lead: "Bitcoin does not count toward the 10,000,000 $DOG.",
                    text: "The fund counter, Block B and everything that opens the mint (section 7) are measured in $DOG only. A payment in Bitcoin never moves them, whatever its size.",
                  },
                  {
                    lead: "Bitcoin buys the licence, not Founder status.",
                    text: "A rung paid in Bitcoin gives the building licence of that rung, with the privileges that come with it, and the item pack of that rung. Nothing else. The Founder number, the Founders' Monument, the Founders Club, the Founders' draw, minting first and free in the Founder phase, the Founder's light and early access to the game are for wallets that put $DOG into the construction fund. A wallet that only paid in Bitcoin is not a Founder.",
                  },
                  {
                    lead: "One wallet, both coins.",
                    text: "A licence payment is credited to the wallet that pays and applied to the lot that wallet holds. A wallet that holds more than one lot chooses the lot. When one payment is sent from both accounts of the same wallet, the part from the account that holds no lot goes to the lot that took the other part. A credit with no lot waits for one. For the licence rung of a lot, the $DOG and the Bitcoin applied to it add up. The Founder benefits do not: they depend on the $DOG in the fund alone, so a wallet with $DOG in the fund and Bitcoin on top is a Founder and takes its licence at the combined rung. The quote ties the address that pays to the ordinals address of the same wallet, so the Bitcoin is credited to the wallet that asked for it. It is counted at its $DOG value from the locked quote when the network saw the payment before the 15 minutes ended and it covers the quoted amount; a payment seen after that is counted at the median price at the block that confirmed it. Credit comes after 6 confirmations. A payment that cannot be tied to a quote, or priced from enough exchanges, is held for a manual check and never becomes a licence on its own. Pay from the wallet you asked the quote with.",
                  },
                ]}
              />

              <Sub>The Founders&apos; draw</Sub>
              <P className="mt-3">
                One draw, among the 138 Founders on the list inscribed at block 972,336, live inside
                The Sphere on Sunday, December 7, 2026 at 10 PM ET. Prizes, in the order they are drawn:
                a DOG MOTORS supercar of the winner&apos;s choice, delivered to their garage in the game; a custom building, the
                Patron privilege granted to a winner at any rung; a black Cyber $DOG, the Patron car,
                granted to a winner at any rung; and a Runestone, offered by Vincent of Cryptolution
                and given away once. One prize per wallet. The seed is the hash of a Bitcoin block announced before the
                draw: round i takes sha256(block hash + &quot;:&quot; + i) modulo the Founders still in the
                draw, so anyone can repeat it with the public script. No lot is ever drawn: where a
                wallet lives is decided by its Bitcoin history at block 966,670, never by a
                contribution. Only a lot its owner leaves unclaimed goes on sale (section 7). Updated before the
                draw was announced: the DOG MOTORS supercar replaces the street name listed in an earlier version.
              </P>

              <Sub>Soulbound versus transferable</Sub>
              <P className="mt-3">
                Founder and achievement items are soulbound: they prove something a wallet did, and
                that proof cannot be bought. Catalogue items, bought from the store, are
                transferable: they are taste, so they can trade. The split gives the city a real
                item market without turning merit into merchandise. The lot deed is transferable
                too: it is land, and once minted it can change hands (section 7).
              </P>
              <P>
                Licence items (the house, its vehicles, the hunting rifle, the boat) belong to the
                lot and move with the deed. Founder status and the Original Airdrop Receiver badge
                belong to the wallet and never move. The Founder&apos;s light shines on the building
                of the lot the Founder holds.
              </P>

              <Sub>What a Founder is not</Sub>
              <P className="mt-3">
                Not equity, not an investment, not a yield. DogCity launches no new token: no
                staking, no APY, no emissions, no parallel economy. Everything runs on $DOG, which
                already exists on Bitcoin and is already distributed. Being a Founder never moves a
                wallet&apos;s own lot, and it never moves anyone else&apos;s either.
              </P>
            </Section>

            {/* ═══════════════════════════ 7 ═══════════════════════════ */}
            {/* O MINT (decisões do fundador de 17/10/2026; fonte: plano/ROADMAP_MINT.md do dogcity-mundo). Números de
                bloco relativos a B, o bloco em que o fundo bate 10M. Nada aqui foi inscrito. */}
            <Section id="the-mint" n="7" title="How the mint works">
              <P className="mt-0">
                Every lot in the registry becomes an Ordinal on Bitcoin L1: a deed, inscribed as a
                child of the City Charter, the map that parents the whole city. The deed draws the lot
                as a surveyor&apos;s plat, with its corners, its area and the Merkle proof that ties it
                to the registry. It carries no owner data.
              </P>

              <Sub>When it opens</Sub>
              <P className="mt-3">
                The mint is triggered by the construction fund, not by a date. Call B the block in
                which the fund reaches 10,000,000 $DOG. Every phase is counted in blocks from B (144
                blocks is about one day), and the calendar is inscribed on chain once B is known.
                Only $DOG counts toward the 10,000,000: a licence paid in Bitcoin (section 6) does
                not move B, and it does not make its wallet a Founder, so it carries no place in
                the Founder phase.
              </P>
              <BulletList
                items={[
                  {
                    lead: "Closed, B to B+288 (about 48 hours).",
                    text: "Nobody mints. The Founder list is cut at block B, every contribution confirmed up to and including that block. Once B has six confirmations, the mint calendar and the root of the Founder list are inscribed as children of the City Charter, and the list is published with them, before the Founder phase opens at B+288. For this mint, B was block 972,336: the calendar was inscribed at block 972,421 and the Founder root at block 972,422.",
                  },
                  {
                    lead: "Founder, B+288 to B+720 (about 3 days).",
                    text: "Every Founder mints the lot their wallet holds in the registry, free: only the Bitcoin network fee and the 546 sats that carry the inscription. A Founder who has not minted yet keeps that right, free, until the end of the Whitelist phase.",
                  },
                  {
                    lead: "Whitelist, B+720 to B+3,744 (about 21 days).",
                    text: "Every wallet with a lot in the registry mints its own lot at half the price that lot will have in the Public phase, from US$1, plus the network fee and postage.",
                  },
                  {
                    lead: "Partners, B+3,744 to B+4,032 (about 48 hours).",
                    text: "Holders of partner collections mint any unclaimed lot at the midpoint between its Whitelist and Public price, from US$1.50. In the same window, a Founder whose wallet has no lot, and who contributed more than 592.22 $DOG, picks an unclaimed lot: free up to a US$10 lot at that price, paying only the difference above that.",
                  },
                  {
                    lead: "Public, from B+4,032 until every lot is minted.",
                    text: "Anyone mints any unclaimed lot at its price on the lot ruler below, from US$2 to about US$200, in the order payments confirm, up to 10 lots per wallet every 144 blocks.",
                  },
                ]}
              />

              <Sub>How a lot is priced</Sub>
              <P className="mt-3">
                Every lot has its own price, set by two things printed on its deed: its location and its
                area. The location class is the tier the lot got at block 966,670, when the city was laid
                out: a better class pays more, and a bigger lot pays more, though not in the same
                proportion as its area.
              </P>
              <p className={`mt-4 border ${HAIR} px-4 py-3 font-mono text-[12px] md:text-[13px] text-snow max-w-3xl leading-relaxed`}>
                price (US$) = 10 × 1.2<sup>(6 − tier)</sup> × √(area ÷ 1,041 m²), rounded to the dollar, never below US$2
              </p>
              <P>
                The anchor is a typical Diamond Paws lot, tier 6 and 1,041 m², at US$10. Each tier up
                multiplies the price by 1.2, and doubling the area multiplies it by 1.41. Across the
                city that puts lots between US$2 and about US$200: a typical DOG Soldier lot costs
                US$3 and a typical Satoshi Visionary lot US$43. The price of every lot is fixed in a
                list sealed with the city, and the mint charges from that list.
              </P>
              <P>
                That is the Public price. In the Whitelist the owner pays half: the same ruler with a
                US$5 anchor and a US$1 floor, so a lot costs from US$1 up to about US$100 there.
                Holders of partner collections pay the midpoint between the two, in half dollars, from
                US$1.50 up to about US$150. Founders still mint their own lot free.
              </P>
              <Table
                head={["Tier · Public price", "250 m²", "1,041 m²", "5,000 m²", "25,000 m²"]}
                rows={[
                  [<span key="t" className="whitespace-nowrap">1 · Satoshi Visionary</span>, "US$12", "US$25", "US$55", "US$122"],
                  [<span key="t" className="whitespace-nowrap">2 · BTC Maximalist</span>, "US$10", "US$21", "US$45", "US$102"],
                  [<span key="t" className="whitespace-nowrap">3 · Rune Master</span>, "US$8", "US$17", "US$38", "US$85"],
                  [<span key="t" className="whitespace-nowrap">4 · Ordinal Believer</span>, "US$7", "US$14", "US$32", "US$71"],
                  [<span key="t" className="whitespace-nowrap">5 · DOG Legend</span>, "US$6", "US$12", "US$26", "US$59"],
                  [<span key="t" className="whitespace-nowrap">6 · Diamond Paws</span>, "US$5", "US$10", "US$22", "US$49"],
                  [<span key="t" className="whitespace-nowrap">7 · DOG Soldier</span>, "US$4", "US$8", "US$18", "US$41"],
                  [<span key="t" className="whitespace-nowrap">8 · HODL Hero</span>, "US$3", "US$7", "US$15", "US$34"],
                  [<span key="t" className="whitespace-nowrap">9 · Steady Holder</span>, "US$3", "US$6", "US$13", "US$28"],
                  [<span key="t" className="whitespace-nowrap">10 · Profit Taker</span>, "US$2", "US$5", "US$11", "US$24"],
                  [<span key="t" className="whitespace-nowrap">11 · Early Exit</span>, "US$2", "US$4", "US$9", "US$20"],
                  [<span key="t" className="whitespace-nowrap">12 · Panic Seller</span>, "US$2", "US$3", "US$7", "US$16"],
                  [<span key="t" className="whitespace-nowrap">13 · Paper Hands</span>, "US$2", "US$3", "US$6", "US$14"],
                ]}
              />

              <Sub>Your lot, and what happens if you do not claim it</Sub>
              <P className="mt-3">
                Where a wallet lives is set by its own history at block 966,670, and no contribution
                and no draw moves it. That lot is reserved for that wallet through the Founder and
                Whitelist phases, about 24 days from the day the mint opens. A lot its owner leaves
                unclaimed by then goes on sale in the Partners and Public phases, and whoever mints
                it holds the deed.
              </P>
              <P>
                A minted deed is transferable: whoever holds the inscription holds the lot, and it can
                be sold. The building licence belongs to the lot. It is never sold on its own: when the
                deed changes hands, the licence, the house and the items that come with it (vehicles,
                hunting rifle, boat) go with it. For each lot, the first valid deed is the only one
                that counts, and the project never inscribes a second one.
              </P>
              <P>
                Lots that sit side by side in the same block can be joined into one property, by
                choice and for free, from the owner&apos;s profile (Expand your house). The owner
                picks which neighbouring lots join, so a lot can stay apart to be sold. A property
                exists only in the game: its house spreads across the whole ground, with the leisure
                its highest licence allows. On chain nothing changes: every lot stays its own deed,
                with its own licence, and a licence never moves from one lot to another. Selling or
                moving any lot of a property restores separate lots on its own, and each lot gets its
                own house back. A property can be joined or restored by choice once every 21 days.
              </P>
              <P>
                Three kinds of lot never go on sale. Lots of exchanges and custodians in the Financial
                District are held for the company until it proves it controls the address. The 698
                project lots stay as the Project Reserve. And a headstone mints its lot in Ring 2 at a
                future block, never in Ring 1 (section 3).
              </P>

              <Sub>What the deed shows</Sub>
              <P className="mt-3">
                Every deed is drawn by the same renderer, inscribed once and shared by all of them; each
                deed adds only the data of its own lot and, in its metadata, the Merkle proof that ties
                that lot, corner by corner, to the root of the city&apos;s lot map printed in its stamp.
                On the sheet:
              </P>
              <BulletList
                items={[
                  {
                    lead: "The lot as a plat.",
                    text: "Its four corners, A to D, with coordinates to the centimetre, its area and frontage, and the bearing its front faces, drawn over the neighbouring lots, blocks, water and parks of the city map.",
                  },
                  {
                    lead: "Its street.",
                    text: "Rings run from R1 at the plaza to R27, avenues read like a clock from A1 to A12 (A12 points north), smaller radials are hour.number (3.07), lanes inside a block are L, the block and the lane (L2952.1), the two lake roads are LK1 and LK2, the ring avenue of the Spit is AN7, the bay road is SHORE and the quays are QUAY. The deed names the road in front of the lot. When the front looks onto water, a park or the plaza, it names the road you arrive by and the side of the lot you reach it from, for example ACCESS FROM 3.13, SIDE D-A. When the only road is across the garden in front of the lot, the deed names that road and the front side, A-B.",
                  },
                  {
                    lead: "Its tier and district.",
                    text: "The tier by name with its rung on the ladder (TIER 5 OF 13), or Company or Project Reserve, and the district the lot sits in.",
                  },
                  {
                    lead: "Its mint phase.",
                    text: "Read from the block in which the deed was inscribed, against the calendar inscribed on chain. A Founder who mints during the Whitelist phase sees WHITELIST: the Founder right is proven by the Founder inscription, not by this line.",
                  },
                  {
                    lead: "Its stamp.",
                    text: "The city version, dogcity-966670-v1, and the root of the lot map the proof leads to. Only the first valid deed for each lot counts.",
                  },
                ]}
              />
              <figure className="m-0 mt-6 max-w-3xl">
                <a
                  href="/city/atlas/11-2-lot-deed-specimen_2400.webp"
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`group relative block border ${HAIR} bg-white/[0.02] overflow-hidden`}
                >
                  {/* 18/10/2026: o especime do atlas (11.2), a mesma escritura que o mint vai inscrever, regenerado com a planta final. */}
                  <img
                    src="/city/atlas/11-2-lot-deed-specimen_1200.webp"
                    alt="Specimen of a lot deed: the lot drawn as a surveyor's plat over its surroundings, with the key plan of the city, the vertex coordinates, the deed data and the stamp."
                    className="w-full h-auto"
                    loading="lazy"
                  />
                  <span
                    className={`absolute bottom-0 right-0 border-l border-t ${HAIR} bg-void/85 backdrop-blur-sm
                      font-mono text-[10px] tracking-[0.14em] text-lava group-hover:text-lava-light px-3 py-2`}
                  >
                    OPEN FULL SIZE →
                  </span>
                </a>
                <figcaption className={`mt-3 border-t ${HAIR_SOFT} pt-3 font-mono text-[9px] md:text-[10px] tracking-[0.14em] text-mist leading-relaxed`}>
                  SPECIMEN · A COMPANY LOT IN SATOSHI PLAZA · NOT INSCRIBED YET
                </figcaption>
              </figure>

              <Sub>Paying</Sub>
              <P className="mt-3">
                Prices are set in US dollars and paid in BTC only. The dollar price is converted at
                the median of Kraken, Coinbase and Bitstamp when the order is placed, and that amount
                holds for 15 minutes. You pay one exact amount to an address that accepts only that
                deed, and the deed is delivered to your ordinals address. When a lot is yours by right,
                its deed always goes to the address that holds that right, so no signature is needed;
                you sign a message that moves no funds only to send a deed to another address, or to use
                a Partner or Founder credit on a lot you choose. That amount includes the network fee of your own
                deed, at the fast rate of the moment plus 1 sat/vB, never below 2 sat/vB. If the network
                fee climbs above 5 sat/vB the mint pauses by itself and resumes when it falls; the
                calendar keeps running. An order already
                paid when the mint pauses keeps its lot and waits up to 72 hours; if the fee has not
                come down by then, it is refunded. Every refund goes back to the address that paid.
                Orders for a phase close 6 blocks before the phase ends.
              </P>
              <P>
                The only place to mint is mint.dogcity.space. A mint anywhere else is a
                scam. The only transaction you ever send is the payment to the address shown on
                mint.dogcity.space, and no one from the project will ever ask for your seed phrase or
                for you to sign a transaction someone else built.
              </P>

              <Sub>From payment to deed: why it takes about an hour</Sub>
              <P className="mt-3">
                A deed is inscribed in two Bitcoin transactions, a commit and a reveal. Your payment is
                the commit, and the mint sees it at once: from that moment the lot is held for you and
                nobody else can mint it. The reveal spends your payment, so it waits until the payment
                has 1 confirmation; a payment replaced before that would break the deed. The mint then
                signs and sends the reveal, your deed as a child of the City Charter with the Merkle
                proof of your lot, and it waits in the mempool until a miner includes it. That takes from
                about 10 minutes to over an hour when network fees are low.
              </P>
              <P>
                Your inscription exists from the block that includes the reveal. The mint calls the lot
                yours, on the map, in the game, on your profile and in the ON BITCOIN counter, only after
                6 confirmations, about 50 more minutes. Now and then two miners find a block at the same
                time and the network drops one of them, sending its transactions back to the mempool.
                After 6 blocks, undoing a deed would take most of the world&apos;s mining power for about
                an hour, so a deed that shows as yours is one that is really on chain.
              </P>
              <figure className="m-0 mt-6 max-w-3xl">
                <a
                  href="/city/docs/deed-lifecycle_2400.webp"
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`group relative block border ${HAIR} bg-white/[0.02] overflow-hidden`}
                >
                  {/* 19/11/2026: o caminho do deed (pagamento, commit, reveal, 6 confirmacoes), o mesmo do post. */}
                  <img
                    src="/city/docs/deed-lifecycle_1200.webp"
                    alt="Diagram of a deed's lifecycle on Bitcoin: the payment in the mempool, the payment confirmed in block N, the reveal in the mempool, the deed inscribed in block N+k, confirmations 2 to 5, and the lot shown as yours at 6 confirmations; below, two competing blocks where one is dropped."
                    className="w-full h-auto"
                    loading="lazy"
                  />
                  <span
                    className={`absolute bottom-0 right-0 border-l border-t ${HAIR} bg-void/85 backdrop-blur-sm
                      font-mono text-[10px] tracking-[0.14em] text-lava group-hover:text-lava-light px-3 py-2`}
                  >
                    OPEN FULL SIZE →
                  </span>
                </a>
                <figcaption className={`mt-3 border-t ${HAIR_SOFT} pt-3 font-mono text-[9px] md:text-[10px] tracking-[0.14em] text-mist leading-relaxed`}>
                  DEED LIFECYCLE · COMMIT, REVEAL, 6 CONFIRMATIONS
                </figcaption>
              </figure>
            </Section>

            {/* ═══════════════════════════ 8 ═══════════════════════════ */}
            <Section id="after-the-deed" n="8" title="After the deed: building and the living city">
              <P>
                Everything in sections 1 to 7 is about the land: who receives which lot, and the deed
                that proves it. The city grows in three phases. This section says what is decided
                about the next two and shows where the architecture is heading. No building stands on
                any lot yet: the owner takes the deed first, and builds after it, with a licence.
              </P>
              <BulletList
                items={[
                  {
                    lead: "Phase 1, The Land.",
                    text: "The deed of every lot, minted on the calendar of section 7. This is the phase the city is in now.",
                  },
                  {
                    lead: "Phase 2, The Build.",
                    text: "What rises on each lot. Building takes a licence, and the architecture follows the district.",
                  },
                  {
                    lead: "Phase 3, The Living City.",
                    text: "The city at work: commerce in the commercial and mixed-use buildings, items, events, games and partners, all in $DOG.",
                  },
                ]}
              />
              <BuildFigure
                slug="liberty-row"
                alt="Design study of Liberty Row: Federal brick rowhouses with white trim, black shutters and fanlight doors on one side of a real street of the registry, painted gable-front houses on the other, street lamps and trees."
                caption="DESIGN STUDY · LIBERTY ROW · A REAL STREET OF THE REGISTRY"
              />

              <Sub>Three licences</Sub>
              <Table
                head={["Licence", "$DOG", "What it builds", "What comes with it"]}
                rows={[
                  ["Personal", "10,000", "A residence from the district catalogue", "The base item pack (yard and house number plaque), the $DOG moto, the Field Rifle (a hunting rifle), the DOG Runabout (a classic wooden speedboat, kept in the dry-stack boathouse at the public marina), and early access to the game, to every test and every update"],
                  ["Commercial", "50,000", "A commercial building for a business of its own, a mixed-use one (a commercial ground floor, homes above, a penthouse on top) or a residence, within the storeys the district code gives the lot", "Everything in Personal and the extended item pack (leisure ground, garden, lighting). Vehicles: the $DOG moto and an orange Cyber $DOG. Hunting rifle: the Field Rifle Pro, with scope. Boat: the DOG Cruiser, a sport cruiser with a cabin, with a berth at the public marina"],
                  ["Patron", "500,000", "A custom building designed outside the catalogue, with whatever mix of uses its owner wants", "Everything in Commercial and a DOG MOTORS car of its owner's choice (updated Dec 4, 2026: it replaces the street name listed earlier). Vehicles: the $DOG moto, a black Cyber $DOG (instead of the orange one) and the DOG helicopter. Hunting rifle: the Field Rifle Elite, engraved with its owner's @. Yacht: the DOG Yacht, a flybridge yacht, with a berth at the DOG Key marina"],
                ]}
              />
              <P>
                The hunting rifle and the boat come from the highest licence among the lots a wallet
                holds. Sell that lot and they go with it.
              </P>
              <P>
                One boat per wallet: the one that comes with the highest licence among the lots the
                wallet holds. A lot on a canal gets its own pier, and the boat waits there. A lot on
                a beach or a lake shore gets a mooring buoy in front of the house.
              </P>
              <P>
                The construction fund reached 10,000,000 $DOG at block 972,336, and that block started
                the mint (section 7). From there the fund pays for building, and a licence is how a
                wallet takes part. A Founder at one of these rungs already holds that licence, applied to
                the lot the Founder holds (section 6). Any other wallet takes it the same way as before: $DOG sent to the construction
                fund wallet, or the same value in Bitcoin under the four rules of section 6, priced in
                $DOG. A licence payment is credited to the wallet that pays and applied to the lot
                that wallet holds. A wallet that holds more than one lot chooses the lot. When one payment
                is sent from both accounts of the same wallet, the part from the account that holds no
                lot goes to the lot that took the other part. A credit with no lot waits for one. The licence gives the item pack of its rung and no Founder
                benefits, and it is added to what the lot already counts for its rung. The $DOG of
                every licence goes to the city&apos;s construction fund, which pays for phases 2 and 3.
              </P>
              <P>
                The payments applied to a lot add up, so a lot with Personal pays only the
                difference to Commercial or Patron. Nobody buys two licences for the same lot, and neighbouring lots
                that become one property share one licence (see Merging lots).
                Moving up a licence changes the use of the building, not its size. From Personal to
                Commercial the ground floor can turn into a shopfront, and the building does not
                grow: its size comes from the lot and the building code of its district, as in
                section 1.
              </P>

              <Sub>Eight districts, one architecture each</Sub>
              <P className="mt-3">
                Every district keeps its own architectural language, so a street reads as one place.
                Personality lives in the items around a building, not in the building itself. The
                Patron&apos;s custom building is the one exception (section 6).
              </P>
              <Table
                head={["District", "Architecture", "Drawn after"]}
                rows={[
                  ["Harbor Canals", "New England Shingle, on the canals and the lake", "Nantucket, Martha's Vineyard"],
                  ["Liberty Row", "Federal brick rowhouses and Colonial houses", "Back Bay, Georgetown"],
                  ["Brownstone Heights", "Brownstone rowhouses and American houses", "Park Slope, Brooklyn"],
                  ["Arroyo", "California Craftsman", "Pasadena"],
                  ["Timberline", "Mountain rustic among the pines", "Aspen, Lake Tahoe"],
                  ["Atomic Heights", "Mid-century modern, with Googie commerce", "Palm Springs"],
                  ["The Spit", "Coastal modern estates", "Malibu"],
                  ["Bay Shore", "Cape Cod and Hamptons Shingle", "Cape Cod, the Hamptons"],
                ]}
              />
              <div className="mt-6 grid gap-6 sm:grid-cols-2 max-w-3xl">
                {BUILD_GALLERY.map((g) => (
                  <BuildFigure key={g.slug} slug={g.slug} alt={g.alt} caption={g.caption} small />
                ))}
              </div>
              <P>
                The Financial District is separate from the licences. A company whose wallets are
                shown to be institutional (section 5) gets its own building around Satoshi Plaza,
                carrying its brand.
              </P>

              <Sub>Five lot types, measured on the street</Sub>
              <P className="mt-3">
                A lot&apos;s type is set by its frontage, the side that faces the street, because the
                frontage decides what fits: a 5 m lot takes a rowhouse wall to wall, a 40 m lot a large
                detached house. In every district the catalogue has a residential and a commercial
                model for Row, Small, Standard and Large. Estate is shared by the whole city, finished
                in each district&apos;s palette, and The Spit has estates of its own.
              </P>
              <Table
                head={["Type", "Frontage", "Lots in the city"]}
                rows={[
                  ["Row", "up to 6 m", "17,558"],
                  ["Small", "6 to 22 m", "16,111"],
                  ["Standard", "22 to 27 m", "18,363"],
                  ["Large", "27 to 50 m", "16,618"],
                  ["Estate", "50 m and up", "2,064"],
                ]}
              />

              <Sub>The building code</Sub>
              <BulletList
                items={[
                  { lead: "Front garden.", text: "Every building sits behind a set front yard. Rowhouses get a short stoop and a planting bed behind a low iron rail." },
                  { lead: "Street line.", text: "Facades run parallel to the street. Sidewalk, mailbox and street lamp line up along the block, with one street tree per lot." },
                  { lead: "Height.", text: "Row 3 storeys, Small 2, Standard 2, Large 3, Estate 3, for any use. The count comes from the lot, never from the licence." },
                  { lead: "Fences.", text: "Low at the front, hedges on the estates. Tall walls only at the back." },
                  { lead: "Palette.", text: "Each district has five approved colour combinations for walls, trim, roof and door. The owner picks one, and nothing outside them." },
                  { lead: "Variety without noise.", text: "Every model comes in facade variations and in the district palette, so a street does not repeat itself." },
                  { lead: "Commerce.", text: "An active ground floor with a shopfront, and signs in the format of the district, on any lot that holds the commercial licence, on a ring road or on a lane. Commercial use follows the district's architecture: in a district of estates, such as The Spit, it does not look like a street shop." },
                ]}
              />

              <Sub>Still being designed</Sub>
              <BulletList
                items={[
                  {
                    lead: "The final models.",
                    text: "The images in this section are design studies drawn on real blocks of the registry. Models, palettes and details may still change before building opens.",
                  },
                  {
                    lead: "What a building is on chain.",
                    text: "Whether a building is inscribed as a child of the deed, permanent and verifiable by anyone, or kept as state in the game tied to the deed's owner.",
                  },
                  {
                    lead: "The Living City.",
                    text: "What a commercial or mixed-use building does (storefront, item shop, advertising, a community's home), whether space can be rented between players, and how $DOG moves through the city.",
                  },
                ]}
              />
            </Section>

            {/* ═══════════════ DC POINTS E A DOG MOTORS (15/11/2026) ═══════════════
                Sem número, como a corrida: as seções 1 a 9 são citadas por número. Decisão do fundador de 15/11/2026
                (assets_carros/projeto/CARROS_DC_POINTS.md): os carros custam DC Points, pontos do jogo; dinheiro de
                verdade entra só pela licença e pelo mint. É o contrato público: o servidor (DogData, lib/game/points e a
                migração 042) segue exatamente isto. Sem preço em dinheiro e sem promessa de valor: DC Points não se
                compram, não se transferem e nunca viram $DOG. Os números (teto diário, preços) vêm do código. */}
            <Section id="dc-points" n="" eyebrow="DOG CITY · GAME POINTS" title="DC Points: the points you earn by playing">
              <P>
                DC Points are the points of the game. You earn them by playing DOG CITY and you spend
                them inside it: food, water and tools at the market, and cars at DOG MOTORS. They are
                points, not money.
              </P>

              <Sub>What DC Points are not</Sub>
              <BulletList
                items={[
                  { lead: "They cannot be bought.", text: "No payment of any kind turns into DC Points." },
                  { lead: "They cannot be sent.", text: "DC Points stay with the wallet that earned them. There is no transfer between players." },
                  { lead: "They never turn into $DOG.", text: "There is no exchange, no withdrawal and no swap. DC Points have no price outside the game." },
                ]}
              />

              <Sub>Who earns them</Sub>
              <P className="mt-3">
                A verified wallet with a handle: connect a Bitcoin wallet in DOG CITY, sign one message
                (no transaction, no fee) and register a handle. A guest can play everything, but does not
                earn DC Points.
              </P>

              <Sub>How they are earned</Sub>
              <Table
                head={["Source", "What it pays"]}
                rows={[
                  ["Daily check-in", "10 DC Points a day, plus 50 on the 7th day of a streak. It counts as Ambassador points too."],
                  ["First steps", "25 DC Points, once, when you finish the guided first steps. They count as Ambassador points too."],
                  ["Selling to the market", "What you hunt, catch or gather, at the price of the day."],
                  ["More activities", "Farm shifts, wood, ore, horses and missions pay as they open in the game."],
                ]}
              />

              <Sub>The daily cap</Sub>
              <P className="mt-3">
                A wallet earns at most {ECONOMIA.tetoDiarioRecebido} DC Points per game day, from all sources
                together. The game day turns at 08:00 UTC. What does not fit in the day is not credited.
                One DC Point is about one minute of casual play, so the cap is about eight hours.
              </P>

              <Sub>Where the balance lives</Sub>
              <P className="mt-3">
                The balance is kept by the server, not by your browser. Every credit and every purchase is
                written to a ledger tied to your wallet, and the balance can never go below zero. Points earned
                while the balance still lived in the browser were carried over once per wallet, up
                to {ECONOMIA.tetoDiarioRecebido} DC Points for each game day since 29 October 2026.
              </P>
            </Section>

            <Section id="dog-motors" n="" eyebrow="DOG MOTORS · BUYING A CAR" title="DOG MOTORS: cars cost DC Points">
              <P>
                DOG MOTORS, the dealership on the Orla Nobre, sells {CAR_MODEL_IDS.length} cars. Every car is
                priced in DC Points and bought with DC Points only: cars are not sold for $DOG or BTC.
              </P>
              <Table
                head={["Car", "Price in DC Points"]}
                rows={CAR_MODEL_IDS.map((id) => [CAR_MODELS[id].name, CAR_MODELS[id].priceDc.toLocaleString("en-US")])}
              />

              <Sub>How to buy</Sub>
              <NumberedList
                items={[
                  { lead: "Earn the points.", text: "Play DOG CITY with a verified wallet and a handle (see DC Points above)." },
                  { lead: "Pick the car.", text: "At the DOG MOTORS counter in the game, or on dogcity.space/motors with the same wallet. The price is shown before you confirm." },
                  { lead: "Confirm.", text: "The server checks the price, your balance and your garage, takes the DC Points and registers the car to your wallet in one step. If any check fails, nothing is taken." },
                  { lead: "Drive it.", text: "The car waits in your garage in DOG CITY." },
                ]}
              />

              <Sub>Rules</Sub>
              <BulletList
                items={[
                  { lead: "One of each model per wallet.", text: `A wallet can hold each of the ${CAR_MODEL_IDS.length} models once. A car won in the AN7 race counts as that model.` },
                  { lead: "The car stays with the wallet.", text: "There is no Ordinal: the car is a record tied to your wallet, and the game reads it. It cannot be moved to another wallet." },
                  { lead: "The server sets the price.", text: "The price charged is the one DOG MOTORS shows. Nothing the game or the browser sends can change it." },
                ]}
              />
              <P>
                A car can also be won without spending points: see <a href="#an7-race" className="text-mist underline decoration-white/20 underline-offset-4 hover:text-snow">the AN7 race</a> below.
              </P>
            </Section>

            {/* ═══════════════ A CORRIDA DA AN7 (DOG MOTORS) ═══════════════
                Sem número, como a proveniência: as seções 1 a 9 são citadas por número no texto e nos links.
                Regra do prêmio v2, decisão do fundador de 14/11/2026 (assets_carros/projeto/CORRIDA_REGRA_V2.md).
                É o contrato público com o jogador: o jogo linka aqui (/dogcity/docs#an7-race) e o servidor
                (DogData, lib/game/race) segue exatamente isto. Mudou a regra no servidor, muda aqui, e o contrário.
                Sem preço e sem promessa de valor: o carro é um prêmio por habilidade, nada mais. */}
            <Section id="an7-race" n="" eyebrow="DOG MOTORS · THE AN7 RACE" title="The AN7 race: how a car is won">
              <P>
                The AN7 is the perimeter avenue of the city. A lap starts and finishes at DOG MOTORS,
                runs the whole ring and is timed by the server. Every one of the 16 DOG MOTORS models
                has its own leaderboard and its own record, and the best driver of a model can win that
                car. The game rewards skill, so a driver who is the best with several models can win
                several cars, up to all 16.
              </P>

              <Sub>How a car is won</Sub>
              <NumberedList
                items={[
                  {
                    lead: "One record per model.",
                    text: "Each model has its own record on the AN7, independent of the other models. The best valid lap with a model is that model's record.",
                  },
                  {
                    lead: "Every model starts in an opening.",
                    text: "The opening lasts until 10 different verified wallets have each finished at least one valid lap with that model. Until then nobody wins a car with it, and the record simply follows the best lap so far.",
                  },
                  {
                    lead: "The 10th wallet closes the opening.",
                    text: "When the 10th different wallet finishes its first valid lap, the opening closes, and the best valid lap of the model up to that moment wins the car. That lap can come from any of the 10 wallets, and it can be a repeated lap of one of them. On a tie, the older lap wins. The wallet that closes the opening is not always the winner.",
                  },
                  {
                    lead: "After the opening, beat the record.",
                    text: "Anyone who beats the record of a model with that model, by any margin, takes the record and wins that car, as long as the wallet does not hold a car of that model yet.",
                  },
                  {
                    lead: "One car of each model per wallet.",
                    text: "A wallet can win each of the 16 models once, so at most 16 cars. A wallet that already won a model can still beat its own record and keep it, but it does not win the same car again. The next driver who beats that time and does not hold the model wins it.",
                  },
                  {
                    lead: "No cap, no end date.",
                    text: "There is no weekly or daily limit and no season. The race is always on.",
                  },
                ]}
              />
              <Table
                head={["The model is", "What happens at the finish line"]}
                rows={[
                  ["In opening (fewer than 10 wallets)", "Nothing is won. The record follows the best lap so far."],
                  ["The 10th wallet finishes its first valid lap", "The opening closes. The best valid lap of the model wins the car."],
                  ["Open (past its opening)", "A new record wins the car, unless the wallet already holds that model."],
                ]}
              />
              <P>
                In the game, the entry panel and the leaderboard of each model show how many drivers
                the opening has so far, and the record once the opening is closed.
              </P>

              <Sub>What counts as a valid lap</Sub>
              <P className="mt-3">
                One full lap of the AN7 ring, through every gate in order, with the times stamped by
                the server&apos;s clock, at a speed the model can really do, driven by you (no
                autopilot, no teleporting), from a verified wallet. A lap that breaks any of this
                is voided and never reaches the leaderboard.
              </P>

              <Sub>Delivery</Sub>
              <BulletList
                items={[
                  {
                    lead: "The car is the model of the winning lap.",
                    text: "Win with a DOG Revolt lap and the car is a DOG Revolt.",
                  },
                  {
                    lead: "It reaches your garage after a review.",
                    text: "A lap time is measured on the player's side of the game, so every winning lap is reviewed before the car is delivered.",
                  },
                  {
                    lead: "Suspect laps are voided.",
                    text: "A voided lap counts for nothing: not for an opening, not for a record. If it held a record, the record goes back to the best valid lap that remains.",
                  },
                ]}
              />

              <Sub>Cyber $DOG and Moto2</Sub>
              <P className="mt-3">
                The Cyber $DOG and the Moto2 race too, and each has its own leaderboard and record, but
                they give no car and have no opening.
              </P>
            </Section>

            {/* ═══════════════════════════ 9 ═══════════════════════════ */}
            {/* ═══════════════ FUSÃO DE LOTES (PROMETIDA) ═══════════════
                Pedido do fundador de 16/11/2026; em 17/11 ele decidiu PROMETER a fusão ("pode prometer sim... é tecnicamente
                viável"), e o mint passa a oferecer o lote vizinho com essa promessa (Grow your land). A promessa cobre lotes
                vizinhos na MESMA quadra (o mint só oferece esses). Data, taxa e o resto das regras seguem em aberto e entram
                aqui antes de a fusão abrir. */}
            <Section id="merging-lots" n="" eyebrow="MERGING LOTS" title="Merging neighbouring lots">
              {/* 25/11/2026: a união no jogo está no ar desde 20/11 e a seção ainda dizia "not live yet"; um dono procurou o
                  merge no mapa do mint. O passo a passo abaixo é o do jogo (cartão do lote, "Merge lots"). */}
              <P>
                Live in the game: if you own lots side by side in the same block, you can merge them into one property
                today, and one house spreads across the whole ground. It is free and it only changes the game. On Bitcoin
                every lot stays its own deed for now; one deed for the merged plot comes later and is described below.
              </P>

              <Sub>How to merge your lots</Sub>
              <NumberedList
                items={[
                  { lead: "Open the game.", text: "Merging happens inside DOG CITY, not on the mint map. Connect your wallet and verify it with a signature." },
                  { lead: "Open one of your lots.", text: "Tap the lot to open its card. When you own a lot next to it, the card shows Merge lots." },
                  { lead: "Pick the lots.", text: "Tap Merge lots, tick the lots that go into the property and leave out any lot you want to keep apart, for example to sell it." },
                  { lead: "Confirm.", text: "Tap Merge these lots, then Confirm. The house of the property is redesigned and shows up within the hour." },
                ]}
              />
              <P className="mt-3">
                The lots must share a boundary inside the same block, and at least one of them needs a building licence.
                Lots in the Financial District cannot be merged. A property can be merged or restored to separate lots once
                every 21 days, and selling one of its lots restores them on its own.
              </P>

              <Sub>Coming: one deed on Bitcoin</Sub>
              <NumberedList
                items={[
                  { lead: "One transaction.", text: "The owner signs one transaction that spends the deeds being merged. The mint inscribes the new deed in it." },
                  { lead: "A deed with several parents.", text: "The merged deed is a child of the City Charter and of every deed it replaces, so its provenance stays on chain." },
                  { lead: "The old deeds are burned.", text: "In the same transaction the deeds being merged are burned, so no deed of an old lot stays in circulation." },
                  { lead: "The proof carries every lot.", text: "The merged deed carries the Merkle proof of each original lot against the root the City Charter carries. Anyone can check that each lot exists, that they are neighbours and that the merged plot is their sum." },
                ]}
              />

              <Sub>What comes first</Sub>
              <P className="mt-3">
                The game came first: the owner of neighbouring lots already builds one house across them, with no change
                to the deeds. The on-chain merge above follows.
              </P>

              <Sub>One licence for the whole property</Sub>
              <NumberedList
                items={[
                  { lead: "No second licence.", text: "Neighbouring lots in the same block, held by the same wallet, form one property. The licence the owner already has covers all of it, so a lot bought next to a licensed lot does not need a licence of its own." },
                  { lead: "The highest licence counts.", text: "When more than one of the lots carries a licence, the property takes the highest of them." },
                  { lead: "Moving up covers everything.", text: "Moving up to Commercial or Patron moves the whole property up, every lot in it, and the owner pays only the difference, once." },
                  { lead: "Any lot can join.", text: "The lots do not need to be the same size or the same use. Size comes from the lots, and the licence sets the use of the whole property." },
                ]}
              />
              <P className="mt-3">
                This applies as soon as the game joins the lots, before the deeds are merged on Bitcoin, and it carries
                over to the merged deed.
              </P>

              <Sub>What a property builds comes from its area</Sub>
              <P className="mt-3">
                The licence sets the use of the property: Personal is residential, Commercial is commercial or mixed, and
                Patron is a custom build. It also sets the vehicles, the rifle and the boat. It does not set the size of the
                house or the leisure grounds. Those come from the area of the joined lots, the same for every licence: the
                pool always comes first, then a basketball court from 2,500 m2, a tennis court from 4,000 m2, a guest house
                from 6,000 m2, a football pitch from 7,500 m2 and a gym pavilion from 9,000 m2, each only if it fits the shape
                of the ground. The rest of the ground is garden. From 6,000 m2 the house itself is the large one (36 by 24 m).
              </P>

              <Sub>Not decided yet for the deed on Bitcoin</Sub>
              <P className="mt-3">
                The date, the fee, how many lots one merged deed can take, the tier of the merged lot and what happens to
                houses already on the lots. This section will state these rules before the on-chain merge opens. Until
                then, lots are merged in the game only and every deed stays as it is.
              </P>
            </Section>

            {/* ═══════════════ LANDMARKS (21/11/2026, decisão do fundador) ═══════════════
                Um marco é um prédio da cidade em chão cívico, fora dos lotes (a Satoshi Plaza). A Landmark Deed é uma inscrição filha da
                City Charter; quem guarda a inscrição tem as chaves do marco no jogo. Não é lote: fora da raiz Merkle, do mint, das licenças
                e da fusão. A primeira é a ADAM WEITSMAN GALLERY. Esta seção é o contrato. */}
            <Section id="landmarks" n="" eyebrow="LANDMARKS · BUILDINGS ON CIVIC GROUND" title="Landmarks: buildings that are not lots">
              <P>
                Some buildings of DOG CITY stand on civic ground, outside the {LOT_COUNT.toLocaleString("en-US")} lots: on
                Satoshi Plaza and in other civic places of the city. When DOG CITY makes one of these buildings a landmark,
                it issues a Landmark Deed for it on Bitcoin.
              </P>

              <Sub>The Landmark Deed</Sub>
              <P className="mt-3">
                A Landmark Deed is an inscription, a child of the City Charter, drawn in the same language as a lot deed: a
                site plan of the landmark&apos;s ground with the building on it, the key plan of the city, the coordinates of
                its corners and its dimensions. It names the landmark, its number, its place and its ground. Like a lot
                deed, it draws itself from pieces already on Bitcoin.
              </P>

              <Sub>Whoever holds it holds the keys</Sub>
              <P className="mt-3">
                In the game, the wallet that holds a Landmark Deed holds the keys of that landmark: its private rooms and
                the vehicles that belong to it. A Landmark Deed is an ordinary inscription. It can be sent or sold, and the
                keys go with it.
              </P>
              <P>
                A Landmark Deed can carry a dedication, gifted to and gifted by, that records who received it first. The
                dedication is part of its history; it does not limit who holds it later.
              </P>

              <Sub>What a landmark is not</Sub>
              <BulletList
                items={[
                  { lead: "Not a lot.", text: "A landmark is not one of the lots, it is not in the Merkle root the City Charter carries and it never counts as the deed of a lot." },
                  { lead: "Not minted.", text: "Landmarks are not part of the mint. DOG CITY decides which buildings become landmarks and who receives each Landmark Deed." },
                  { lead: "No lot rules.", text: "Mint phases, building licences and merging are rules of lots. They do not apply to landmarks." },
                ]}
              />

              <Sub>The registry</Sub>
              <Table
                head={["No", "Landmark", "Place", "Landmark Deed"]}
                rows={[
                  ["001", "ADAM WEITSMAN GALLERY", "Satoshi Plaza", <ExtLink key="lm001" href={inscriptionUrl(LANDMARK_001)}>{shortId(LANDMARK_001)}</ExtLink>],
                ]}
              />
            </Section>

            {/* ═══════════════ EMBAIXADORES (17/11/2026, unificado por @handle em 18/11, decisão do fundador) ═══════════════
                O código é o @handle da PESSOA (perfil do DogData); o ID do lote continua aceito como atalho e credita o dono ATUAL do
                lote. A indicação vale no PEDIDO do mint (`mint_order.referrer_handle` / `referrer_lot`). Prêmios em DC Points e itens
                exclusivos do jogo; nada em BTC ou $DOG. Esta seção é o contrato. */}
            <Section id="referrals" n="" eyebrow="AMBASSADORS · INVITE NEIGHBOURS" title="Invite neighbours, earn in the city">
              <P>
                Your code is your DogData handle. Do not type the link by hand: open your{" "}
                <a href="/dogcity/profile" className="text-lava hover:text-lava-light underline underline-offset-2">profile</a>, where the
                ready-made ambassador link is shown with a Copy button. It has the form{" "}
                <span className="font-mono">dogcity.space/?ref=@<em className="not-italic text-mist">your-handle</em></span>, where the last
                part is your own handle. The same link works on the mint and in the game. When someone mints a lot
                through your link, you both earn.
              </P>

              <Sub>Who can refer</Sub>
              <P className="mt-3">
                Anyone with a handle on DogData, which is claimed after proving ownership of a wallet. You need a handle to receive the
                rewards. The link is remembered on the visitor&apos;s device for 30 days, and the first link they opened is the one that counts.
                A link with a lot ID, such as <span className="font-mono">mint.dogcity.space/?ref=S05-Q07-B0602-L018</span> (the &quot;Share your
                lot&quot; button), still works: it credits the current owner of that lot.
              </P>

              <Sub>What you earn</Sub>
              <BulletList
                items={[
                  { lead: "500 DC Points", text: "for each lot minted through your link." },
                  { lead: "250 DC Points", text: "for the person you invited, on their first mint." },
                  { lead: "Double in your block.", text: "If the lot they mint is in the same block as one of the lots you hold, you both earn twice as much. With a lot-ID link, it is the block of that lot." },
                  { lead: "Daily check-in and missions", text: "They count as Ambassador points too, up to 40 a day for first steps and missions." },
                  { lead: "Weekly top three.", text: "Every week the top three on the Ambassador board earn 250, 150 and 100 DC Points." },
                ]}
              />

              <Sub>Ambassador Edition items</Sub>
              <P className="mt-3">
                In-game items, unlocked by your Ambassador points. Unlocking never spends them.
              </P>
              <BulletList
                items={[
                  { lead: "2,100 points:", text: "the DOG Trail Quad, an all-terrain quad." },
                  { lead: "5,000 points:", text: "the DOG Jet, a jet ski for the city's waters." },
                  { lead: "12,500 points:", text: "the DOG M4 Carbine, a rifle for the hunt." },
                ]}
              />

              <Sub>Rules</Sub>
              <BulletList
                items={[
                  { lead: "What counts.", text: "Points from lots minted through your link, your daily check-in, your missions and the first steps. Market sales do not count." },
                  { lead: "Unlocked automatically.", text: "Items are unlocked within minutes of reaching the points." },
                  { lead: "The referral counts at the order.", text: "It is recorded when the invited person places the mint order. Once the deed is inscribed, its DC Points are credited one day (144 blocks) later." },
                  { lead: "Never yourself.", text: "Your own lot and your own wallet never count as referrals, whether the order pays from or delivers to your wallet." },
                  { lead: "One level.", text: "You earn from the people you invite, not from the people they invite." },
                  { lead: "A daily ceiling.", text: "Up to 5,000 DC Points a day per ambassador; above that, a manual review." },
                  { lead: "No money.", text: "Ambassadors earn DC Points and items only, never Bitcoin or $DOG. DC Points and items have no cash value." },
                  { lead: "Counted from 17 November 2026.", text: "Every referral since then is recorded on the mint. DC Points and items are credited to recorded referrals as the rewards go live in the game; nothing recorded is lost." },
                ]}
              />
            </Section>

            <Section id="not-yet" n="9" title="What this is not, yet">
              <BulletList
                items={[
                  {
                    lead: "No lot has an announced address.",
                    text: "The snapshot decides how much land a wallet receives, not where in the city that land sits. The working record that places every wallet is kept in the open while it is drawn, and it is still being redrawn: no address in it has been announced and none of it is final. The version that counts is the one published with the same method, numbers, and fingerprint used here, on the day the city is sealed. It is being redrawn now to follow the tier ladder of section 2.",
                  },
                  {
                    lead: "No deed is minted before block 972,624.",
                    text: "The fund reached 10,000,000 $DOG at block 972,336, and the Founder phase opens 288 blocks later, at block 972,624 (section 7). Until then there is nothing to claim.",
                  },
                  {
                    lead: "No building stands on any lot.",
                    text: "The owner takes the deed first. Building comes after it, with a licence, in the architecture of the district (section 8).",
                  },
                  {
                    lead: "Lots cannot be merged yet.",
                    text: "Merging neighbouring lots in the same block into one bigger deed is coming (see Merging lots above). Until it opens, every deed stays one lot.",
                  },
                  {
                    lead: "Nothing you do now changes the snapshot.",
                    text: "Moving coins after block 966,670 does not change what that block recorded, in either direction.",
                  },
                  {
                    lead: "The Financial District is drawn, and nothing in it has been issued.",
                    text: "Its 32 lots are sized by the same curve under the raised cap, and section 5 publishes their total area. What has not happened is the deed: nothing there has been minted, and every wallet placed there by measurement keeps the right of appeal. Since 28 September 2026 it takes every company: 33 wallets at the snapshot, 32 of them with a lot.",
                  },
                  {
                    lead: "The city is not reproducible by outsiders yet.",
                    text: "The fingerprint of the snapshot is published and anyone can check their own balance and coin age against the chain by hand, but the file itself is not downloadable yet, and no public script rebuilds the list from the chain from scratch. Until both of those exist, nobody outside the project can redo this work end to end.",
                  },
                ]}
              />
            </Section>

            <div className="py-14 md:py-16">
              <a href="/dogcity" className="font-mono text-[11px] tracking-[0.14em] text-lava hover:text-lava-light">
                ← BACK TO DOGCITY
              </a>
              <p className="mt-6 font-mono text-[11px] text-dusty leading-relaxed">
                CONTACT · <a href="mailto:support@dogcity.space" className="text-mist hover:text-snow">support@dogcity.space</a>
                {" "}· <a href="/dogcity/support" className="text-mist hover:text-snow">Support page</a>
              </p>
            </div>
          </div>
        </div>
      </div>
    </CityLayout>
  )
}
