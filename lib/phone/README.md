# lib/phone: DOG Phone, o app Mensagens do jogo (22/11/2026)

Conversa privada 1:1 em texto entre duas contas que se aceitaram. Contrato das rotas em `app/api/dogcity/phone/route.ts`.

- `rules.ts`: validação de entrada (handle exato, uuid, cid, texto de 1 a 500 caracteres) e a chave da cutucada.
- `service.ts`: recebe o endereço da SESSÃO, resolve a conta interna e chama as funções da migração 046.
- `http.ts`: mesma origem, freios, sessão e corpo injetados; só Request e Response da Web.
- `deps.ts`: os fios de verdade (Supabase service role, `dg_wallet`, Upstash).
- `sql-local.ts`: a 046 num Postgres em memória (PGlite), para o teste e para a prova do jogo.

As regras moram no SQL (`supabase/migrations/046_dogcity_phone.sql`, NÃO APLICADA), em funções atômicas com trava por conta:
antes do aceite não há envio; bloqueio desfaz o vínculo e impede pedido e mensagem; a busca não revela bloqueio nem carteira;
a identidade é o id interno, e o handle é lido de `dogcity_profiles` na hora (trocar o handle não perde conversa).

Tempo real: a resposta de envio e de aceite traz `nudge`, um HMAC do id de quem recebe. O jogo publica só essa chave no lobby do
multijogador; quem a reconhece busca o que é seu com o próprio cookie. Escutar o canal não dá acesso a nada.

Testes: `npx tsx --test lib/phone/phone.test.ts` e, com `PGLITE=<.../@electric-sql/pglite/dist/index.js>`,
`npx tsx --test lib/phone/phone.sql.test.ts` (12 ao todo; sem `PGLITE` os de SQL são pulados e não valem como aprovados).

Pendente: aplicar a 046; conta pelo X sem carteira (coluna `x_id` pronta, sem sessão); leitura das denúncias.

## Ligações, Mural e Runes (migração 047, NÃO APLICADA)

- `extra.ts` e as rotas `/api/dogcity/phone/calls` e `/wall`: mesma regra da casa (a conta vem da sessão, as regras moram no SQL).
- Ligações: o servidor só guarda a sinalização do WebRTC (uma oferta e uma resposta por chamada, apagadas no fim) e decide quem
  liga para quem (amigos, sem bloqueio; não perturbe e silêncio não tocam e não são revelados a quem liga; ocupado). O áudio é
  ponta a ponta. TURN opcional por `PHONE_TURN_URLS`, `PHONE_TURN_USERNAME`, `PHONE_TURN_CREDENTIAL`.
- Mural: posts de texto, curtida, denúncia e apagar o próprio; bloqueio some com os posts nos dois sentidos.
- Ritmo de publicar (migração 060, 04/12/2026): post do feed e resposta num fio são contados à parte. Feed: 5 s entre dois e
  60 por dia. Resposta: 2 s e 400 por dia (`LIMITES_EXTRA`). O freio por conta de 1 s tem uma chave por gesto
  (`chaveFreioMural`): curtir não segura o post que vem em seguida. Sem a 060 aplicada o servidor funciona igual, só que o
  intervalo e o teto ainda somam post e resposta.
- `/api/dogcity/phone/runes`: as cinco runes do app (ids fixos) no endereço da sessão, pela UniSat. NÃO testada contra a UniSat.
- Testes: `PGLITE=... npx tsx --test lib/phone/extra.sql.test.ts` (5, com três contas).

## Nome de exibição do Social City (migração 061)

- `nome.ts` e a rota `POST /api/dogcity/phone/name` (`{ name }` escolhe ou troca, `{ action: "remove" }` tira).
- O nome é texto livre de uma linha, 1 a 30 caracteres, sem `@` e sem sinal de verificado (`rules.ts` `lerNome`). O handle
  continua sendo a identidade: único, o que a busca usa, sempre ao lado do nome.
- A primeira escolha é livre. Depois, qualquer troca (inclusive tirar) só passa 14 dias depois da anterior
  (`LIMITES.nomeDias`); pedir o mesmo nome não conta. A recusa é 409 `name_wait` com `next`, a data em que volta a poder.
- O cartão (`dogcity_phone_card`) leva `name` para todo mundo. A data da próxima troca (`nameNext`) só sai no `me` do feed.
  Sem a 061 aplicada o cartão não traz `name` e o jogo não oferece a troca.
- Testes: `PGLITE=... npx tsx --test lib/phone/nome.sql.test.ts` (5).

