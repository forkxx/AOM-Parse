// Relatório de uma partida (aba Analisar replay) nos três formatos.
import {
  BODY,
  DISPLAY,
  FOOTER_H,
  GOLD,
  MUTED,
  SOFT,
  TEAM_COLORS,
  TEXT,
  circleImage,
  drawFooter,
  drawHeader,
  ellipsis,
  fitSize,
  font,
  glass,
  mentionPill,
  paintBackground,
  roundedImage,
  shadowText,
  sparkline,
  type Assets,
  type Ctx,
  type Format,
} from './canvas'
import { godImage, loadedImage, mapImage } from '../ui/gameArt'

export interface ReplayCardPlayer {
  name: string
  god: string | null
  team: number
  eapm: number | null
  /** Segundos do avanço para a Era Clássica, a Heroica e a Mítica (null se não avançou). */
  classicalSec: number | null
  heroicSec: number | null
  mythicSec: number | null
  /** Unidade militar mais treinada, já com nome legível. */
  topUnit: { name: string; count: number } | null
  /** eAPM minuto a minuto, para a curva ao fundo do painel. */
  curve: number[] | null
}

export interface ReplayCardData {
  map: string
  durationSecs: number
  build: number | null
  players: ReplayCardPlayer[]
}

const clock = (secs: number) => `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`

export const prettyMap = (map: string) =>
  (map || 'Mapa desconhecido')
    .replace(/^rm_/i, '')
    .replace(/_aom$/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/(^|\s)(\p{Ll})/gu, (_, sep: string, c: string) => sep + c.toUpperCase())

/** Os jogadores agrupados por time, na ordem do time. */
export function teamsOf(players: ReplayCardPlayer[]) {
  const ids = [...new Set(players.map((p) => p.team))].sort((a, b) => a - b)
  return ids.map((id) => players.filter((p) => p.team === id))
}

export function modeLabel(players: ReplayCardPlayer[]) {
  const teams = teamsOf(players)
  if (teams.length >= 2 && teams.length <= 4) return teams.map((t) => t.length).join('v')
  return `${players.length} jogadores`
}

const time = (secs: number | null) => (secs == null ? '—' : clock(secs))

function stats(p: ReplayCardPlayer) {
  return [
    { label: 'eAPM', value: p.eapm == null ? '—' : String(Math.round(p.eapm)) },
    { label: 'Era Clássica', value: time(p.classicalSec) },
    { label: 'Era Heroica', value: time(p.heroicSec) },
    { label: 'Era Mítica', value: time(p.mythicSec) },
  ]
}

/** "Fuxi · Tiger Cavalry ×24": deus maior e a unidade mais treinada. */
function subtitle(p: ReplayCardPlayer) {
  return [p.god, p.topUnit ? `${p.topUnit.name} ×${p.topUnit.count}` : null].filter(Boolean).join('  ·  ')
}

