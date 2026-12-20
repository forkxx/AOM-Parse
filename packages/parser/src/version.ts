/**
 * Versão do parser. Suba sempre que uma correção mudar o que é lido de replays já processados, e registre em
 * `PARSER_CHANGES` quais builds do jogo foram afetados: o coletor (collector/) baixa e processa de novo as partidas
 * guardadas com uma versão anterior.
 */
export const PARSER_VERSION = 6

export interface ParserChange {
  version: number
  /** Só replays de builds menores que este foram afetados (sem o campo: todos). */
  buildsBefore?: number
  note: string
}

export const PARSER_CHANGES: ParserChange[] = [
  {
    version: 2,
    buildsBefore: 601511,
    note: 'prequeueTech com 13 bytes antes do build 601511; o parser antigo descartava o resto da partida',
  },
  {
    version: 3,
    note: 'novas medidas de comportamento (eAPM por fase, fila, refazer grupo, passagens de era, micro): todas as partidas',
  },
  {
    version: 4,
    buildsBefore: 564659,
    note: 'envelopes 5 e 6 (2024 e 2025, até o build 559086): rodapé de lote antigo e tamanhos de comando antigos; o parser antigo não lia nenhum comando',
  },
  {
    version: 5,
    buildsBefore: 557606,
    note: 'finishUnitTransform/seekShelter com o tamanho novo desde o build 534149 e setGatherPoint desde o 502628; a versão 4 parava no meio dessas partidas',
  },
  {
    version: 6,
    note: 'impressão digital dos 10 primeiros minutos (early), que entra com 30% na nota do Smurf Detector: todas as partidas',
  },
]

/** Uma partida lida com `version` (desconhecida = 1) do build `build` precisa ser processada de novo? */
export function needsReparse(version: number | null | undefined, build: number | null | undefined): boolean {
  const v = version ?? 1
  return PARSER_CHANGES.some((c) => c.version > v && (c.buildsBefore == null || (build != null && build < c.buildsBefore)))
}
