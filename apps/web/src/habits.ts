import type { ProfileFingerprint } from '@aom-parse/parser'

/** Hábitos do cartão e da página (frações de 0 a 1). */
export const HABITS: { label: string; get: (f: ProfileFingerprint['features']) => number | null }[] = [
  { label: 'Ordens com Shift', get: (f) => f.shiftTask },
  { label: 'Ordens via grupo de controle', get: (f) => f.cgCommandFrac },
  { label: 'Ordens com clique no chão', get: (f) => f.groundFrac },
  { label: 'Ordens a uma unidade só', get: (f) => f.singleUnitFrac },
  { label: 'Cliques repetidos (spam)', get: (f) => f.repeatFrac },
  { label: 'Treino em rajada', get: (f) => f.trainBurst },
]
