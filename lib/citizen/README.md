# lib/citizen: DOG Citizen e a campanha Founding Citizens, Season 01 (30/11/2026)

Missões verificadas na DOG CITY, uma credencial de participação e a infraestrutura para distribuir DOG nativo (Runes) a
quem for selecionado. **Tudo nasce desligado**: `CAMPAIGN_ENABLED` e `MAINNET_PAYOUTS_ENABLED` ausentes, campanha em
`draft`, migração 055 NÃO APLICADA. Nenhum DOG se moveu e nada aqui foi provado em mainnet.

Quatro coisas separadas, cada uma com a sua tabela e o seu estado: **progresso das missões**, **qualificação** (o selo
DOG Citizen), **seleção** entre as vagas e **pagamento**.

| Arquivo | O que é |
|---|---|
| `supabase/migrations/055_dogcity_citizen.sql` | 20 tabelas `dogcity_citizen_*` e as funções atômicas. As invariantes de dinheiro moram AQUI |
| `rules.ts` | regras puras: configuração e pendências, plausibilidade do rastro, conta do vídeo, mensagem assinada, etapas da tela |
| `service.ts` | recebe o endereço da SESSÃO e chama o SQL; nada confia no corpo do pedido |
| `http.ts`, `deps.ts` | as rotas (Request/Response) e os fios de verdade (sessão `dg_wallet`, freios, `verifyOwnership`, registro de lotes, portão de admin) |
| `payout/bitcoin.ts`, `runestone.ts` | endereço, transação, PSBT sem assinatura; runestone: codificar, decifrar e simular a alocação |
| `payout/lote.ts`, `verificar.ts` | o construtor do lote e o verificador independente (parte dos bytes) |
| `payout/node.ts`, `operador.ts` | as portas para Bitcoin Core e ord, a conferência de saúde, e os quatro passos do serviço privado |
| `supabase/migrations/064_dogcity_citizen_x.sql`, `x.ts` | o login com o X: uma conta do X (pelo id numérico) por cidadão, e a trava no banco que não deixa submeter sem ela quando `x.required` |
| `scripts/citizen/payout.ts` | a linha de comando do operador (roda ao lado do node; sem chave, sem porta aberta) |
| `app/admin/citizen/page.tsx` | o painel administrativo (`/admin/citizen`, atrás do portão de `lib/admin/gate.ts`) |

## Rotas

Sessão = cookie `dg_wallet` (a mesma do DOG Phone). Mesma origem, JSON com teto, freio por IP e por conta, sem cache.

| Rota | O que faz |
|---|---|
| `GET /api/dogcity/citizen` | totais públicos (reservadas, aprovadas, pagas, separadas), missões e, com sessão, o estado do cidadão |
| `POST /api/dogcity/citizen` | `enroll` (handle + versão dos termos), `check` (terreno, licença, post), `submit`, `contest` |
| `POST /api/dogcity/citizen/wallet` | `challenge` e `prove`: a prova de controle do endereço de recebimento de Runes |
| `POST /api/dogcity/citizen/presence` | o rastro de posição que o jogo informa |
| `POST /api/dogcity/citizen/event` | interação (`interact`) e início de player (`play_start`) |
| `GET /api/dogcity/citizen/link` | o endpoint de saída: registra o clique e redireciona para um link OFICIAL da lista da missão |
| `POST /api/dogcity/citizen/video` | `start`, `beat`, `finish` da sessão de reprodução |
| `GET /api/dogcity/citizen/x/start` | abre o login com o X (OAuth 2.0 com PKCE S256): sessão obrigatória, mesma origem, 302 para `x.com` |
| `GET /api/dogcity/citizen/x/callback` | a volta do X: consome o `state` (uma vez, só do mesmo cidadão), lê a conta, revoga o token e vincula |
| `GET/POST /api/admin/citizen` | o painel e as ações administrativas (404 para quem não é admin) |

O navegador nunca escreve progresso validado, aprovação, valor, endereço congelado nem estado de pagamento.

## O que é verificado, e o que não é

