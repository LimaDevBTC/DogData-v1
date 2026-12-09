import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { Barlow_Condensed } from 'next/font/google'
import { UnclaimedBanner } from './landing/unclaimed-banner'
import { SaidaLinks } from './landing/saida-links'
import { OG_URL, OG_ALT, OG_IMAGE } from '@/lib/og'

// A CONDENSADA DA LANDING v3 (brief §7.2): títulos e o número grande do contador.
// Entra AQUI e não em app/layout.tsx, que está congelado por skip-worktree (edição lá
// não chega em produção). Só a variável CSS sai deste layout; quem usa é a classe
// `font-cond` do Tailwind. Barlow e JetBrains Mono já vêm da raiz.
const barlowCondensed = Barlow_Condensed({
  subsets: ['latin'],
  weight: ['600', '700'],
  variable: '--font-cond',
  display: 'swap',
})

// The landing itself is a client component, so it cannot export metadata.
// This layout carries it.
//
// Without this the official entry page inherited the explorer's title —
// "DOG DATA — Real-time DOG•GO•TO•THE•MOON Rune Data API & Explorer" — which is
// what every share card and browser tab showed. The copy below is taken
// verbatim from the page's own hero and from LOT_SEGMENTATION in
// dogcity-data.ts, so nothing here claims anything the page does not.
// ⚠️ NENHUMA CONTAGEM E NENHUMA DATA NESTE ARQUIVO.
// Esta cópia dizia "85.843 wallets, 30.36 km² of plots" e, pior, "Balance
// snapshot Sunday, September 6, 12 PM ET". As duas coisas ficaram falsas em
// 04/09: o snapshot passou a ser a ALTURA 966.670, e quantos lotes existem só
// é sabido depois dela. Um card do X é a única parte da página que a pessoa lê
// sem abrir o site, então uma data velha aqui contradiz o anúncio no mesmo
// feed onde o anúncio foi publicado. Só entra aqui o que não depende do
// snapshot: o terreno e a altura alvo.
// ⚠️ E A IMAGEM É OBRIGATÓRIA. Não havia `images` aqui, então todo link
// compartilhado do /dogcity aparecia como card sem imagem — o pior formato
// possível para um anúncio.
// ⚠️ O `?v=` existe porque X e Facebook guardam a chapa pela URL e não
// voltam a buscar quando o arquivo muda no mesmo caminho. Ao trocar o JPG,
// incremente o número, senão o post sai com a imagem antiga.
const OG = OG_URL

