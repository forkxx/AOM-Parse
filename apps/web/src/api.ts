/** Endereços usados pelo site inteiro, num arquivo só deles: páginas simples (Coletas, Relatórios) não baixam o parser. */
export const AOMSTATS = 'https://aomstats.io'
/** URL do Worker publicado pelo workflow "Deploy proxy". */
const DEFAULT_PROXY = 'https://aom-parse-proxy.smurfdoforkao.workers.dev'
export const BASE: string =
  ((import.meta.env.VITE_AOMSTATS_PROXY as string | undefined) || DEFAULT_PROXY).replace(/\/$/, '') || AOMSTATS
