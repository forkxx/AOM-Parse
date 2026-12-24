/**
 * Aviso de consumo de dados: antes de baixar muitos replays num celular fora do Wi-Fi, a análise pergunta. Uma resposta
 * vale para todas as contas da análise.
 */
interface Connection {
  type?: string
  saveData?: boolean
}

/** Tamanho médio de um replay, para a estimativa (25 replays medidos em dez/2026: 5 MB em média, até 7,3). */
export const REPLAY_MB = 5

/** Quantos downloads a análise faz sem perguntar. Infinity no computador e no Wi-Fi. */
export function freeDownloads(conn: Connection | undefined, touch: boolean): number {
  if (conn?.saveData) return 4
  if (!touch || conn?.type === 'wifi' || conn?.type === 'ethernet') return Number.POSITIVE_INFINITY
  if (conn?.type === 'cellular') return 4
  // iPhone e alguns navegadores não dizem qual é a rede: só pergunta quando o consumo é grande.
  return 9
}

export const deviceFreeDownloads = () =>
  freeDownloads((navigator as Navigator & { connection?: Connection }).connection, matchMedia('(pointer: coarse)').matches)

export class DataGate {
  private total = 0
  private answer: boolean | null = null
  private waiting: ((ok: boolean) => void)[] = []
  constructor(
    private free: number,
    /** Mostra a pergunta com quantos replays faltam baixar, ou a esconde (null). */
    private show: (downloads: number | null) => void,
  ) {}

  /** Pede para baixar `n` replays. Resolve true se pode, false para seguir só com o banco. */
  need(n: number): Promise<boolean> {
    if (!n) return Promise.resolve(true)
    this.total += n
    if (this.answer !== null) return Promise.resolve(this.answer)
    if (this.total <= this.free) return Promise.resolve(true)
    this.show(this.total)
    return new Promise((ok) => this.waiting.push(ok))
  }

  reply(ok: boolean) {
    this.answer = ok
    this.show(null)
    for (const w of this.waiting.splice(0)) w(ok)
  }
}
