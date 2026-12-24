/**
 * Perfis de pesos do Smurf Detector: maneiras diferentes de somar os mesmos blocos de comparação na %, cada uma
 * valorizando um tipo de comportamento. O "Padrão" é a nota de sempre (pesos do GROUP_SPECS ou os da calibração
 * semanal). Os outros só trocam pesos: as medidas, o desconto por poucos eventos, o modo de jogo e a regra de quem não
 * usa grupos continuam iguais. Estudo de 10 ciclos com 59 replays em 20/12/2026: docs/perfis-de-pesos.md.
 */

/** Ids dos grupos (GROUP_SPECS) mais "deuses". */
export type WeightGroupId = 'grupos' | 'uso-grupos' | 'mix' | 'ritmo' | 'filas' | 'micro' | 'selecao' | 'abertura' | 'deuses'

export interface WeightProfile {
  id: string
  /** Nome no seletor. */
  label: string
  /** Uma linha sobre o que o perfil valoriza. */
  summary: string
  /** Peso de cada grupo. Grupo ausente fica com o peso do Padrão; 0 tira o grupo da nota. */
  groupWeights?: Partial<Record<WeightGroupId, number>>
  /** Peso de medidas dentro do grupo, pela chave `grupo/rótulo` (ex.: `ritmo/Intervalo entre ações`). */
  specWeights?: Record<string, number>
  /** Quanto os primeiros minutos pesam na nota (o Padrão usa EARLY_SHARE). */
  earlyShare?: number
  /**
   * Ajuste linear (a × nota + b, entre 0 e 1) que leva a nota do perfil para a escala do Padrão: a mediana e o 99º
   * percentil das notas de contas de pessoas diferentes ficam iguais às do Padrão, para 60% e 70% quererem dizer a
   * mesma coisa em todos os perfis (ciclo 10 do estudo; refeito em 24/12/2026, com 1.252 contas do banco, quando as medidas de
   * mix e ritmo ganharam outra escala). Vale para a soma dos hábitos: desde 22/12/2026 o Padrão junta a
   * ela a constância (constancy.ts), e a mesma % nele é um indício mais forte.
   */
  scale?: { a: number; b: number }
  /**
   * Perfil que junta outros: a nota é a média das notas dos perfis listados (ids), cada um na sua escala ajustada.
   * Os outros campos são ignorados.
   */
  combine?: readonly string[]
}

export const DEFAULT_WEIGHT_PROFILE_ID = 'padrao'

export const WEIGHT_PROFILES: readonly WeightProfile[] = [
  {
    id: DEFAULT_WEIGHT_PROFILE_ID,
    label: 'Padrão',
    summary: 'Todos os blocos, com tipos de comando, grupos de controle e ritmo pesando mais. Só ele usa a constância, que separa melhor pessoas diferentes.',
  },
  {
    // Ciclo 3: grupos + uso dos grupos + seleção com 70% do peso. Foi o que mais separou replays de pessoas diferentes (AUC 0,923 contra 0,912 do Padrão),
    // mas não diz nada quando nenhum dos dois usa Ctrl+N.
    id: 'teclado',
    label: 'Teclado',
    summary: 'Valoriza os atalhos: teclas do Ctrl+N, o que vai em cada grupo, uso dos grupos e seleção.',
    groupWeights: { grupos: 3, 'uso-grupos': 2, selecao: 2, ritmo: 0.75, micro: 0.75, mix: 0.4, filas: 0.4, abertura: 0.4, deuses: 0.4 },
    scale: { a: 0.762, b: 0.151 },
  },
  {
    // Ciclo 4: ritmo + ordens e cliques com metade do peso. Mais que isso, as duas metades da mesma conta deixavam de
    // ficar em 1º.
    id: 'maos',
    label: 'Mãos',
    summary: 'Valoriza o jeito de clicar: eAPM, intervalo entre ações, ordens repetidas e pontos de encontro.',
    groupWeights: { ritmo: 2.5, micro: 2.5, grupos: 1.4, 'uso-grupos': 0.9, selecao: 0.9, mix: 0.45, filas: 0.45, abertura: 0.45, deuses: 0.45 },
    scale: { a: 0.939, b: 0.051 },
  },
  {
    // Ciclo 5: filas + abertura + mix com metade do peso; a passagem para a Mítica e a 1ª construção voltam com meio peso.
    id: 'macro',
    label: 'Macro',
    summary: 'Valoriza a economia: Shift e filas, fila automática, passagens de era, abertura e tipos de comando.',
    groupWeights: { filas: 2.5, abertura: 1.25, mix: 1.25, grupos: 1.25, 'uso-grupos': 0.8, ritmo: 0.8, micro: 0.8, selecao: 0.8, deuses: 0.4 },
    specWeights: { 'abertura/Passagem para a Mítica (s)': 0.5, 'abertura/1ª construção (s)': 0.5 },
    scale: { a: 1.032, b: 0.022 },
  },
  {
    // Ciclos 6 e 9: sem deuses e sem abertura (o que a pessoa troca ou que muda com o deus e o mapa), com os primeiros
    // 10 minutos em 70% da nota. Foi o que mais separou contas diferentes da mesma pessoa (AUC 0,894 contra 0,878).
    id: 'conta-nova',
    label: 'Conta nova',
    summary: 'Para smurfs: ignora os deuses e a abertura e dá 70% da nota aos hábitos dos primeiros 10 minutos.',
    groupWeights: { deuses: 0, abertura: 0, mix: 0.5 },
    earlyShare: 0.7,
    scale: { a: 0.857, b: 0.096 },
  },
  {
    // Ciclo 11: a média dos 5 empatou com o Padrão em AUC (0,913 contra 0,912), mas pôs a outra metade da conta em 1º
    // em 91% das vezes (85% no Padrão) e baixou o par falso mais alto de 69% para 67%. Mínimo, máximo, mediana e médias
    // de 2 ou 3 perfis não foram melhores no conjunto (docs/perfis-de-pesos.md).
    id: 'combinado',
    label: 'Combinado',
    summary: 'A média dos 5 perfis: não depende de um jeito só de pesar, e o relatório mostra a nota de cada um.',
    combine: [DEFAULT_WEIGHT_PROFILE_ID, 'teclado', 'maos', 'macro', 'conta-nova'],
  },
]

export function weightProfile(id: string | null | undefined): WeightProfile {
  return WEIGHT_PROFILES.find((p) => p.id === id) ?? WEIGHT_PROFILES[0]!
}