export const metadata: Metadata = {
  // o endereco canonico da landing e' o dominio da cidade (22/10/2026); /dogcity aqui continua servindo a mesma pagina
  alternates: { canonical: 'https://dogcity.space/' },
  // O ICONE DA ABA E' O D· DA DOGCITY (02/11/2026). Sem isto o dogcity.space herdava o da raiz (app/layout.tsx, a
  // cabeca do DOG da DOG DATA, congelado por skip-worktree), e a aba da cidade nao era a da cidade: o jogo
  // (play.dogcity.space) e o mint ja' mostram o D·. Os arquivos sao os mesmos do jogo, gerados do SVG-mestre
  // (dogcity-mundo: public/modelos/marca/dogcity-favicon.svg, scripts/marca/icones.mjs). Vale para todas as paginas
  // de /dogcity (atlas, docs, founders, partners, referrals, support): o `icons` daqui substitui o da raiz.
  // 08/12/2026 (fundador): o D· virou o icone do DOG DATA; a DOG·CITY ganhou o selo da malha (aneis em dodecagono, as 12
  // avenidas, a praca laranja). Gerado por dogcity-mundo/scripts/marca/icones.mjs. O jogo usa o selo com a seta e o mint o
  // selo com o lote. Nome com -2026-12: o iPhone guarda o icone pela URL. Vale para todas as paginas de /dogcity.
  applicationName: 'DOG·CITY',
  appleWebApp: { title: 'DOG·CITY', statusBarStyle: 'black' },
  manifest: '/landing/v3/brand/site-2026-12.webmanifest',
  icons: {
    icon: [
      { url: '/landing/v3/brand/favicon-2026-12.svg', type: 'image/svg+xml' },
      { url: '/landing/v3/brand/favicon-2026-12.ico', sizes: '16x16 32x32 48x48' },
      { url: '/landing/v3/brand/icon-192-2026-12.png', sizes: '192x192', type: 'image/png' },
    ],
    shortcut: '/landing/v3/brand/favicon-2026-12.ico',
    apple: [{ url: '/landing/v3/brand/apple-touch-icon-2026-12.png', sizes: '180x180', type: 'image/png' }],
  },
  title: 'DogCity: a virtual city for DOG holders, on real lunar terrain | dogcity.space',
  description:
    // ⚠️ DUAS FRASES FALSAS SAIRAM DAQUI EM 22/09. "every self-custody DOG
    // wallet" nao sobrevive a quatro enderecos provadamente ingastaveis que
    // receberam lote (o endereco de queima do Bitcoin entre eles, e o fundador
    // decidiu que eles FICAM: a regua e a cadeia). E "85,818 wallets hold a
    // lot" conta as 15.802 lapides como lote. O que a cadeia fez e o que esta
    // escrito agora: leu todo endereco com $DOG e deu a cada um lote ou lapide.
    "DogCity is a virtual city for DOG holders, built over real mapped lunar terrain. Bitcoin block 966,670 read every $DOG address on chain: 85,818 of them, each given a lot or a headstone in the city cemetery.",
  openGraph: {
    title: 'DogCity: block 966,670 decided your address on the Moon',
    description:
      "Built over mapped lunar elevation at Mare Tranquillitatis. Whatever $DOG your wallet holds in self custody at that block is what the city reads. A date is our word. A Bitcoin block is Bitcoin's word.",
    type: 'website',
    url: 'https://dogcity.space/',
    siteName: 'DogCity',
    images: [{ url: OG, width: 1200, height: 630,
               alt: 'Inside the DogCity dome at Mare Tranquillitatis: the honeycomb shell overhead, the bay, the road web and Satoshi Plaza' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'DogCity: block 966,670 decided your address on the Moon',
    description:
      // 29/09/2026: a frase de 22/09 sobreviveu aqui, no cartao do X: as 15.802 lapides nao sao lote
      "The snapshot was taken at block 966,670. 70,016 wallets hold a lot in DogCity, and 15,802 a headstone. No claim, no signature, nothing to register.",
    images: [OG],
  },
}

// ⚠️ ESTE SCRIPT CORRE ANTES DA HIDRATAÇÃO, E É POR ISSO QUE ELE EXISTE.
//
// A página já tinha um `history.scrollRestoration = "manual"` dentro de um
// `useEffect` em page.tsx. O problema é QUANDO: efeito roda depois da
// hidratação, e num celular a restauração do navegador acontece ANTES disso, na
// carga. Quem chega primeiro ganha, e não éramos nós. Fundador, 31/08: "a
// landing está carregando com a hero já com um pouco de scroll, ao menos em
// mobile; quero ela carregando no topo, mostrando o header".
//
// ⚠️ E O DOCUMENTO TEM 18.694 PX. Restaurar "um pouco" aqui é cair vários
// milhares de pixels adentro, passando do herói inteiro. Numa landing isso não
// é uma inconveniência, é o visitante nunca ver a primeira frase.
//
// O `#âncora` explícito continua valendo: chegar em /dogcity#deeds é pedido, não
// posição restaurada. Por isso a guarda de hash aqui e no efeito.
//
// ⚠️ 18/10/2026 (landing v3): #build TAMBÉM É TOPO. O 308 de /donate e o "Donate"
// da navegação do site apontam para /dogcity#build, e o id agora mora no bloco do
// contador, DENTRO do herói. Topo é exatamente onde ele está.
//
// ⚠️ #snapshot E #lookup SÃO EXCEÇÃO, E A EXCEÇÃO É O CAMINHO MAIS IMPORTANTE
// DA PÁGINA. O anúncio de 04/09 publicou /dogcity#snapshot para uma audiência
// inteira; a reestruturação de 13/09 (marketing/LANDING-V3-DESENHO.md) trocou
// a hero pelo campo de endereço em ./sections/wallet-lookup.tsx, id="lookup".
// As DUAS âncoras continuam valendo topo: o link antigo não pode quebrar, e o
// novo é o que a dobra 1 usa de agora em diante.
//
// Deixar o salto de âncora nativo cuidar disso NÃO funciona, e foi medido em
// 04/09 num viewport de 1440x900: o navegador salta para a posição da seção no
// layout PARCIAL, e o que vem acima dela (o header, o banner de parceiro, a
// faixa da mempool) ainda muda de altura depois. O resultado foi parar 537 px
// ADIANTE do alvo, com o instrumento de blocos inteiro fora da tela. Quem
// chegasse pelo link do anúncio veria a página começando no meio de outra
// seção, e a única leitura possível disso é que o link está quebrado.
//
// Tratando #snapshot como topo, o mesmo reafirmar do 'load' que já existe
// protege o caminho do anúncio, que é o que precisa de proteção.
const TOPO_ANTES_DA_HIDRATACAO = `
try {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  var noTopo = function () { return !location.hash || location.hash === '#snapshot' || location.hash === '#lookup' || location.hash === '#build'; };
  if (noTopo()) {
    window.scrollTo(0, 0);
    // a carga ainda vai mexer no layout (fontes, imagens, o scrub do herói):
    // reafirma no 'load' e um quadro depois dele, que é quando a altura para
    // de mudar. Sem isto, um deslocamento tardio desfaz o reset silenciosamente.
    addEventListener('load', function () {
      if (!noTopo()) return;
      window.scrollTo(0, 0);
      requestAnimationFrame(function () { if (noTopo()) window.scrollTo(0, 0); });
    }, { once: true });
  }
} catch (e) { /* navegador que proíbe: o efeito em page.tsx ainda tenta */ }
// LANDING v3 (18/10/2026): o cartão de título do herói roda só na primeira visita
// da sessão, sem âncora e com movimento ligado. A marca em <html> sai ANTES da
// primeira pintura, para o wordmark da navegação e o trilho já nascerem ocultos.
try {
  if ((location.pathname === '/dogcity' || location.pathname === '/dogcity/') && !location.hash
      && !sessionStorage.getItem('dc-title-card')
      && localStorage.getItem('dogcity-motion') !== 'off'
      && !(localStorage.getItem('dogcity-motion') !== 'on' && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    document.documentElement.setAttribute('data-dc-intro', '1');
    sessionStorage.setItem('dc-title-card', '1');  // uma vez por sessão, mesmo se o JS não chegar
  }
} catch (e) { /* armazenamento bloqueado: sem cartão, estado final direto */ }
`

export default async function DogCityLayout({ children }: { children: React.ReactNode }) {
  // ⚠️ O NONCE DA CSP de `middleware.ts`. O Next carimba nonce nos scripts DELE sozinho, mas
  // em script inline nosso não: sem isto a CSP bloqueia este bloco e a página não hidrata.
  const nonce = (await headers()).get('x-nonce') ?? undefined
  return (
    <div className={`${barlowCondensed.variable} relative`}>
      <UnclaimedBanner variant="landing" />
      {/* 28/11: repasse do ?ref=@handle para mint e jogo + medição do clique de saída, em TODA página da DogCity (landing e moldura) */}
      <SaidaLinks />
      <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: TOPO_ANTES_DA_HIDRATACAO }} />
      {children}
    </div>
  )
}