/** Um painel de jogador. Painéis altos ganham nome grande, estatísticas embaixo e a curva de ações ao fundo. */
function playerPanel(ctx: Ctx, p: ReplayCardPlayer, x: number, y: number, w: number, h: number, color: string, mention: boolean) {
  glass(ctx, x, y, w, h, 22, color)
  const padR = 28
  const tall = h >= 230
  const st = stats(p)
  // Retrato do deus à esquerda do nome, quando o site tem a imagem.
  const portrait = loadedImage(p.god ? godImage(p.god) : null)
  const av = portrait ? (tall ? Math.min(120, h * 0.34) : Math.min(68, h * 0.66)) : 0
  const padL = 40 + (av ? av + 22 : 0)
  const inner = w - padL - padR

  const sub = subtitle(p)
  if (p.curve && p.curve.length > 1) {
    const sh = tall ? h * 0.42 : h * 0.6
    sparkline(ctx, p.curve, x + 10, y + h - sh - 6, w - 16, sh, color, 0.35)
  }

  if (portrait) {
    const cx = x + 40 + av / 2
    const cy = tall ? y + 26 + av / 2 : y + h / 2
    circleImage(ctx, portrait, cx, cy, av / 2, color)
  }

  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  if (tall) {
    const nameBase = Math.min(92, h * 0.3)
    const pillW = mention ? Math.min(240, inner * 0.36) : 0
    const nameSize = fitSize(ctx, p.name, DISPLAY, nameBase, inner - pillW - (pillW ? 20 : 0), 700, 34)
    font(ctx, DISPLAY, nameSize)
    const nameY = y + 26 + nameSize * 0.85
    shadowText(ctx, ellipsis(ctx, p.name, inner - pillW), x + padL, nameY)
    if (mention) mentionPill(ctx, x + w - padR - pillW, nameY - nameSize * 0.62, pillW, Math.min(56, nameSize * 0.7))
    if (sub) {
      font(ctx, BODY, Math.min(34, h * 0.11), 500)
      ctx.fillStyle = color
      ctx.fillText(ellipsis(ctx, sub, inner), x + padL, nameY + Math.min(46, h * 0.15))
    }
    const statsX = x + 40
    const colW = (w - 40 - padR) / st.length
    const valSize = Math.min(78, h * 0.2, colW * 0.42)
    const labSize = Math.min(24, valSize * 0.4)
    const labY = y + h - 28
    st.forEach((s, i) => {
      const cx = statsX + i * colW
      font(ctx, DISPLAY, valSize)
      ctx.fillStyle = TEXT
      ctx.fillText(s.value, cx, labY - labSize - 12)
      font(ctx, BODY, labSize, 500)
      ctx.fillStyle = SOFT
      ctx.fillText(ellipsis(ctx, s.label, colW - 10), cx, labY)
    })
  } else {
    // Linha única: nome e deus à esquerda, estatísticas à direita.
    const statsW = inner * 0.58
    const nameW = inner - statsW - 20
    const nameSize = fitSize(ctx, p.name, DISPLAY, Math.min(64, h * 0.42), nameW, 700, 22)
    font(ctx, DISPLAY, nameSize)
    const cy = y + h / 2
    shadowText(ctx, ellipsis(ctx, p.name, nameW), x + padL, sub ? cy + nameSize * 0.12 : cy + nameSize * 0.33)
    if (sub) {
      font(ctx, BODY, Math.min(24, h * 0.2), 500)
      ctx.fillStyle = color
      ctx.fillText(ellipsis(ctx, sub, nameW), x + padL, cy + nameSize * 0.12 + Math.min(30, h * 0.26))
    }
    const colW = statsW / st.length
    const valSize = Math.min(48, h * 0.36, colW * 0.4)
    st.forEach((s, i) => {
      const cx = x + padL + nameW + 20 + i * colW
      font(ctx, DISPLAY, valSize)
      ctx.fillStyle = TEXT
      ctx.fillText(s.value, cx, cy + valSize * 0.2)
      font(ctx, BODY, Math.min(18, valSize * 0.42), 500)
      ctx.fillStyle = SOFT
      ctx.fillText(ellipsis(ctx, s.label, colW - 8), cx, cy + valSize * 0.2 + Math.min(26, h * 0.22))
    })
  }
}

/** Selo "VS" entre os times. */
function versus(ctx: Ctx, cx: number, cy: number, r: number) {
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fillStyle = '#14171d'
  ctx.fill()
  ctx.lineWidth = 3
  ctx.strokeStyle = GOLD
  ctx.stroke()
  ctx.restore()
  font(ctx, DISPLAY, r * 0.9)
  ctx.fillStyle = GOLD
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('VS', cx, cy + 2)
  ctx.textAlign = 'left'
}

/** Pilha de painéis de um time, com altura máxima por painel. Devolve a altura usada. */
function teamStack(ctx: Ctx, team: ReplayCardPlayer[], color: string, x: number, y: number, w: number, h: number, gap: number, maxPanel: number, mention: boolean) {
  const ph = Math.min(maxPanel, (h - gap * (team.length - 1)) / team.length)
  team.forEach((p, i) => playerPanel(ctx, p, x, y + i * (ph + gap), w, ph, color, mention))
  return ph * team.length + gap * (team.length - 1)
}

