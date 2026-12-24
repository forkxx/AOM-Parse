/**
 * O modelo da nota de constância (~70 KB comprimidos, quase todo o peso do parser) fica num arquivo próprio: só o Smurf
 * Detector e o Perfil o baixam, e uma publicação que não troca o modelo não obriga a baixá-lo de novo.
 * O vite.config.ts troca o import do parser por este objeto, preenchido por loadConstancyModel.
 */
export const CONSTANCY_MODEL = {} as typeof import('@aom-parse/parser/constancyModel').CONSTANCY_MODEL
let loading: Promise<void> | null = null
export const loadConstancyModel = () => (loading ??= import('@aom-parse/parser/constancyModel').then(
    (m) => void Object.assign(CONSTANCY_MODEL, m.CONSTANCY_MODEL),
    (err: unknown) => {
      loading = null
      throw err
    },
  ))
