// A marca do DOG DATA (fundador, 08/12/2026): o D· (D creme, ponto laranja) e "DOG DATA" em Barlow Condensed 700,
// como no banner "DOG DATA, powering DOG·CITY". Substitui a cabeca do cachorro (/dog-logo.png) no cabecalho e no rodape.
// O desenho do D· e' o SVG-mestre da marca (dogcity-mundo: public/modelos/marca/dogcity-favicon.svg), sem o fundo.

type Props = { tamanho?: 'cabecalho' | 'rodape' }

export function MarcaDogData({ tamanho = 'cabecalho' }: Props) {
  const rodape = tamanho === 'rodape'
  return (
    <span className="flex items-center gap-2.5 md:gap-3">
      <img
        src="/brand/dogdata/dogdata-marca.svg"
        alt=""
        aria-hidden="true"
        className={rodape ? 'h-9 w-auto' : 'h-6 md:h-7 w-auto transition-transform duration-300 group-hover:scale-105'}
      />
      <span
        className={`font-cond font-bold uppercase leading-none whitespace-nowrap text-[#F5E9D6] ${
          rodape ? 'text-3xl' : 'text-xl md:text-2xl'
        }`}
        style={{ letterSpacing: '0.01em' }}
      >
        DOG DATA
      </span>
    </span>
  )
}