## Fotos da Câmera (migração 048)

A Câmera do DOG Phone tira fotos de quadros do jogo (frente e selfie do $DOG). O registro fica em `dogcity_phone_photo`;
o arquivo, num bucket **privado** do Supabase Storage, escrito e lido só pelo servidor.

- **Antes de publicar:** aplicar a 048 e criar o bucket `dogcity-phone-photos` no painel do Supabase (privado, sem política
  pública). Sem o bucket, guardar responde 503 e o jogo mantém a foto só no aparelho; o resto do celular não depende dele.
- Rotas: `GET /api/dogcity/phone/photos` (a galeria da conta), `POST` com `image/jpeg` no corpo (`?kind=front|selfie`) guarda,
  `POST` JSON `{ action: "delete", id }` apaga, `GET /api/dogcity/phone/photos/<id>` devolve o arquivo à dona, ou a qualquer conta do celular quando a foto está num post vivo do Social City (sem bloqueio entre as duas).
- O servidor não confia no arquivo (`lib/phone/fotos.ts`): confere a estrutura do JPEG, as medidas (64 a 1600 px) e o
  tamanho (até 600 KB), remove todo metadado (EXIF, XMP, ICC, comentários) e só então grava. Tetos: 60 fotos por dia e 300
  guardadas por conta; uma a cada 2 s.
- A foto pode ir num post do Social City (a 048 acrescenta `photo` ao post). Enviar por mensagem ainda não existe.
- O lugar da foto (054, 29/11): o jogo manda `&x=&z=` na subida, o ponto do MUNDO DO JOGO em metros (não é localização de
  pessoa). Valor estranho vira foto sem lugar, nunca recusa. A galeria devolve `place: { x, z } | null` por foto e o feed
  devolve `place` no post com foto (some junto com a foto). O jogo mostra "Near <lugar>" e abre o Mapa do DOG Phone ali.
- Testes: `PGLITE=... npx tsx --test lib/phone/fotos.sql.test.ts` (5, com o da foto de perfil e o do lugar).

## Foto de perfil do Social City (migração 049, 27/11/2026)

`POST /api/dogcity/phone/avatar`: `image/jpeg` no corpo troca a foto de perfil; JSON `{ action: "remove" }` tira. O jogo
recorta a foto do aparelho em quadrado (até 512 px) e manda JPEG; o servidor faz a MESMA limpeza das fotos da Câmera
(`limparJpeg`), grava no mesmo bucket `dogcity-phone-photos` como `kind = 'avatar'` e aponta em
`dogcity_phone_account.avatar_photo`. Trocar ou tirar apaga a anterior (registro e arquivo). O cartão (`dogcity_phone_card`)
passa a levar `photo` (id ou null); o arquivo sai por `/photos/<id>` para a dona e para qualquer conta sem bloqueio com ela.
A foto de perfil fica fora da galeria e não sai por "apagar da galeria". Freio: uma troca a cada 3 s por conta, 20/min por IP;
conta nos tetos de fotos por dia (60) e no total (300).


## Acesso às tabelas e funções (revisão de 26/11/2026)

O fim de cada migração (046, 047, 048, 049) tira de `anon`, `authenticated` e `public` todo acesso às tabelas e funções `dogcity_phone_*` e dá `execute` só ao `service_role` (como 044/045). O bloco só age quando os papéis do Supabase existem; no PGlite dos testes não faz nada.

## Como aplicar

1. No SQL Editor do Supabase de produção (como as 040 a 045; não há `supabase/config.toml`), rodar `046`, depois `047`, depois `048`, nessa ordem, cada uma numa execução. Todas são aditivas e idempotentes (`if not exists`); a única linha que toca tabela existente é a coluna `avatar_inscription_id` em `dogcity_profiles`, que já existe em produção.
2. Storage > New bucket: nome `dogcity-phone-photos`, **Public bucket desligado**, sem política.
3. Publicar este repositório (merge do #97 em `main`). Antes disso as rotas respondem 503 `not_open`, sem quebrar nada.
4. Só depois publicar o jogo.

Foto de perfil (049): rodar `049` no SQL Editor (depois da 048; aditiva e idempotente: muda o `check` de `kind` da foto,
acrescenta `avatar_photo` à conta e refaz cinco funções), publicar este repositório e só depois o jogo. O jogo só mostra o botão
de trocar a foto quando o cartão já traz o campo `photo`, então ele pode ir antes sem quebrar nada.
