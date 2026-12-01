"use client"

// ═══════════════════════════════════════════════════════════════════════════
// DogCity funnel: aparelhos distintos por passo, 7 ou 14 dias. Lê só
// /api/analytics/dogcity-funnel (admin, cache de 10 min, uma função de leitura
// no banco, migração 056). Carrega só quando a aba de conversão está aberta e
// NÃO se atualiza sozinho: a tabela de eventos é grande.
//
// Cada linha é um passo contado por si; não é um funil estrito (quem chega por
// link direto pode ter um passo sem o anterior). Por isso a coluna é a razão
// sobre o primeiro passo, e não uma "queda" entre vizinhos.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react"
import { CAT, EmptyPlot, HAIR, Plate, PlateHead, SectionHead, fmtNum } from "@/components/plot/kit"

const PASSOS: { key: string; label: string; group: "mint" | "licence" }[] = [
  { key: "reached_mint",  label: "Reached the mint",       group: "mint" },
  { key: "connected",     label: "Connected a wallet",     group: "mint" },
  { key: "lot_confirmed", label: "Confirmed a lot",        group: "mint" },
  { key: "order_created", label: "Created an order",       group: "mint" },
  { key: "pay_tap",       label: "Tapped pay",             group: "mint" },
  { key: "back_to_game",  label: "Went back to the game",  group: "mint" },
  { key: "licence_click", label: "Clicked a licence",      group: "licence" },
  { key: "licence_quote", label: "Got a licence price",    group: "licence" },
  { key: "licence_paid",  label: "Sent the licence payment", group: "licence" },
]

type Resposta = { dias: number; passos: Record<string, number>; cache?: boolean }

export default function DogcityFunil() {
  const [dias, setDias] = useState<7 | 14>(7)
  const [dados, setDados] = useState<Resposta | null>(null)
  const [falhou, setFalhou] = useState(false)
  const [carregando, setCarregando] = useState(true)

  useEffect(() => {
    let vivo = true
    setCarregando(true)
    setFalhou(false)
    fetch(`/api/analytics/dogcity-funnel?days=${dias}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: Resposta) => { if (vivo) setDados(j) })
      .catch(() => { if (vivo) { setDados(null); setFalhou(true) } })
      .finally(() => { if (vivo) setCarregando(false) })
    return () => { vivo = false }
  }, [dias])

  const base = dados?.passos.reached_mint ?? 0

  return (
    <section className="space-y-6">
      <SectionHead
        eyebrow="DOGCITY FUNNEL"
        title="From the mint to the licence, by device."
        sub="Distinct devices that did each step in the window. Each step is counted on its own, so a number can exceed the one above it when people arrive by a direct link. The licence steps come from the landing, the mint and the game together."
      />
      <Plate className={carregando ? "opacity-60 transition-opacity" : "transition-opacity"}>
        <PlateHead right={
          <div role="group" aria-label="Window" className="inline-flex border border-white/10">
            {([7, 14] as const).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={dias === d}
                onClick={() => setDias(d)}
                className={`px-3 py-1.5 font-mono text-[10px] tracking-[0.15em] ${dias === d ? "bg-white/10 text-snow" : "text-dusty hover:text-snow"}`}
              >
                {d} DAYS
              </button>
            ))}
          </div>
        }>
          Devices per step
        </PlateHead>
        {falhou ? (
          <EmptyPlot height={160}>Funnel unavailable right now</EmptyPlot>
        ) : !dados ? (
          <EmptyPlot height={160}>Loading</EmptyPlot>
        ) : (
          <ol className="mt-4 space-y-2">
            {PASSOS.map((p, i) => {
              const n = dados.passos[p.key] ?? 0
              const razao = base > 0 ? (n / base) * 100 : null
              return (
                <li key={p.key}>
                  {i > 0 && PASSOS[i - 1].group !== p.group && (
                    <div className="font-mono text-[9px] tracking-[0.25em] text-dusty pt-3 pb-1">LICENCE</div>
                  )}
                  <div className={`border ${HAIR} p-3 relative overflow-hidden`}>
                    <div
                      className="absolute inset-y-0 left-0 pointer-events-none"
                      style={{ width: `${base > 0 ? Math.min(Math.max((n / base) * 100, n > 0 ? 0.5 : 0), 100) : 0}%`, background: `${CAT[p.group === "mint" ? 0 : 1]}22` }}
                    />
                    <div className="relative flex items-baseline justify-between gap-3 font-mono">
                      <span className="text-[12px] text-snow">{p.label}</span>
                      <span className="text-[12px] text-snow tabular-nums">
                        {fmtNum(n)}
                        {razao != null && <span className="text-dusty text-[10px]"> · {razao.toFixed(razao < 10 ? 1 : 0)}%</span>}
                      </span>
                    </div>
                  </div>
                </li>
              )
            })}
          </ol>
        )}
        <p className="font-mono text-[10px] text-dusty leading-relaxed mt-4">
          Percent is of devices that reached the mint. A device is counted per browser, so one person on two browsers counts twice.
        </p>
      </Plate>
    </section>
  )
}
