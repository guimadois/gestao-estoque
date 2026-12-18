import type { Peca } from './dados'

// Pontos de extensão da vitrine. Cada issue futura troca o corpo de um destes componentes.

/** Issue "Avise-me": aparece na página da peça quando há tamanhos esgotados. */
export function AviseMe(_: { peca: Peca; tamanhos: string[] }) { return null }

/** Issue "Minha conta": link no cabeçalho, ao lado do carrinho. */
export function MinhaConta() { return null }
