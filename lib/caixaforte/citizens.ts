// A JORNADA DE CADA CITIZEN na caixaforte (17/12/2026, fundador: "mostrar quem vai dando claim... quem já fez o
// quê e o que falta para o claim").
//
// O painel do Citizen (/api/admin/citizen) só lista quem JÁ apertou o claim (enrollment com seq). Quem está no meio
// das missões ficava invisível. Este bloco traz uma linha por inscrito da campanha, em qualquer etapa:
// inscrito -> claim -> aprovado -> pago, com o X, as missões feitas (com horário) e as que faltam.
//
// Só leitura, sem migração: busca as tabelas da 055/066 e junta aqui. A conta é pura (`resumirCitizens`) e testada.
// Vai na rota da operação como mais um bloco `{ ok, dados }`: se falhar, o resto do resumo segue.

import type { SupabaseClient } from '@supabase/supabase-js'
import { CAMPAIGN_ID } from '@/lib/citizen/rules'

const TETO = 10_000
const DIA_MS = 24 * 60 * 60 * 1000

export interface LinhasCitizens {
  missoes: { id: string; ord: number; kind: string; required: boolean; enabled: boolean }[]
  inscricoes: { id: string; account: string; login_address: string; payout_address: string | null; state: string; seq: number | string | null; submitted_at: string | null; created_at: string; updated_at: string }[]
  progresso: { citizen: string; mission: string; state: string; done_at: string }[]
  contas: { id: string; address: string }[]
  perfis: { address: string; handle: string | null }[]
  xs: { account: string; x_handle: string; x_created_at: string; followers: number | null; linked_at: string }[]
  /** o Discord vinculado (066, dogcity_citizen_discord): nome, id e se o bot já deu o cargo */
  discords?: { account: string; discord_id: string; discord_name: string | null; role_state: string; linked_at: string }[]
  alocacoes: { citizen: string; slot: number; state: string; amount_dog: number | string; address: string; approved_at: string | null; paid_txid: string | null; paid_at: string | null }[]
  /** x.min_age_days da regra em vigor (null = sem conferência de idade) */
  xIdadeMinDias: number | null
}

export type EtapaCitizen = 'inscrito' | 'claim' | 'aprovado' | 'pago' | 'espera' | 'recusado'

const n = (v: unknown): number => {
  const x = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(x) ? x : 0
}

function etapa(state: string, aloc: LinhasCitizens['alocacoes'][number] | undefined): EtapaCitizen {
  if (state === 'rejected' || aloc?.state === 'rejected') return 'recusado'
  if (aloc?.paid_txid) return 'pago'
  if (aloc && aloc.state !== 'reserved' && aloc.state !== 'reviewed' && aloc.state !== 'manual_review') return 'aprovado'
  if (state === 'waitlisted') return 'espera'
  if (state === 'submitted' || aloc) return 'claim'
  return 'inscrito'
}

export function resumirCitizens(l: LinhasCitizens, agora: number) {
  const missoes = [...l.missoes].filter((m) => m.enabled).sort((a, b) => a.ord - b.ord)
  const obrigatorias = missoes.filter((m) => m.required).map((m) => m.id)
  const endereco = new Map(l.contas.map((c) => [c.id, c.address]))
  const handle = new Map(l.perfis.map((p) => [p.address, p.handle]))
  const xDe = new Map(l.xs.map((x) => [x.account, x]))
  const discordDe = new Map((l.discords ?? []).map((d) => [d.account, d]))
  const alocDe = new Map(l.alocacoes.map((a) => [a.citizen, a]))
  const feitasDe = new Map<string, Map<string, string>>()
  for (const p of l.progresso) {
    if (p.state !== 'done') continue
    let m = feitasDe.get(p.citizen)
    if (!m) feitasDe.set(p.citizen, (m = new Map()))
    m.set(p.mission, p.done_at)
  }

  const pessoas = l.inscricoes.map((e) => {
    const conta = endereco.get(e.account) ?? e.login_address
    const x = xDe.get(e.account)
    const dc = discordDe.get(e.account)
    const idadeX = x ? Math.floor((agora - Date.parse(x.x_created_at)) / DIA_MS) : null
    const feitas = feitasDe.get(e.id) ?? new Map<string, string>()
    const aloc = alocDe.get(e.id)
    const ultima = [...feitas.entries()].sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))[0]
    const faltam = obrigatorias.filter((id) => !feitas.has(id))
    return {
      handle: handle.get(conta) ?? null,
      carteira: conta,
      x: x ? { handle: x.x_handle, idadeDias: idadeX, seguidores: x.followers, ok: l.xIdadeMinDias == null || (idadeX ?? 0) >= l.xIdadeMinDias } : null,
      discord: dc ? { nome: dc.discord_name, id: dc.discord_id, cargo: dc.role_state, em: dc.linked_at } : null,
      inscritoEm: e.created_at,
      etapa: etapa(e.state, aloc),
      ordem: e.seq == null ? null : n(e.seq),
      claimEm: e.submitted_at,
      // carteira de recebimento: a congelada na alocação quando existe, senão a informada na inscrição
      recebe: aloc?.address ?? e.payout_address,
      vaga: aloc ? aloc.slot : null,
      valor: aloc ? n(aloc.amount_dog) : null,
      aprovadoEm: aloc?.approved_at ?? null,
      txid: aloc?.paid_txid ?? null,
      pagoEm: aloc?.paid_at ?? null,
      feitas: Object.fromEntries([...feitas.entries()].filter(([id]) => missoes.some((m) => m.id === id))),
      faltam,
      ultimaMissao: ultima ? { id: ultima[0], em: ultima[1] } : null,
      // a última vez que algo dele mudou: a última missão, o claim ou a inscrição
      ativoEm: [ultima?.[1], e.submitted_at, e.updated_at, e.created_at].filter(Boolean).sort().pop() ?? e.created_at,
    }
  })
  // quem está mais perto do claim primeiro; empate: quem se mexeu por último
  const peso: Record<EtapaCitizen, number> = { claim: 0, aprovado: 1, inscrito: 2, espera: 3, pago: 4, recusado: 5 }
  pessoas.sort((a, b) => peso[a.etapa] - peso[b.etapa] || a.faltam.length - b.faltam.length || Date.parse(b.ativoEm) - Date.parse(a.ativoEm))

  const conta = (e: EtapaCitizen) => pessoas.filter((p) => p.etapa === e).length
  return {
    missoes: missoes.map((m) => ({ id: m.id, ord: m.ord, kind: m.kind, obrigatoria: m.required })),
    funil: {
      inscritos: pessoas.length,
      xOk: pessoas.filter((p) => p.x?.ok).length,
      discord: pessoas.filter((p) => p.discord).length,
      missoesCompletas: pessoas.filter((p) => p.faltam.length === 0).length,
      claim: conta('claim'),
      aprovados: conta('aprovado'),
      pagos: conta('pago'),
      espera: conta('espera'),
      recusados: conta('recusado'),
    },
    // quantas pessoas fizeram cada missão: mostra onde a galera trava
    porMissao: Object.fromEntries(missoes.map((m) => [m.id, pessoas.filter((p) => m.id in p.feitas).length])),
    pessoas,
  }
}

