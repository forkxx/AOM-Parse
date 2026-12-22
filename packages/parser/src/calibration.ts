/**
 * Calibração do Smurf Detector aprendida com o próprio banco (workflow "Calibrar comparação", semanal). Este arquivo é
 * regravado pelo workflow (collector/src/calibrate-main.ts); vazio, a comparação usa os pesos fixos do GROUP_SPECS e
 * nenhum desconto por deus.
 *
 * - groupWeights: peso de cada grupo (id do GROUP_SPECS). Só é gravado quando bate os pesos fixos em pares que ficaram
 *   de fora do ajuste.
 * - civFactors: por deus (civId), fator que leva cada medida dependente do deus à mediana da base (CIV_ADJUSTED).
 *
 * A chance de ser a mesma pessoa não sai daqui (samePersonChance, em constancy.ts): os pares desta calibração são
 * metades da mesma conta, fáceis demais, e metade dos pares é verdadeira, o que não acontece no banco.
 */
export interface Calibration {
  computedAt?: string
  positives?: number
  negatives?: number
  /** AUC dos pesos fixos e dos aprendidos nos pares de teste. */
  aucFixed?: number
  aucLearned?: number
  groupWeights?: Record<string, number>
  civFactors?: Record<number, Partial<Record<string, number>>>
}

export const CALIBRATION: Calibration = {
  "computedAt": "2026-12-21",
  "positives": 2719,
  "negatives": 20000,
  "aucFixed": 0.993,
  "aucLearned": 0.997
}

/** Troca a calibração em uso (o script de calibração testa pesos novos antes de gravar o arquivo). */
export function applyCalibration(c: Calibration): void {
  for (const k of Object.keys(CALIBRATION) as (keyof Calibration)[]) delete CALIBRATION[k]
  Object.assign(CALIBRATION, c)
}
