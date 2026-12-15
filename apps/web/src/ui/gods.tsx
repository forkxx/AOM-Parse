import { useState, type CSSProperties } from 'react'
import { godImage } from './gameArt'

/**
 * Retrato do deus e selo do panteão. O retrato é a imagem do jogo (public/game/gods) com a borda na cor do
 * panteão; sem imagem, ou se ela não carregar, a inicial do deus na cor do panteão.
 */

export type Pantheon = 'grego' | 'egípcio' | 'nórdico' | 'atlante' | 'chinês' | 'japonês' | 'asteca'

export const PANTHEONS: Record<Pantheon, { label: string; color: string; seal: string }> = {
  grego: { label: 'Grego', color: '#4f8cff', seal: 'M3 13h10M4 13V7M8 13V7M12 13V7M2 7l6-4 6 4z' },
  egípcio: { label: 'Egípcio', color: '#e0b04a', seal: 'M8 2l6 12H2z' },
  nórdico: { label: 'Nórdico', color: '#7dc7d9', seal: 'M8 2v12M8 6l4-3M8 6L4 3M8 10l4-3M8 10L4 7' },
  atlante: { label: 'Atlante', color: '#3fc1a5', seal: 'M2 9c2-3 4-3 6 0s4 3 6 0M2 13c2-3 4-3 6 0s4 3 6 0' },
  chinês: { label: 'Chinês', color: '#ff7b72', seal: 'M8 2.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11M8 2.5a2.75 2.75 0 0 1 0 5.5a2.75 2.75 0 0 0 0 5.5' },
  japonês: { label: 'Japonês', color: '#d98bd9', seal: 'M8 2a6 6 0 1 0 0 12a6 6 0 1 0 0-12M8 5.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5' },
  asteca: { label: 'Asteca', color: '#f0883e', seal: 'M2 14h12M4 14v-3h8v3M6 11V8h4v3M7 8V5h2v3' },
}

const GODS: Record<string, Pantheon> = {
  zeus: 'grego', hades: 'grego', poseidon: 'grego', demeter: 'grego',
  ra: 'egípcio', isis: 'egípcio', set: 'egípcio',
  odin: 'nórdico', thor: 'nórdico', loki: 'nórdico', freyr: 'nórdico',
  kronos: 'atlante', cronos: 'atlante', oranos: 'atlante', ouranos: 'atlante', urano: 'atlante', gaia: 'atlante',
  fuxi: 'chinês', nuwa: 'chinês', shennong: 'chinês',
  amaterasu: 'japonês', tsukuyomi: 'japonês', susanoo: 'japonês',
  quetzalcoatl: 'asteca', huitzilopochtli: 'asteca', tezcatlipoca: 'asteca',
}

function normalize(name: string) {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
}

export function pantheonOf(god: string): Pantheon | null {
  return GODS[normalize(god)] ?? null
}

export function GodPortrait({ god, small }: { god: string; small?: boolean }) {
  const p = pantheonOf(god)
  const color = p ? PANTHEONS[p].color : undefined
  const initial = god.trim()[0]?.toUpperCase() ?? '?'
  const src = godImage(god)
  const [failed, setFailed] = useState<string | null>(null)
  if (src && failed !== src) {
    return (
      <span className={`god-portrait has-art${small ? ' small' : ''}`} style={color ? ({ '--c': color } as CSSProperties) : undefined} title={god} aria-hidden="true">
        <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(src)} />
      </span>
    )
  }
  return (
    <span className={`god-portrait${small ? ' small' : ''}`} style={color ? ({ '--c': color } as CSSProperties) : undefined} title={god || 'Deus desconhecido'} aria-hidden="true">
      {/^\d/.test(initial) ? '?' : initial}
    </span>
  )
}

export function PantheonSeal({ god }: { god: string }) {
  const p = pantheonOf(god)
  if (!p) return null
  const { label, color, seal } = PANTHEONS[p]
  return (
    <span className="seal" style={{ '--c': color } as CSSProperties}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d={seal} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {label}
    </span>
  )
}
