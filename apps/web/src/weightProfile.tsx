import { useSyncExternalStore } from 'react'
import { DEFAULT_WEIGHT_PROFILE_ID, WEIGHT_PROFILES, weightProfile, type WeightProfile } from '@aom-parse/parser'
import './smurf.css'

/**
 * Perfil de pesos escolhido para a % do Smurf Detector (packages/parser/src/weightProfiles.ts). Vale para a página
 * inteira (comparações, matriz, ranking e busca no banco) e fica lembrado no aparelho.
 */
const KEY = 'smurf-weight-profile'
const listeners = new Set<() => void>()

function read(): WeightProfile {
  try {
    return weightProfile(localStorage.getItem(KEY))
  } catch {
    return weightProfile(null)
  }
}

let current = read()

export function setWeightProfile(id: string) {
  current = weightProfile(id)
  try {
    localStorage.setItem(KEY, current.id)
  } catch {
    /* sem localStorage: vale só nesta página */
  }
  for (const l of listeners) l()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** O perfil em uso. Para o Padrão devolve undefined, como se nenhum perfil tivesse sido passado (a nota de sempre). */
export function useWeightProfile(): WeightProfile | undefined {
  const p = useSyncExternalStore(subscribe, () => current, () => current)
  return p.id === DEFAULT_WEIGHT_PROFILE_ID ? undefined : p
}

/** Seletor do perfil de pesos. */
export function WeightProfilePicker({ note }: { note?: string }) {
  const profile = useWeightProfile()
  const id = profile?.id ?? DEFAULT_WEIGHT_PROFILE_ID
  const shown = weightProfile(id)
  return (
    <div className="weight-picker">
      <span className="muted">Como calcular a %:</span>
      <div className="view-toggle" role="radiogroup" aria-label="Perfil de pesos da %">
        {WEIGHT_PROFILES.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={p.id === id} className={p.id === id ? 'on' : ''} title={p.summary} onClick={() => setWeightProfile(p.id)}>
            {p.label}
          </button>
        ))}
      </div>
      <span className="muted small weight-summary">
        <strong>{shown.label}:</strong> {shown.summary}
        {note && profile ? ` ${note}` : ''}
      </span>
    </div>
  )
}
