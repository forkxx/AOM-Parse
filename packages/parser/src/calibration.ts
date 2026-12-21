/**
 * Calibração do Smurf Detector aprendida com o próprio banco (workflow "Calibrar comparação", semanal). Este arquivo é
 * regravado pelo workflow (collector/src/calibrate-main.ts); vazio, a comparação usa os pesos fixos do GROUP_SPECS e
 * nenhum desconto por deus.
 *
 * - groupWeights: peso de cada grupo (id do GROUP_SPECS). Só é gravado quando bate os pesos fixos em pares que ficaram
 *   de fora do ajuste.
 * - logistic: curva nota → chance de ser a mesma pessoa (calibratedChance).
 * - civFactors: por deus (civId), fator que leva cada medida dependente do deus à mediana da base (CIV_ADJUSTED).
 */
export interface Calibration {
  computedAt?: string
  positives?: number
  negatives?: number
  /** AUC dos pesos fixos e dos aprendidos nos pares de teste. */
  aucFixed?: number
  aucLearned?: number
  groupWeights?: Record<string, number>
  logistic?: { a: number; b: number }
  civFactors?: Record<number, Partial<Record<string, number>>>
}

export const CALIBRATION: Calibration = {
  "computedAt": "2026-12-21",
  "positives": 2719,
  "negatives": 20000,
  "aucFixed": 0.993,
  "aucLearned": 0.997,
  "logistic": {
    "a": 37.532,
    "b": -20.93
  }
}

/** Troca a calibração em uso (o script de calibração testa pesos novos antes de gravar o arquivo). */
export function applyCalibration(c: Calibration): void {
  for (const k of Object.keys(CALIBRATION) as (keyof Calibration)[]) delete CALIBRATION[k]
  Object.assign(CALIBRATION, c)
}