**A cidade não tem posição autoritativa.** O multijogador (Supabase Realtime) só repassa a pose que cada cliente diz
ter (`src/social/rede.ts` no jogo). O servidor confere PLAUSIBILIDADE: a hora de cada amostra é a dele, o rastro não aceita
"passado inventado", trecho mais rápido que `presence.max_speed_mps` conta como salto e zera a permanência, e interagir
pede `presence.dwell_s` segundos contínuos na zona com amostra recente. Um cliente adulterado ainda pode forjar um caminho
plausível. Por isso salto e evento sinalizado não rejeitam ninguém sozinhos: vão para a revisão, que é obrigatória antes
de qualquer pagamento.

**Vídeo (Kraken e Sphere): comprova sinais de reprodução, não atenção humana.** Regras:

- a sessão é emitida pelo servidor e liga cidadão, missão, vídeo e versão; uma viva por cidadão (a segunda aba toma a vez);
- cada batida credita no máximo o tempo que passou NO SERVIDOR desde a anterior (× `max_rate`, + 750 ms), até `beat_max_s`;
- trecho repetido não conta duas vezes (união de intervalos); pulo, pausa e espera de rede não entram;
- aba oculta não conta (`hidden_counts: false`: o navegador segura temporizador e vídeo de aba escondida);
- velocidade acima de `max_rate` (1,05) não conta; fora da zona não conta e a contagem continua ao voltar;
- a sessão sobrevive a queda de conexão por `resume_s` (2 h); `ended` do player não vale nada sozinho;
- conclui com cobertura ≥ `min_coverage` (0,97); sem câmera, sem microfone;
- só vídeo servido pela própria página (`<video>`): embed do X ou do YouTube não é elegível para missão de vídeo.

**Terreno e licença** vêm de `standingDaCarteira` (só leitura, `apply: false`): `lotsFrom: 'mint'` é lote mintado que a
carteira guarda agora; `'snapshot'` é o lote atribuído no registro selado. A regra da campanha (`land.accept`) diz qual
conta. A posse é conferida ao marcar a missão, de novo na submissão e de novo na revisão, e cada conferência deixa um
retrato em `dogcity_citizen_asset_snapshot`. Cada lote e cada licença respaldam no máximo UMA alocação viva.
**Limite:** o registro responde "agora", não "no bloco N". Um snapshot preso a um bloco pede um export do mint.

**Carteira não é pessoa.** Uma conta, um endereço de recebimento e um cidadão não recebem duas vezes; isso não prova
100 pessoas únicas. Não há coleta de documento nem fingerprint. IP compartilhado não é motivo de rejeição.

## Seleção

Proposta implementada (a confirmar em `selection.criterion`): os primeiros `max_slots` válidos pela ordem em que o
servidor aceita o pedido de verificação. `dogcity_citizen_submit` trava a linha da campanha, tira o número de um contador
e reserva a vaga e o orçamento na mesma transação. Sem vaga, lista de espera na sua posição. Rejeição pede motivo, libera
a vaga e promove a fila em ordem. Uma demora na transferência nunca libera vaga. O candidato vê o motivo e pode contestar.

## Pagamento

Bitcoin Core valida Bitcoin e transmite; ord diz quanto de cada Rune há em cada saída. O node aceitar a transação não
prova a transferência de Runes: são dois níveis e os dois são conferidos.

**Desenho.** Uma transação por lote: N destinatários (postagem aprovada cada), uma saída de troco no endereço da
campanha (BTC e DOG que sobrar), um OP_RETURN com UM edict `{ rune, amount, output: N+2 }` e `Pointer = N`. Um edict com
`output` igual ao número de saídas dá `amount` a cada saída não OP_RETURN, em ordem; o runestone tem 16 bytes para
qualquer N. O `ord wallet split` (desde a 0.21.3) grava um edict por destinatário e passa do limite padrão de 83 bytes
com 10 destinatários; só segue com `--no-limit`. `payout.ts splitfile <lote>` gera o splitfile equivalente para quem
preferir essa rota (em lotes de até 9, ou fora da política padrão de retransmissão).

**Passos** (`scripts/citizen/payout.ts`, na máquina do node):

