# lib/citizen: DOG Citizen e a campanha Founding Citizens, Season 01 (30/11/2026)

## Desde 07/12/2026: o Citizen é o ONBOARDING (migração 066, escrita como 063)

Virar Citizen = **ter um terreno, uma licença e cumprir as missões**: as dez da 055 e quatro visitas da 066 (14 no total).
Os **50 primeiros** Citizens ganham **20.000 $DOG cada (1.000.000 no total) + 500 DC Points + o cargo Citizen no Discord**. O que a 066 muda (só o X da 064 sai, ver abaixo):

| | Antes (055) | Agora (066, a próxima versão da regra da founding_s01) |
|---|---|---|
| Pagamento | lote em Runes no node, 17 parâmetros para abrir | **manual, como os Drops**: o fundador envia e cola o txid em `/admin/citizen` → "To pay" |
| Endereço de recebimento | segunda assinatura obrigatória | a **carteira da sessão** (a que assinou o login e guarda o lote); provar outro continua possível |
| Aprovação | sempre pelo admin (reserved → reviewed → approved) | **automática** quando o cadastro não tem sinal; com sinal, o admin revisa como antes |
| DC Points | nenhum | **500**, na aprovação, uma vez por carteira (`kind earn`, `source citizen`, `ref once:citizen`), fora do teto diário de 480 |
| Discord | nada | login com Discord no DOG Phone; o bot põe a pessoa no servidor e dá o cargo Citizen na aprovação |
| X (08/12) | nada | **obrigatório antes de entrar**: um X por Citizen, para sempre, com pelo menos **90 dias** de conta (`rules.x`); o filtro contra quem faria outra carteira para cumprir as missões de novo |
| Datas | `starts_at` e `ends_at` obrigatórias | opcionais: vale desde que abre, até fechar ou acabar o orçamento |
| Vídeos das missões | sem vídeo (missão bloqueada) | Kraken `kraken_dog_home` (52,8 s), Sphere `dog_army` (48,3 s) |
| Missões | dez | **+4 visitas** (`interact`, alvo `visit_point`, a regra da Catedral): `satoshi_plaza` (0, 40, r 120), `ord_museum` (467,65, -270, r 70), `casino_palace` (304,06, 304,06, r 90), `goal_arena` (3067,78, 822,01, r 150). O ponto fica na porta de cada lugar (`vista.jogador` do catálogo do jogo) |
| Missão 15 (067, 17/12) | — | **`unisat`** (`interact`, alvo `unihexa`, a regra da Xverse): abrir o telão da UniHexa no andar "Runes · UniHexa" da UNISAT HQ (-323,28, -444,96, r 80). Obrigatória e a última. A 067 só insere com a campanha ainda fechada |

O modo de pagamento é regra da campanha (`payout.mode`): `manual` ou `batch`. Com `batch` (ou sem o campo) tudo é como na
055: as pendências, o lote, o painel. Nada do caminho do lote foi removido.

### Para ligar (o fundador)

1. Aplicar a **055** (se ainda não foi) e depois a **066** no SQL Editor. A 066 confere que a 055 e a 042 existem e grava a
   regra nova como a próxima versão se a campanha nunca abriu e não tem inscrição, mesmo que a versão em vigor seja do admin
   (na produção de 14/12 é a v2 de 09/12; vira a v3). Aberta ou com inscritos, a regra em vigor fica como está.
   **Um X só:** a 066 aposenta a 064. Os vínculos de `dogcity_citizen_x_link` (0 na produção) passam para `dogcity_citizen_x`
   pela conta, e as tabelas e funções da 064 são apagadas. Depois da 066 o rollback da 064 se recusa a rodar.
2. Vercel do DogData: `CAMPAIGN_ENABLED=true`.
3. `/admin/citizen` → **open** (as pendências mostram "none").
4. **X (obrigatório, conta com 90 dias ou mais)**: as 2 chaves abaixo. Sem elas, com `x.required = true`, ninguém entra (`x_unavailable`):
   ligue o X antes de abrir, ou grave `x.required = false` com `rules_set`.
4b. Discord (opcional; sem ele o botão some e o resto funciona): as 5 chaves abaixo. O jogo hoje mostra só o convite.
5. Pagar: `/admin/citizen` → **To pay** → enviar 20.000 DOG ao endereço → colar o txid → **mark paid**. Uma transação pode
   pagar vários. Errou o txid: "fix txid" (pede motivo).

Vagas: a 055 criou 100 vagas x 10.000; a 066 (só se a campanha nunca abriu) passa para 50 vagas x 20.000 = 1.000.000 DOG. **more slots** no painel aumenta (até 1.000) e promove a lista de
espera em ordem, aprovando sozinho quem está limpo.

### Discord: o app e o bot (uma vez, pelo dono do servidor)

1. https://discord.com/developers/applications → **New Application** ("DOG CITY").
2. **OAuth2** → Redirects: `https://dogcity.space/api/dogcity/citizen/discord/callback`,
   `https://www.dogcity.space/api/dogcity/citizen/discord/callback`, `https://play.dogcity.space/api/dogcity/citizen/discord/callback`.
   Copiar **Client ID** e **Client Secret**.
