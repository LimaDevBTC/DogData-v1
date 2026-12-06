/**
 * O ÚNICO OpenGraph do DogData.
 *
 * ⚠️ DECISÃO DO FUNDADOR, 13/09/2026: **todas as páginas servem o mesmo card**. Antes
 * existiam QUATRO imagens diferentes (`/DOGDATAOG.png`, `galaxy-og.jpg`, `og-plaza.jpg`,
 * `war-og.png`) e ainda DUAS versões da mesma (`og-dogcity.jpg?v=3` e `?v=5`), e o card
 * que o X mostrava dependia de qual página o link apontava.
 *
 * ⚠️ PARA TROCAR A IMAGEM: mude o arquivo em `public/` e suba o `?v=` daqui. Isso resolve
 * navegador e CDN.
 *
 * ⚠️ MAS NÃO RESOLVE O X, e essa distinção já custou um post: **o X guarda o card pela URL
 * da PÁGINA, não pela URL da imagem**. Subir o `?v=` da imagem não limpa nada do lado
 * deles. Para forçar card novo, poste a página com um parâmetro na ponta
 * (`/dogcity?s=1`): o X trata como URL nova e busca na hora. O parâmetro é ignorado pela
 * página. Card de post já publicado fica congelado, só apagando e repostando.
 * ⚠️ E o Card Validator do X NÃO EXISTE MAIS, foi aposentado. Não procure por ele.
 *
 * ⚠️ E NÃO VOLTE A DEFINIR `images` solto numa página. Importe daqui.
 */
// 06/12/2026, decisao do fundador ("tudo pro dogcity"): toda pagina da cidade serve o cartao da landing, FAIR BITCOIN WORLD
// (fonte em scripts/marca/og_landing.html no dogcity-mundo). A raiz do DogData (www.dogdata.xyz) tem o cartao proprio,
// "DOG DATA, POWERING DOG·CITY" (OG_DOGDATA abaixo, fonte scripts/marca/og_dogdata.html). As duas imagens moram em
// public/landing/v3/og/ e saem por dogcity.space, nunca por dogdata.xyz. O `og-dogcity-v2.jpg` esta aposentado.
// Conferir antes e depois de publicar: `node scripts/marca/og_conferir.mjs` no dogcity-mundo.
export const OG_URL = 'https://dogcity.space/landing/v3/og/dogcity-fair-2026-12.jpg'

export const OG_ALT =
  'DOG·CITY, Fair Bitcoin World: the city plan in perspective around Satoshi Plaza. ' +
  '70,714 lots, each one a deed on Bitcoin.'

export const OG_IMAGE = { url: OG_URL, width: 1200, height: 630, alt: OG_ALT }

export const OG_DOGDATA_URL = 'https://dogcity.space/landing/v3/og/og-dogdata-powering-2026-12.jpg'

export const OG_DOGDATA_ALT =
  'DOG DATA, powering DOG·CITY: the on-chain engine behind the city, on our own Bitcoin Core and Ord nodes.'

export const OG_DOGDATA_IMAGE = { url: OG_DOGDATA_URL, width: 1200, height: 630, alt: OG_DOGDATA_ALT }
