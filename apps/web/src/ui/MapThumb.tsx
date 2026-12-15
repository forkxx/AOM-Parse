import { useState } from 'react'
import { mapImage } from './gameArt'

/**
 * Miniatura do mapa: o minimapa do jogo quando o site tem a imagem (public/game/maps). Sem imagem, ou se ela
 * não carregar, um desenho abstrato gerado a partir do nome, sempre igual para o mesmo mapa.
 */
const PALETTES = [
  ['#a9c9de', '#5a7f99', '#e8f1f7'],
  ['#d9b26a', '#8c6a2f', '#4e9f86'],
  ['#2f6f8f', '#3f8f5a', '#1d4d68'],
  ['#7c8b77', '#c9d2c4', '#59684f'],
  ['#8f5a3a', '#c98f4f', '#5b3a26'],
  ['#4f7a3a', '#86b06a', '#2f4f26'],
  ['#6a5a8f', '#a08fc9', '#3f3460'],
]

function hash(text: string) {
  let h = 2166136261
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return h >>> 0
}

export function MapThumb({ name, map }: { name: string; map?: string }) {
  const src = mapImage(map ?? name)
  const [failed, setFailed] = useState<string | null>(null)
  if (src && failed !== src) {
    return (
      <div className="map-thumb has-art" aria-hidden="true">
        <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(src)} />
        <span>{name}</span>
      </div>
    )
  }
  const h = hash(name.toLowerCase())
  const [a, b, c] = PALETTES[h % PALETTES.length]!
  const x1 = 20 + (h % 40)
  const y1 = 25 + ((h >> 6) % 40)
  const x2 = 55 + ((h >> 12) % 35)
  const y2 = 40 + ((h >> 18) % 40)
  return (
    <div
      className="map-thumb"
      style={{
        background: `radial-gradient(38% 48% at ${x1}% ${y1}%, ${c} 0 60%, transparent 62%), radial-gradient(34% 40% at ${x2}% ${y2}%, ${b} 0 60%, transparent 62%), linear-gradient(135deg, ${a}, ${b})`,
      }}
      aria-hidden="true"
    >
      <span>{name}</span>
    </div>
  )
}