export type ResumoCitizens = ReturnType<typeof resumirCitizens>

async function linhas<T>(q: PromiseLike<{ data: T[] | null; error: { message: string } | null }>, nome: string): Promise<T[]> {
  const { data, error } = await q
  if (error) throw new Error(`${nome}: ${error.message}`)
  return data ?? []
}

export async function lerCitizens(db: SupabaseClient, agora = Date.now(), campanha = CAMPAIGN_ID): Promise<ResumoCitizens> {
  const [missoes, inscricoes, alocacoes, campanhas] = await Promise.all([
    linhas(db.from('dogcity_citizen_mission_def').select('id, ord, kind, required, enabled').eq('campaign_id', campanha).limit(200), 'missões'),
    linhas(db.from('dogcity_citizen_enrollment').select('id, account, login_address, payout_address, state, seq, submitted_at, created_at, updated_at').eq('campaign_id', campanha).limit(TETO), 'inscrições'),
    linhas(db.from('dogcity_citizen_allocation').select('citizen, slot, state, amount_dog, address, approved_at, paid_txid, paid_at').eq('campaign_id', campanha).limit(TETO), 'alocações'),
    linhas(db.from('dogcity_citizen_campaign').select('rules_version').eq('id', campanha).limit(1), 'campanha'),
  ])
  const ids = inscricoes.map((e) => e.id)
  const contasIds = [...new Set(inscricoes.map((e) => e.account))]
  const versao = (campanhas[0] as { rules_version?: number } | undefined)?.rules_version
  const [progresso, contas, xs, discords, regras] = await Promise.all([
    ids.length ? linhas(db.from('dogcity_citizen_mission_progress').select('citizen, mission, state, done_at').in('citizen', ids).limit(TETO), 'progresso') : [],
    contasIds.length ? linhas(db.from('dogcity_phone_account').select('id, address').in('id', contasIds).limit(TETO), 'contas') : [],
    contasIds.length ? linhas(db.from('dogcity_citizen_x').select('account, x_handle, x_created_at, followers, linked_at').in('account', contasIds).limit(TETO), 'x') : [],
    contasIds.length ? linhas(db.from('dogcity_citizen_discord').select('account, discord_id, discord_name, role_state, linked_at').in('account', contasIds).limit(TETO), 'discord') : [],
    versao == null ? [] : linhas(db.from('dogcity_citizen_campaign_rule').select('config').eq('campaign_id', campanha).eq('version', versao).limit(1), 'regra'),
  ])
  const enderecos = [...new Set([...(contas as { address: string }[]).map((c) => c.address), ...inscricoes.map((e) => e.login_address)])]
  const perfis = enderecos.length ? await linhas(db.from('dogcity_profiles').select('address, handle').in('address', enderecos).limit(TETO), 'perfis') : []
  const cfg = (regras[0] as { config?: { x?: { min_age_days?: unknown } } } | undefined)?.config
  const idade = Number(cfg?.x?.min_age_days)
  return resumirCitizens(
    {
      missoes, inscricoes, progresso, contas, perfis, xs, discords, alocacoes,
      xIdadeMinDias: Number.isFinite(idade) && idade > 0 ? idade : null,
    } as LinhasCitizens,
    agora,
  )
}
