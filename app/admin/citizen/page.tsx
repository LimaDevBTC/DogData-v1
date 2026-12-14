"use client"

// ═══════════════════════════════════════════════════════════════════════════
// DOG CITIZEN: a sala de operação do programa (rota não listada; o layout
// irmão já provou quem entra, e cada chamada a /api/admin/citizen prova de novo).
//
// O que esta tela FAZ: pausar e abrir a campanha, revisar a fila na ordem de
// elegibilidade, aprovar ou rejeitar COM MOTIVO, responder contestações,
// aprovar o lote EXATO (pelo hash do manifesto), parar, retomar e cancelar um
// lote, e exportar o manifesto.
//
// Modo MANUAL (063, o padrão da founding_s01 desde 07/12): como os Drops, o
// fundador envia os 10.000 DOG da carteira dele e cola o txid em "To pay";
// a tela do jogo mostra "received" com o txid. Aqui também: mais vagas e o
// cargo Citizen no Discord (tentar de novo quem o bot não conseguiu).
//
// O que esta tela NÃO FAZ, de propósito: montar lote, assinar ou transmitir.
// Isso é do serviço privado (scripts/citizen/payout.ts), na máquina que tem o
// node. Aqui só se vê o que ele gravou e o último relatório de saúde dele.
//
// Endereço completo e handle aparecem juntos SÓ aqui. O painel público do
// jogo recebe totais, nunca essa associação.
// ═══════════════════════════════════════════════════════════════════════════

import Link from "next/link"
import { useCallback, useEffect, useState } from "react"
import { ArrowLeft, RefreshCw } from "lucide-react"
import AdminShell from "../shell"

type J = Record<string, unknown>
const obj = (v: unknown): J => (v && typeof v === "object" && !Array.isArray(v) ? (v as J) : {})
const lista = (v: unknown): J[] => (Array.isArray(v) ? (v as J[]) : [])
const txt = (v: unknown): string => (v === null || v === undefined ? "" : String(v))
const curto = (a: unknown): string => {
  const s = txt(a)
  return s.length > 18 ? `${s.slice(0, 10)}…${s.slice(-6)}` : s
}
const quando = (v: unknown): string => (v ? new Date(txt(v)).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "")

const caixa = "border border-white/10 bg-white/[0.02] p-4"
const rotulo = "font-mono text-[10px] uppercase tracking-[0.22em] text-dusty"
const botao = "border border-white/20 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-snow hover:border-lava disabled:opacity-30"

