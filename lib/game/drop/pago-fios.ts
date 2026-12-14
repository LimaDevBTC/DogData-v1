// DROP PAGO, os fios de fora (pago.ts tem a regra e os testes): o explorador da transação e a issue do GitHub.
//
// O explorador: os mesmos dois da varredura da licença em BTC (lib/dog/licence-btc-sweep.ts), mempool.space primeiro e
// blockstream.info de reserva, 8 s cada. A transação recém transmitida pode estar num e ainda não no outro: "não
// existe" só quando todos que responderam disseram 404; se nenhum respondeu, lança (a rota diz explorer_unavailable).
//
// O GitHub: a issue vai para o dogcity-mundo (PRIVADO: este repositório do DogData é público), com os labels grok-bot e
// drop-pago e ATRIBUÍDA ao fundador já na criação. A atribuição é o aviso para o Grok Bot (fundador, 14/12).
// O token é um fine-grained da conta do fundador, só com Issues (leitura e escrita) no dogcity-mundo:
//   DROP_PAGO_GITHUB_TOKEN   obrigatório para abrir a issue (sem ele, o drop é marcado e a issue volta github_unconfigured)
//   DROP_PAGO_REPO           opcional, padrão LimaDevBTC/dogcity-mundo
//   DROP_PAGO_RESPONSAVEL    opcional, padrão LimaDevBTC
import { EXPLORERS } from '@/lib/dog/licence-btc-sweep'
import { issueEhDoSlot, txEsploraDe, type GithubDropPago, type TxEsplora } from './pago'

type Busca = (url: string, init?: RequestInit) => Promise<Response>

const TEMPO_MS = 8_000

export async function txDoExplorador(txid: string, busca: Busca = fetch, exploradores: readonly string[] = EXPLORERS): Promise<TxEsplora | null> {
  let naoAcharam = 0
  for (const base of exploradores) {
    try {
      const r = await busca(`${base}/tx/${txid}`, { signal: AbortSignal.timeout(TEMPO_MS), cache: 'no-store' })
      if (r.status === 404 || r.status === 400) {
        naoAcharam++
        continue
      }
      if (!r.ok) continue
      const tx = txEsploraDe(await r.json(), txid)
      if (tx) return tx
    } catch {
      // fora do ar ou passou do tempo: tenta o próximo
    }
  }
  if (naoAcharam === exploradores.length) return null
  throw new Error('explorer_unavailable')
}

const RE_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const RE_LOGIN = /^[A-Za-z0-9-]{1,39}$/

export function githubDropPago(env: Record<string, string | undefined> = process.env, busca: Busca = fetch): GithubDropPago {
  const token = env.DROP_PAGO_GITHUB_TOKEN?.trim() ?? ''
  const repo = env.DROP_PAGO_REPO?.trim() || 'LimaDevBTC/dogcity-mundo'
  const responsavel = env.DROP_PAGO_RESPONSAVEL?.trim() || 'LimaDevBTC'
  const configurado = token.length >= 20 && RE_REPO.test(repo) && RE_LOGIN.test(responsavel)
  const cabecalho = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'dogdata-drop-pago',
  }
  const api = `https://api.github.com/repos/${repo}/issues`
  return {
    configurado,
    async issueDoSlot(slot) {
      // as 100 issues drop-pago mais novas, abertas ou fechadas: um slot só ganha issue no dia em que é pago
      const r = await busca(`${api}?labels=drop-pago&state=all&per_page=100&sort=created&direction=desc`, {
        headers: cabecalho, signal: AbortSignal.timeout(TEMPO_MS), cache: 'no-store',
      })
      if (!r.ok) throw new Error(`github ${r.status}`)
      const lista = (await r.json()) as unknown
      if (!Array.isArray(lista)) throw new Error('github: resposta inesperada')
      for (const i of lista as Array<Record<string, unknown>>) {
        if (i.pull_request) continue
        if (issueEhDoSlot(typeof i.body === 'string' ? i.body : null, slot) && typeof i.html_url === 'string') return i.html_url
      }
      return null
    },
    async abrir(titulo, corpo) {
      const r = await busca(api, {
        method: 'POST',
        headers: { ...cabecalho, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: titulo, body: corpo, labels: ['grok-bot', 'drop-pago'], assignees: [responsavel] }),
        signal: AbortSignal.timeout(TEMPO_MS),
      })
      if (r.status !== 201) throw new Error(`github ${r.status}`)
      const i = (await r.json()) as Record<string, unknown>
      if (typeof i.html_url !== 'string') throw new Error('github: resposta inesperada')
      return i.html_url
    },
  }
}