3. **Bot** → Reset Token → copiar o **token**. Nenhuma intent privilegiada é necessária (o bot só usa REST).
4. Pôr o bot no servidor: `https://discord.com/oauth2/authorize?client_id=<CLIENT_ID>&scope=bot&permissions=268435457`
   (Manage Roles + Create Instant Invite).
5. Server Settings → Roles: criar **Citizen** e arrastar o cargo do bot para **acima** do Citizen (senão:
   `bot_missing_permissions`). Ativar o Developer Mode do Discord e copiar o ID do servidor e o ID do cargo.
6. Vercel do DogData: `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`,
   `DISCORD_CITIZEN_ROLE_ID` e, opcional, `DISCORD_INVITE_URL` (o convite público, mostrado se o bot não conseguir pôr a pessoa
   no servidor). Outro host de volta: `DISCORD_REDIRECT_HOSTS` (separados por vírgula, cada um também nos Redirects).

Fluxo: o DOG Phone abre `GET /api/dogcity/citizen/discord` numa aba nova → Discord (escopos `identify guilds.join`) → volta em
`/callback` → vincula (um Discord por conta, `dogcity_citizen_discord`) → põe no servidor (com o cargo se já é Citizen) →
página curta. Quem vincula antes de se formar recebe o cargo na aprovação; se o bot falhar, ele tenta de novo quando a pessoa
abre a tela (a cada 10 min no máximo) ou pelo botão **give the role again** do painel. O token do usuário não é guardado.

### X: o app (uma vez; 08/12, pedido do Vava: "senão ela vai fazendo outra conta pra pegar os DOG")

1. https://developer.x.com → Projects & Apps → o app da DOG CITY → **User authentication settings** → **OAuth 2.0**, tipo
   **Web App** (cliente confidencial), permissão **Read**. Website: `https://dogcity.space`.
2. Callback URIs: `https://dogcity.space/api/dogcity/citizen/x/callback`, `https://www.dogcity.space/api/dogcity/citizen/x/callback`,
   `https://play.dogcity.space/api/dogcity/citizen/x/callback` (os mesmos hosts do Discord; `DISCORD_REDIRECT_HOSTS` vale para os dois).
3. Copiar o **OAuth 2.0 Client ID** e o **Client Secret** (não a API Key/Secret do OAuth 1.0a).
4. Vercel do DogData: `X_CLIENT_ID`, `X_CLIENT_SECRET`.

Fluxo: o DOG Phone abre `GET /api/dogcity/citizen/x` numa aba nova (com a sessão da carteira) → X (OAuth 2.0 + PKCE, escopos
`users.read tweet.read`) → volta em `/x/callback` → confere o `state` assinado e o cookie de uso único do mesmo navegador →
troca o código → **uma** leitura de `GET /2/users/me` (id, @, `created_at`, seguidores) → vincula (`dogcity_citizen_x`: um X por
conta e uma conta por X, para sempre; trocar só pelo suporte) → página curta. O token do X não é guardado. Conta com menos de
`x.min_age_days` dias fica vinculada mas não entra (`x_too_new`); o jogo mostra quantos dias faltam. Custo: uma leitura paga
do X por conexão (no pay-per-use de 12/2026, cerca de US$ 0,01; conferir no painel do X).

Testes da 066: `lib/citizen/onboard.sql.test.ts` (PGlite, com o trecho do livro da 042), `lib/citizen/discord.test.ts`
(Discord falso) e `lib/citizen/x.test.ts` (X falso). A bateria inteira do Citizen: 58 testes.

---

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
| `GET /api/dogcity/citizen/x` (+ `/x/callback`) | conectar o X (OAuth 2.0 + PKCE): o filtro contra conta duplicada, antes do `enroll` |
| `POST /api/dogcity/citizen/video` | `start`, `beat`, `finish` da sessão de reprodução |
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
  lib/citizen/rules.test.ts lib/citizen/citizen.sql.test.ts lib/citizen/onboard.sql.test.ts lib/citizen/discord.test.ts \
  lib/citizen/payout/payout.test.ts lib/citizen/payout/operador.sql.test.ts     # 52 testes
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
4. Aplicar a 055 no SQL Editor (aditiva; rollback em `055_dogcity_citizen_rollback.sql`, que recusa rodar com dados).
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
| `mission.kraken_hq.videos`, `mission.sphere.videos` | o vídeo elegível de cada uma (`id`, `version`, `duration_s`) |

Candidatos de vídeo já servidos pelo jogo: Kraken `kraken_dog_home` (52,8 s, oficial). Sphere: `dog_army` (48,3 s),
`runestone` (31,4 s), `runestone_mar` (32,4 s), `dog_born` (115,7 s), `runes_will_win` (135,2 s), `dog_history` (172,0 s),
`binance_social_club` (181,1 s), `dog_vs_bear` (10,0 s).