/** uma linha "a pagar": endereço para copiar, o txid colado e o botão */
function APagar({ linha, agir }: { linha: J; agir: (corpo: J) => Promise<J | null> }) {
  const [tx, setTx] = useState("")
  const [copiado, setCopiado] = useState(false)
  const valido = /^[0-9a-fA-F]{64}$/.test(tx.trim())
  return (
    <div className={`${caixa} font-mono text-[11px] text-snow`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <b>@{txt(linha.handle) || "?"}</b>
        {linha.x_handle ? <span>X @{txt(linha.x_handle)}</span> : null}
        <span>{Number(linha.amount_dog).toLocaleString("en-US")} DOG</span>
        <span className="text-mist">slot {txt(linha.slot)} · approved {quando(linha.approved_at)} · {txt(linha.land)} · {txt(linha.licence)}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 break-all">
        <span className="text-mist">{txt(linha.address)}</span>
        <button className={botao} onClick={() => void navigator.clipboard?.writeText(txt(linha.address)).then(() => setCopiado(true))}>{copiado ? "copied" : "copy address"}</button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input value={tx} onChange={(e) => setTx(e.target.value)} placeholder="txid of the transfer you sent" className="flex-1 min-w-[260px] bg-transparent border border-white/20 px-2 py-1 text-[11px] text-snow" />
        <button className={botao} disabled={!valido} onClick={() => void agir({ action: "paid", allocation: linha.allocation, txid: tx.trim() })}>mark paid</button>
      </div>
    </div>
  )
}

function Numero({ nome, valor, nota }: { nome: string; valor: unknown; nota?: string }) {
  return (
    <div className={caixa}>
      <div className={rotulo}>{nome}</div>
      <div className="font-display font-bold text-2xl text-snow mt-1">{txt(valor) || "0"}</div>
      {nota ? <div className="font-mono text-[10px] text-mist mt-1">{nota}</div> : null}
    </div>
  )
}

export default function SalaCitizen() {
  const [painel, setPainel] = useState<J | null>(null)
  const [fila, setFila] = useState<J[]>([])
  const [lote, setLote] = useState<J | null>(null)
  const [aviso, setAviso] = useState("")
  const [carregando, setCarregando] = useState(true)

  const ler = useCallback(async () => {
    setCarregando(true)
    try {
      const [p, f] = await Promise.all([fetch("/api/admin/citizen", { cache: "no-store" }), fetch("/api/admin/citizen?queue=1&limit=200", { cache: "no-store" })])
      if (!p.ok) throw new Error(`panel: HTTP ${p.status}`)
      setPainel(await p.json())
      setFila(lista(obj(await f.json()).queue))
    } catch (e) {
      setAviso(e instanceof Error ? e.message : String(e))
    } finally {
      setCarregando(false)
    }
  }, [])
  useEffect(() => {
    void ler()
  }, [ler])

  /** toda ação pede o motivo quando a regra pede, manda e relê o painel */
  const agir = useCallback(
    async (corpo: J, pedeMotivo?: string): Promise<J | null> => {
      let reason: string | undefined
      if (pedeMotivo) {
        reason = window.prompt(pedeMotivo) ?? undefined
        if (!reason || reason.trim().length < 3) {
          setAviso("A reason is required (it goes to the review log and to the audit trail).")
          return null
        }
      }
      const r = await fetch("/api/admin/citizen", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...corpo, ...(reason ? { reason } : {}) }) })
      const j = obj(await r.json().catch(() => ({})))
      setAviso(j.ok === false ? `Refused: ${txt(j.why)}${j.pending ? ` · pending: ${lista(j.pending).join(", ")}` : ""}${j.state ? ` · state: ${txt(j.state)}` : ""}` : `Done: ${txt(corpo.action)}`)
      await ler()
      return j
    },
    [ler],
  )

  const t = obj(painel?.totals)
  const chaves = obj(painel?.flags)
  const pendentes = (painel?.pending as string[] | undefined) ?? []
  const node = obj(painel?.node)
  const rel = obj(node.report)
  const lotes = lista(painel?.batches)
  const campanha = obj(obj(painel?.setup).campaign)
  const manual = painel?.payout_mode === "manual"
  const aPagar = lista(painel?.to_pay)
  const pagos = lista(painel?.paid_manual)
  const discord = obj(painel?.discord)
  const devidos = lista(discord.due)

  return (
    <AdminShell>
      <div className="px-3 md:px-6 py-8 md:py-12 max-w-[1100px] mx-auto">
        <div className="flex items-center justify-between gap-4">
          <Link href="/admin" className="font-mono text-[11px] text-dusty hover:text-snow inline-flex items-center gap-2">
            <ArrowLeft className="w-3.5 h-3.5" /> operations
          </Link>
          <button className={botao} onClick={() => void ler()} disabled={carregando}>
            <RefreshCw className={`w-3 h-3 inline mr-1.5 ${carregando ? "animate-spin" : ""}`} />
            refresh
          </button>
        </div>
        <h1 className="font-display font-bold text-3xl md:text-4xl text-snow mt-4 leading-none">DOG Citizen</h1>
        <p className="text-[13px] text-mist mt-3 max-w-2xl leading-relaxed">
          {txt(t.name)} · {txt(t.reward_dog)} DOG + {txt(t.reward_dc)} DC × {txt(t.max_slots)} slots = {txt(t.pool_dog)} DOG · rune {txt(t.rune_id)} · state <b className="text-snow">{txt(t.state)}</b>
          {" "}· payout <b className="text-snow">{manual ? "manual (like the Drops)" : "Runes batch"}</b> · approval <b className="text-snow">{painel?.auto_approve ? "automatic when clean" : "by an admin"}</b>
        </p>
        <div className="mt-2">
          <button className={botao} onClick={() => {
            const vagas = Number(window.prompt(`New number of slots (now ${txt(t.max_slots)}, max 1000):`) ?? "")
            if (!Number.isInteger(vagas) || vagas <= Number(t.max_slots)) return setAviso("Not changed: type a whole number above the current slots.")
            const pote = vagas * Number(t.reward_dog)
            if (window.confirm(`Raise to ${vagas} slots and a pool of ${pote.toLocaleString("en-US")} DOG? The waitlist moves up in order.`)) void agir({ action: "capacity", max_slots: vagas, pool_dog: pote })
          }}>more slots</button>
        </div>
        {aviso ? <div className="mt-4 border border-lava/50 bg-lava/10 px-3 py-2 font-mono text-[11px] text-snow">{aviso}</div> : null}

        {/* as duas chaves e as decisões pendentes: nada abre com decisão presumida */}
        <div className="mt-6 grid md:grid-cols-2 gap-3">
          <div className={caixa}>
            <div className={rotulo}>switches (server environment)</div>
            <div className="font-mono text-[12px] text-snow mt-2">CAMPAIGN_ENABLED = {String(chaves.CAMPAIGN_ENABLED)}</div>
            <div className="font-mono text-[12px] text-snow">MAINNET_PAYOUTS_ENABLED = {String(chaves.MAINNET_PAYOUTS_ENABLED)}</div>
            <div className="font-mono text-[10px] text-mist mt-2">in campaign window: {String(painel?.in_window)} · opened at: {quando(campanha.opened_at) || "never"}</div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button className={botao} disabled={t.state !== "draft" && t.state !== "paused"} onClick={() => void agir({ action: "campaign_state", to: "open" }, "Reason for opening the campaign:")}>open</button>
              <button className={botao} disabled={t.state !== "open"} onClick={() => void agir({ action: "campaign_state", to: "paused" }, "Reason for pausing:")}>pause</button>
              <button className={botao} disabled={t.state !== "open" && t.state !== "paused"} onClick={() => void agir({ action: "campaign_state", to: "closed" }, "Reason for CLOSING (cannot be reopened):")}>close</button>
            </div>
          </div>
          <div className={caixa}>
            <div className={rotulo}>decisions still pending ({pendentes.length})</div>
            {pendentes.length ? (
              <ul className="mt-2 font-mono text-[11px] text-snow space-y-0.5">{pendentes.map((p) => <li key={p}>· {p}</li>)}</ul>
            ) : (
              <div className="font-mono text-[11px] text-mist mt-2">none: every launch parameter is set</div>
            )}
            <div className="font-mono text-[10px] text-mist mt-2">Rules and missions freeze at the first opening. Set them with action rules_set / mission_set while the campaign is a draft.</div>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 md:grid-cols-6 gap-3">
          <Numero nome="enrolled" valor={t.enrolled} />
          <Numero nome="qualified" valor={t.qualified} nota={`${txt(t.waitlisted)} on the waitlist`} />
          <Numero nome="reserved" valor={t.reserved} nota={`${txt(t.reserved_dog)} DOG`} />
          <Numero nome="approved" valor={t.approved} />
          <Numero nome="sent" valor={t.sent} nota="awaiting confirmation" />
          <Numero nome="paid" valor={t.paid} nota={`${txt(t.paid_dog)} DOG confirmed`} />
        </div>

        {/* a saúde do node e do indexador: o último relatório que o serviço privado gravou */}
        <div className={`${caixa} mt-3`}>
          <div className={rotulo}>node and indexer (last report from the payout service)</div>
          {node.at ? (
            <div className="font-mono text-[11px] text-snow mt-2 space-y-0.5">
              <div>{quando(node.at)} · {rel.ok ? "healthy: same chain, same height" : "NOT healthy: payouts are paused"}</div>
              <div className="text-mist">Bitcoin Core: {txt(obj(rel.node).version)} · {txt(obj(rel.node).chain)} · height {txt(obj(rel.node).blocks)} · pruned {String(obj(rel.node).pruned)}</div>
              <div className="text-mist">ord: height {txt(obj(rel.ord).altura)} · block {curto(obj(rel.ord).hash)}</div>
              {lista(rel.problemas).length ? <div className="text-lava">{(rel.problemas as unknown as string[]).join(" · ")}</div> : null}
            </div>
          ) : (
            <div className="font-mono text-[11px] text-mist mt-2">No report yet. The payout service has not run `health` against this database.</div>
          )}
        </div>

        {/* modo manual (063): a fila "a pagar", como os Drops */}
        {manual ? (
          <>
            <h2 className="font-display font-bold text-xl text-snow mt-8">To pay ({aPagar.length})</h2>
            <p className="font-mono text-[10px] text-mist mt-1">Approved citizens, oldest first. Send the DOG from your wallet to the address (one transaction can pay several), then paste the txid here. The citizen sees it in the DOG Phone.</p>
            <div className="mt-3 space-y-2">
              {aPagar.map((l) => <APagar key={txt(l.allocation)} linha={l} agir={agir} />)}
              {aPagar.length === 0 ? <div className="font-mono text-[11px] text-mist">Nobody waiting.</div> : null}
            </div>
            {pagos.length ? (
              <details className={`${caixa} mt-3`}>
                <summary className={`${rotulo} cursor-pointer`}>paid by hand (last {pagos.length})</summary>
                <div className="mt-2 font-mono text-[10px] text-mist space-y-0.5">
                  {pagos.map((l) => (
                    <div key={txt(l.allocation)} className="flex flex-wrap gap-x-3">
                      <span className="text-snow">@{txt(l.handle) || "?"}</span>
                      <span>{quando(l.paid_at)}</span>
                      <a className="underline" href={`https://mempool.space/tx/${txt(l.txid)}`} target="_blank" rel="noreferrer">{curto(l.txid)}</a>
                      <button className="underline" onClick={() => {
                        const novo = window.prompt("Correct txid:")
                        if (novo) void agir({ action: "paid", allocation: l.allocation, txid: novo.trim() }, "Why is the txid being corrected?")
                      }}>fix txid</button>
                    </div>
                  ))}
                </div>
              </details>
            ) : null}
          </>
        ) : null}

        {/* o cargo Citizen no Discord */}
        <div className={`${caixa} mt-3`}>
          <div className={rotulo}>discord · citizen role</div>
          {discord.enabled ? (
            <>
              <div className="font-mono text-[11px] text-snow mt-2">{devidos.length ? `${devidos.length} citizens linked without the role yet` : "every linked citizen has the role"}</div>
              {devidos.map((x) => <div key={txt(x.account)} className="font-mono text-[10px] text-mist">{txt(x.name) || txt(x.discord_id)} · {txt(x.role_state)} {x.role_error ? `· ${txt(x.role_error)}` : ""}</div>)}
              <button className={`${botao} mt-2`} disabled={!devidos.length} onClick={() => void agir({ action: "discord_retry" })}>give the role again</button>
              <div className="font-mono text-[10px] text-mist mt-2">bot_missing_permissions = drag the bot role above Citizen in Server Settings, Roles. not_in_server = the person left; they join again from the DOG Phone.</div>
            </>
          ) : (
            <div className="font-mono text-[11px] text-mist mt-2">Off: set DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_BOT_TOKEN, DISCORD_GUILD_ID and DISCORD_CITIZEN_ROLE_ID (see lib/citizen/README.md).</div>
          )}
        </div>

        {/* os lotes */}
        <h2 className="font-display font-bold text-xl text-snow mt-8">Payout batches</h2>
        <div className="mt-3 space-y-2">
          {lotes.length === 0 ? <div className="font-mono text-[11px] text-mist">No batch prepared yet. Batches are prepared by the payout service, never from this page.</div> : null}
          {lotes.map((b) => (
            <div key={txt(b.id)} className={caixa}>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-snow">
                <b>{txt(b.state)}</b>
                <span>{txt(b.n)} recipients · {txt(b.network)}</span>
                <span>fee {txt(b.fee_sats)} sats</span>
                <span className="text-mist">manifest {curto(b.hash)}</span>
                {b.txid ? <span className="text-mist">tx {curto(b.txid)}</span> : null}
                {b.approved_by ? <span className="text-mist">approved by {curto(b.approved_by)}</span> : null}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button className={botao} onClick={async () => setLote(obj((await agir({ action: "batch_get", batch: b.id }))?.batch))}>view manifest</button>
                <button className={botao} disabled={b.state !== "built"} onClick={() => {
                  // aprovar é aprovar ESTE hash: quem aprova digita o começo do hash que conferiu
                  const digitado = window.prompt(`Approve the EXACT batch. Type the first 8 characters of the manifest hash you reviewed (${txt(b.hash).slice(0, 4)}…):`)
                  if (digitado && txt(b.hash).startsWith(digitado.trim()) && digitado.trim().length >= 8) void agir({ action: "batch_approve", batch: b.id, hash: b.hash })
                  else setAviso("Not approved: the typed hash does not match this batch.")
                }}>approve exact batch</button>
                <button className={botao} disabled={b.state !== "built" && b.state !== "awaiting_signature"} onClick={() => void agir({ action: "batch_cancel", batch: b.id }, "Reason for cancelling (only before signature):")}>cancel</button>
                <button className={botao} disabled={b.state === "manual_review" || b.state === "cancelled"} onClick={() => void agir({ action: "batch_hold", batch: b.id }, "Reason for stopping this batch for manual review:")}>hold</button>
                <button className={botao} disabled={b.state !== "manual_review"} onClick={() => {
                  const to = window.prompt("Resume to which state? (never ahead of where it stopped): built | awaiting_signature | signed | broadcast_pending | broadcast | confirmed")
                  if (to) void agir({ action: "batch_resume", batch: b.id, to: to.trim() }, "Reason for resuming:")
                }}>resume</button>
              </div>
            </div>
          ))}
          {lote ? (
            <div className={caixa}>
              <div className="flex items-center justify-between">
                <div className={rotulo}>manifest of batch {curto(lote.id)} · hash {txt(lote.manifest_hash)}</div>
                <div className="flex gap-2">
                  <a className={botao} download={`citizen-batch-${txt(lote.manifest_hash).slice(0, 16)}.json`} href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(lote.manifest, null, 2))}`}>export manifest</a>
                  <button className={botao} onClick={() => setLote(null)}>close</button>
                </div>
              </div>
              <pre className="mt-2 max-h-[420px] overflow-auto font-mono text-[10px] text-mist whitespace-pre-wrap break-all">{JSON.stringify({ manifest: lote.manifest, attempts: lote.attempts, utxos: lote.utxos }, null, 2)}</pre>
            </div>
          ) : null}
        </div>

        {/* a fila, na ordem de elegibilidade */}
        <h2 className="font-display font-bold text-xl text-snow mt-8">Eligibility order ({fila.length})</h2>
        <p className="font-mono text-[10px] text-mist mt-1">Order is fixed by the server at the verification request. A slot only moves by a reasoned rejection, and then to the next on the waitlist, in order.</p>
        <div className="mt-3 space-y-2">
          {fila.map((c) => {
            const a = obj(c.allocation)
            const estado = txt(a.state)
            const sinais = lista(c.flags).length + Number(c.event_flags ?? 0) + Number(c.jumps ?? 0)
            return (
              <details key={txt(c.citizen)} className={caixa}>
                <summary className="cursor-pointer flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-snow">
                  <b>#{txt(c.seq)}</b>
                  <span>@{txt(c.handle) || "?"}</span>
                  <span>{a.slot ? `slot ${txt(a.slot)} · ${estado}` : txt(c.state)}</span>
                  <span className="text-mist">{quando(c.submitted_at)}</span>
                  {sinais ? <span className="text-lava">{sinais} signals to review</span> : null}
                </summary>
                <div className="mt-3 grid md:grid-cols-2 gap-3 font-mono text-[10px] text-mist">
                  <div className="space-y-0.5 break-all">
                    <div>login wallet: {txt(c.login_address)}</div>
                    <div>receiving address: {txt(c.payout_address)}{a.address && a.address !== c.payout_address ? ` (frozen: ${txt(a.address)})` : ""}</div>
                    <div>land: {txt(a.land)} · licence: {txt(a.licence)}</div>
                    <div>flags: {JSON.stringify(c.flags)} · flagged events: {txt(c.event_flags)} · position jumps: {txt(c.jumps) || "0"}</div>
                    <div className="pt-2 text-snow">missions</div>
                    {Object.entries(obj(c.missions)).map(([m, e]) => <div key={m}>{m}: {quando(obj(e).at)} {JSON.stringify(obj(e).evidence)}</div>)}
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-snow">reviews and contests</div>
                    {lista(c.reviews).map((r, i) => <div key={i}>[{txt(r.kind)}] {curto(r.author)} · {quando(r.at)}: {txt(r.reason)}</div>)}
                    {lista(c.reviews).length === 0 ? <div>none</div> : null}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button className={botao} disabled={estado !== "reserved"} onClick={() => void agir({ action: "review", allocation: a.id, to: "reviewed" }, "What evidence was reviewed?")}>mark reviewed</button>
                  <button className={botao} disabled={estado !== "reviewed"} onClick={() => void agir({ action: "review", allocation: a.id, to: "approved" }, "Reason for approval (published rule it meets):")}>approve</button>
                  <button className={botao} disabled={estado !== "approved"} onClick={() => void agir({ action: "review", allocation: a.id, to: "reviewed" }, "Reason for withdrawing the approval:")}>unapprove</button>
                  <button className={botao} disabled={!["reserved", "reviewed", "approved"].includes(estado)} onClick={() => void agir({ action: "review", allocation: a.id, to: "rejected" }, "Reason for REJECTION (the citizen will read it and may contest):")}>reject</button>
                  <button className={botao} onClick={() => void agir({ action: "note", citizen: c.citizen }, "Internal note:")}>note</button>
                  <button className={botao} onClick={() => void agir({ action: "contest_reply", citizen: c.citizen }, "Reply to the contest (the citizen will read it):")}>reply to contest</button>
                </div>
              </details>
            )
          })}
          {fila.length === 0 ? <div className="font-mono text-[11px] text-mist">Nobody has requested verification yet.</div> : null}
        </div>

        <h2 className="font-display font-bold text-xl text-snow mt-8">Audit trail (last 40)</h2>
        <div className={`${caixa} mt-3 font-mono text-[10px] text-mist space-y-0.5 max-h-[360px] overflow-auto`}>
          {lista(painel?.audit).map((a) => <div key={txt(a.id)}>{quando(a.at)} · {curto(a.actor)} · <span className="text-snow">{txt(a.action)}</span> · {curto(a.subject)} {JSON.stringify(a.detail)}</div>)}
        </div>
        <p className="font-mono text-[10px] text-mist mt-3">Contests waiting for an answer: {txt(painel?.contests_open) || "0"}.</p>
      </div>
    </AdminShell>
  )
}