export function drawReplayReport(ctx: Ctx, f: Format, data: ReplayCardData, assets: Assets) {
  const W = f.width
  const H = f.height
  const pad = f.id === 'wide' ? 84 : 64
  const top = f.id === 'stories' ? 110 : 56
  const contentW = W - pad * 2
  paintBackground(ctx, W, H)

  const mode = modeLabel(data.players)
  drawHeader(ctx, assets, pad, top, contentW, 'ANÁLISE DE REPLAY', mode)

  // Título: nome do mapa, grande, e a linha de detalhes.
  const title = prettyMap(data.map).toUpperCase()
  const titleBase = f.id === 'stories' ? 168 : f.id === 'wide' ? 150 : 128
  // Minimapa do jogo à direita do título, quando o site tem a imagem.
  const minimap = loadedImage(mapImage(data.map))
  const mapSize = minimap ? (f.id === 'stories' ? 220 : f.id === 'wide' ? 190 : 160) : 0
  const titleW = contentW - (mapSize ? mapSize + 32 : 0)
  if (minimap) roundedImage(ctx, minimap, pad + contentW - mapSize, top + 84, mapSize, mapSize, 18, GOLD)
  const titleSize = fitSize(ctx, title, DISPLAY, titleBase, titleW)
  font(ctx, DISPLAY, titleSize)
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  let y = top + 68 + 28 + titleSize * 0.82
  shadowText(ctx, title, pad, y)
  font(ctx, BODY, f.id === 'square' ? 30 : 34, 500)
  ctx.fillStyle = SOFT
  const details = [`${clock(data.durationSecs)} de partida`, data.build ? `build ${data.build}` : null].filter(Boolean).join('  ·  ')
  y += f.id === 'square' ? 50 : 58
  ctx.fillText(ellipsis(ctx, details, titleW), pad, y)
  y += f.id === 'stories' ? 70 : 40
  if (minimap) y = Math.max(y, top + 84 + mapSize + 28)

  const bottom = H - (f.id === 'stories' ? 120 : 44) - FOOTER_H - 48
  const areaH = bottom - y
  const teams = teamsOf(data.players)
  const mention = f.id === 'stories'
  const gap = data.players.length > 4 ? 14 : 22

  if (f.id === 'wide' && teams.length === 2) {
    const vsR = 52
    const colW = (contentW - vsR * 2 - 60) / 2
    const maxPanel = 330
    const hA = Math.min(areaH, teams[0]!.length * maxPanel + gap * (teams[0]!.length - 1))
    const hB = Math.min(areaH, teams[1]!.length * maxPanel + gap * (teams[1]!.length - 1))
    const used = Math.max(hA, hB)
    const y0 = y + (areaH - used) / 2
    teamStack(ctx, teams[0]!, TEAM_COLORS[0]!, pad, y0 + (used - hA) / 2, colW, hA, gap, maxPanel, mention)
    teamStack(ctx, teams[1]!, TEAM_COLORS[1]!, W - pad - colW, y0 + (used - hB) / 2, colW, hB, gap, maxPanel, mention)
    versus(ctx, W / 2, y0 + used / 2, vsR)
  } else {
    // Times empilhados, com o selo VS entre eles.
    const vsH = teams.length > 1 ? (f.id === 'stories' ? 130 : 64) : 0
    const nVs = Math.max(0, teams.length - 1)
    const n = data.players.length
    const maxPanel = f.id === 'stories' ? 460 : 260
    const ph = Math.min(maxPanel, (areaH - nVs * vsH - gap * Math.max(0, n - teams.length)) / n)
    const used = ph * n + gap * Math.max(0, n - teams.length) + nVs * vsH
    let cy = y + (areaH - used) / 2
    teams.forEach((team, i) => {
      if (i > 0) {
        versus(ctx, W / 2, cy + vsH / 2, Math.min(46, vsH * 0.42))
        cy += vsH
      }
      cy += teamStack(ctx, team, TEAM_COLORS[i % TEAM_COLORS.length]!, pad, cy, contentW, ph * team.length + gap * (team.length - 1), gap, maxPanel, mention)
    })
  }

  if (data.players.some((p) => p.eapm != null)) {
    font(ctx, BODY, 20, 500)
    ctx.fillStyle = MUTED
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.fillText(ellipsis(ctx, 'eAPM: ações efetivas por minuto (curva ao fundo). Eras: quando o avanço foi pedido.', contentW), pad, bottom + 32)
  }

  drawFooter(ctx, assets, pad, H - (f.id === 'stories' ? 120 : 44), contentW)
}
