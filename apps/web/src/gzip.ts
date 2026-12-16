/**
 * Comprime texto com gzip no próprio navegador (CompressionStream). Os relatórios e as impressões digitais vão assim
 * para o servidor: ~6x menores, e o banco guarda comprimido. null onde o navegador não tem CompressionStream.
 */
export async function gzipText(text: string): Promise<Blob | null> {
  if (typeof CompressionStream === 'undefined') return null
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
    return await new Response(stream).blob()
  } catch {
    return null
  }
}