1. `inspect`: só leitura. Versões, rede, sincronia, a Rune no indexador, e se node e ord estão na mesma cadeia.
2. `balance`: DOG confirmado e BTC limpo da carteira da campanha (`scantxoutset` + `POST /outputs`).
3. `prepare`: monta e verifica o lote, trava os UTXOs, grava manifesto e PSBT. Não assina, não transmite.
4. Um admin confere destinatários, quantidades, taxa e troco e aprova o hash EXATO do manifesto em `/admin/citizen`.
5. A carteira da campanha assina a PSBT, sem transmitir.
6. `signed <lote> <arquivo.hex>`: confere que é a transação aprovada (mesmo txid), reconfere os fatos, testa a aceitação
   no node (`testmempoolaccept`) e grava. Não transmite.
7. `broadcast <lote>`: grava `broadcast_pending`, envia, grava `broadcast`. Em mainnet só com `MAINNET_PAYOUTS_ENABLED=true`.
8. `monitor --loop 60`: confirmações, reorganização, conflito, despejo e a conferência final no indexador. Só então `confirmed`.

O lote PARA (sem improvisar) quando: node ou indexador fora, atrasado ou em cadeias diferentes; a Rune não confere no
indexador; a taxa estimada passa do limite aprovado; falta DOG ou falta BTC (nunca se desconta DOG da recompensa);
aparece inscrição ou outra Rune numa entrada; o destinatário não é o endereço congelado.

## Recuperação

- **Resposta do envio perdida ou processo caído:** rode `broadcast <lote>` de novo. Ele pergunta ao node pela MESMA
  transação antes de reenviar, e o que reenvia é o mesmo hex. Nunca nasce uma segunda transação.
- **Saiu da mempool:** o monitor reenvia a mesma transação; se o node recusar, o lote vai para `manual_review`.
- **Entrada gasta por fora (conflito) ou indexador creditando diferente do aprovado:** `manual_review`. As alocações, os
  itens e as travas continuam do lote; nenhum pagamento novo se abre.
- **Reorganização depois de confirmado:** `manual_review`; a tela volta de "recebido" para "em revisão". Um admin devolve
  o lote a `broadcast` e o monitor confirma de novo. Retomar nunca pula adiante do estado em que o lote parou.
- **Taxa baixa (RBF):** com o lote parado, `dogcity_citizen_tx_replace` registra a substituta ligada à original; ela
  volta a `built` e pede NOVA aprovação e nova assinatura. A montagem da substituta ainda é manual (não há comando).
- **Cancelar:** só antes da assinatura. Depois de assinada a transação existe e pode ser enviada por quem a tem.

## Backup

- O banco (Supabase) é a fonte da verdade: manifesto, PSBT, transação assinada, tentativas e auditoria.
- `CITIZEN_PAYOUT_DIR` (padrão `~/.local/share/dogdata/citizen-payout`, modo 0700) guarda cópia local do manifesto, da
  PSBT e da assinada, gravada ANTES de cada passo seguir. Entra no backup da máquina do operador.
- A seed da carteira da campanha fica com o operador, fora deste código e deste repositório.
- Antes de cada lote: exportar o manifesto pelo painel e guardar junto do registro da aprovação.

## Testes

Tudo em ambiente isolado: Postgres em memória (PGlite) com o SQL de verdade, rede `regtest`, chaves geradas na hora e uma
Rune de teste. Nenhum DOG de verdade.

```
PGLITE=<.../@electric-sql/pglite/dist/index.js> npx tsx --test \
  lib/citizen/rules.test.ts lib/citizen/x.test.ts lib/citizen/citizen.sql.test.ts \
  lib/citizen/payout/payout.test.ts lib/citizen/payout/operador.sql.test.ts     # 50 testes
```

Sem `PGLITE` os testes de SQL são PULADOS e não valem como aprovados.

