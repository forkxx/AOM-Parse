import type { CSSProperties } from 'react'
import { HABITS } from './share/profileCard'

/** Barras dos hábitos de comando (a impressão digital do Smurf Detector), na ordem de HABITS. */
export function HabitBars({ values, color }: { values: (number | null)[]; color?: string }) {
  return (
    <div className="habits" style={color ? ({ '--habit': color } as CSSProperties) : undefined}>
      {HABITS.map((h, i) => {
        const v = values[i] ?? null
        return (
          <div key={h.label} className="habit">
            <span>{h.label}</span>
            <b>{v == null ? '—' : `${Math.round(v * 100)}%`}</b>
            <div className="progress">
              <i style={{ width: `${Math.round((v ?? 0) * 100)}%` }} />
            </div>
          </div>
        )
      })}
    </div>
  )
}
