/** Nome do mapa para exibição ("rm_yellow_river" → "Yellow River"). Fica fora de replayReport.ts para as páginas não
 * levarem junto o código que desenha os cartões, que só é baixado quando a pessoa pede as imagens. */
export const prettyMap = (map: string) =>
  (map || 'Mapa desconhecido')
    .replace(/^rm_/i, '')
    .replace(/_aom$/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/(^|\s)(\p{Ll})/gu, (_, sep: string, c: string) => sep + c.toUpperCase())