**Não provado:** um `ord` de verdade interpretando o runestone (o indexador dos testes é simulado, com o mesmo código de
alocação do verificador; o decodificador é conferido contra `scripts/runestone.py`); assinatura por carteira de verdade
(Xverse, UniSat, Bitcoin Core); as rotas do Next contra o Supabase; concorrência entre conexões (o PGlite tem uma só: a
trava `for update` da campanha é o que serializa no Postgres); qualquer coisa em mainnet.

## Antes de abrir (checklist)

1. Decidir cada pendência abaixo e gravar com `rules_set` e `mission_set` (o painel lista o que falta).
2. Rodar `payout.ts inspect` no node e conferir versões, índices e que `mesma_cadeia.ok` é `true`.
3. Ensaiar um lote em regtest com `ord` de verdade (etch de uma Rune de teste, `prepare`, assinar, `broadcast`, `monitor`).
4. Aplicar a 055 e depois a 064 no SQL Editor (aditivas; rollback em `064_dogcity_citizen_x_rollback.sql` e
   `055_dogcity_citizen_rollback.sql`, nessa ordem, que recusam rodar com dados).
4a. Login com o X: no app do X (developer.x.com), OAuth 2.0 ligado, tipo "Web App" (cliente confidencial), callback
   `https://play.dogcity.space/api/dogcity/citizen/x/callback`; na Vercel `X_CLIENT_ID` e `X_CLIENT_SECRET`
   (`CITIZEN_X_REDIRECT` só se a volta for outra); crédito na conta da API (sem crédito o X responde 402 e o login falha
   com `x_failed`, nunca aprova). Sem as chaves o botão responde `x_unavailable`.
5. Publicar este repositório; depois o jogo (`dogcity-mundo`, `src/cidadao/`).
6. Carteira da campanha: confirmar o saldo com `payout.ts balance` (1.000.000 DOG confirmados e a reserva de BTC).
7. `CAMPAIGN_ENABLED=true` e abrir pelo painel. As regras e as missões congelam nessa hora.
8. Só para o primeiro lote real, com destinatários, quantidades, taxa, troco e manifesto aprovados: `MAINNET_PAYOUTS_ENABLED=true`.

## Decisões pendentes (a campanha não abre com nenhuma em null)

| Parâmetro | O que é |
|---|---|
| `starts_at`, `ends_at` | início e encerramento |
| `terms_version`, `review.rules_url` | os termos e a página pública de regras |
| `holder.required`, `min_dog`, `block` | exige saldo mínimo de DOG? quanto e em que bloco. **Sem fonte de saldo por bloco ligada**: se `true`, recusa com `holder_unavailable` |
| `land.accept`, `land.snapshot_block` | `['mint']` ou também o lote atribuído (`'snapshot'`); o bloco de referência declarado |
| `licence.tiers`, `registry_version` | categorias que contam (`personal`, `commercial`, `patron`) |
| `campaign_wallet.address` | a carteira DEDICADA da campanha (segwit: `bc1q` ou `bc1p`) |
| `fees.btc_reserve_sats`, `max_fee_sats_per_batch`, `max_fee_rate` | a reserva em BTC e os tetos de taxa |
| `payout.postage_sats`, `confirmations` | sats por saída (≥ 546 se houver endereço legado; 330 só com taproot/segwit) e confirmações |
| `selection.criterion`, `review.contest_days` | o critério final dos 100 e o prazo de contestação |
| `x.required` | exige a conta do X? Com `true`, uma conta do X por cidadão e os três limites abaixo |
| `x.created_before`, `x.min_followers`, `x.min_posts` | a conta do X criada antes de quando, com quantos seguidores e quantos posts no mínimo (conferidos uma vez, no vínculo) |
| `mission.kraken_hq.videos`, `mission.sphere.videos` | o vídeo elegível de cada uma (`id`, `version`, `duration_s`) |

Candidatos de vídeo já servidos pelo jogo: Kraken `kraken_dog_home` (52,8 s, oficial). Sphere: `dog_army` (48,3 s),
`runestone` (31,4 s), `runestone_mar` (32,4 s), `dog_born` (115,7 s), `runes_will_win` (135,2 s), `dog_history` (172,0 s),
`binance_social_club` (181,1 s), `dog_vs_bear` (10,0 s).
