/** Extrai o profile_id de uma URL do aomstats.io (/profile/{id}) ou aceita o número direto. */
export function parseProfileId(input: string): number | null {
  const match = input.trim().match(/(?:aomstats\.io\/profile\/)?(\d{3,})/)
  return match ? Number(match[1]) : null
}
