// Cartão do perfil do jogador (página Perfil): teclas de grupo de controle somadas nos replays analisados, hábitos de
// comando (a mesma impressão digital do Smurf Detector) e alguns números. Só desenha o que a página já calculou.
import type { ProfileFingerprint } from '@aom-parse/parser'
import { heat } from '../ui/charts'
import {
  circleImage,
  BODY,
  DISPLAY,
  FOOTER_H,
  GOLD,
  MUTED,
  SOFT,
  TEXT,
  bar,
  drawFooter,
  drawHeader,
  ellipsis,
  fitSize,
  font,
  glass,
  paintBackground,
  pct,
  roundRect,
  shadowText,
  sparkline,
  todayLabel,
  type Assets,
  type Ctx,
  type Format,
} from './canvas'
import { keyboard } from './smurfPairPages'
import { godImage, loadedImage } from '../ui/gameArt'

export interface ProfileCardData {
  name: string
  profileId: number
  replays: number
  /** Vitórias e derrotas nas partidas listadas (não só nas analisadas). */
  wins: number
  losses: number
  /** Deuses mais jogados nos replays analisados, com a contagem. */
  gods: { name: string; count: number }[]
  keys: number[] | null
  habits: { label: string; value: number | null }[]
  numbers: { label: string; value: string }[]
  apmCurve: number[]
}

/** Hábitos do cartão e da página (frações de 0 a 1). */
export const HABITS: { label: string; get: (f: ProfileFingerprint['features']) => number | null }[] = [
  { label: 'Ordens com Shift', get: (f) => f.shiftTask },
  { label: 'Ordens via grupo de controle', get: (f) => f.cgCommandFrac },
  { label: 'Ordens com clique no chão', get: (f) => f.groundFrac },
  { label: 'Ordens a uma unidade só', get: (f) => f.singleUnitFrac },
  { label: 'Cliques repetidos (spam)', get: (f) => f.repeatFrac },
  { label: 'Treino em rajada', get: (f) => f.trainBurst },
]

const secs = (s: number | null) => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`)
const num = (x: number | null, digits = 0) => (x == null ? '—' : x.toLocaleString('pt-BR', { maximumFractionDigits: digits, minimumFractionDigits: digits }))

export function profileCardData(
  p: ProfileFingerprint,
  extra: { profileId: number; name: string; wins: number; losses: number; godName: (civId: number) => string },
): ProfileCardData {
  const f = p.features
  return {
    name: extra.name,
    profileId: extra.profileId,
    replays: p.replays.length,
    wins: extra.wins,
    losses: extra.losses,
    gods: [...p.civs]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([civ, count]) => ({ name: extra.godName(civ), count })),
    keys: f.cgAssignKeys,
    habits: HABITS.map((h) => ({ label: h.label, value: h.get(f) })),
    numbers: [
      { label: 'eAPM', value: num(f.eapm) },
      { label: 'Ctrl+N por minuto', value: num(f.cgAssignPerMin, 1) },
      { label: '1º Ctrl+N', value: secs(f.cgFirstSec) },
      { label: 'Ações no 1º minuto', value: num(f.firstMinuteActions) },
    ],
    apmCurve: f.apmCurve,
  }
}

function heatScale(ctx: Ctx, x: number, y: number, s: number) {
  font(ctx, BODY, 18 * s, 500)
  ctx.fillStyle = MUTED
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText('Pouco uso', x, y)
  const gx = x + ctx.measureText('Pouco uso').width + 14
  const g = ctx.createLinearGradient(gx, 0, gx + 160 * s, 0)
  g.addColorStop(0, heat(0.05)[0])
  g.addColorStop(0.5, heat(0.5)[0])
  g.addColorStop(1, heat(1)[0])
  roundRect(ctx, gx, y - 4 * s, 160 * s, 8 * s, 4 * s)
  ctx.fillStyle = g
  ctx.fill()
  ctx.fillStyle = MUTED
  ctx.fillText('Muito uso', gx + 160 * s + 14, y)
  ctx.textBaseline = 'alphabetic'
}

function panelTitle(ctx: Ctx, text: string, x: number, y: number, size: number) {
  font(ctx, DISPLAY, size)
  ctx.fillStyle = GOLD
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(text.toUpperCase(), x, y + size)
  return size * 1.5
}

/** Painel das teclas. Devolve a altura. */
function keysPanel(ctx: Ctx, d: ProfileCardData, x: number, y: number, w: number, s: number, maxKey = 999) {
  const pad = 28 * s
  const kw = Math.min(maxKey, (w - pad * 2 - Math.max(6, (w - pad * 2) * 0.012) * 9) / 10)
  const h = pad + 32 * s * 1.5 + 26 * s * 1.5 + kw * 1.02 + 46 * s + pad * 0.6
  glass(ctx, x, y, w, h, 22)
  let cy = y + pad
  cy += panelTitle(ctx, 'Teclas de grupo de controle', x + pad, cy, 32 * s)
  const max = Math.max(0.01, ...(d.keys ?? []))
  cy += keyboard(ctx, `Parte dos Ctrl+N em cada tecla · ${d.replays} replay${d.replays === 1 ? '' : 's'}`, SOFT, d.keys, max, x + pad, cy, w - pad * 2, 26 * s * 0.85, maxKey)
  heatScale(ctx, x + pad, cy + 30 * s, s)
  return h
}

/** Painel dos hábitos (barras). Devolve a altura. */
function habitsPanel(ctx: Ctx, d: ProfileCardData, x: number, y: number, w: number, s: number, cols = 1) {
  const pad = 28 * s
  const rowH = 64 * s
  const rows = Math.ceil(d.habits.length / cols)
  const h = pad + 32 * s * 1.5 + rows * rowH + pad * 0.4
  glass(ctx, x, y, w, h, 22)
  let cy = y + pad
  cy += panelTitle(ctx, 'Hábitos de comando', x + pad, cy, 32 * s)
  const gap = 40 * s
  const colW = (w - pad * 2 - gap * (cols - 1)) / cols
  d.habits.forEach((hb, i) => {
    const cx = x + pad + (i % cols) * (colW + gap)
    const ry = cy + Math.floor(i / cols) * rowH
    font(ctx, BODY, 24 * s, 500)
    ctx.fillStyle = SOFT
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    const v = pct(hb.value)
    font(ctx, BODY, 24 * s, 700)
    const vw = ctx.measureText(v).width
    font(ctx, BODY, 24 * s, 500)
    ctx.fillText(ellipsis(ctx, hb.label, colW - vw - 16), cx, ry + 24 * s)
    font(ctx, BODY, 24 * s, 700)
    ctx.fillStyle = TEXT
    ctx.textAlign = 'right'
    ctx.fillText(v, cx + colW, ry + 24 * s)
    ctx.textAlign = 'left'
    bar(ctx, cx, ry + 36 * s, colW, 12 * s, hb.value, GOLD)
  })
  return h
}

/** Faixa dos números (eAPM etc.). Devolve a altura. */
function numbersRow(ctx: Ctx, d: ProfileCardData, x: number, y: number, w: number, s: number, cols = d.numbers.length) {
  const gap = 18 * s
  const rows = Math.ceil(d.numbers.length / cols)
  const cw = (w - gap * (cols - 1)) / cols
  const ch = 118 * s
  d.numbers.forEach((n, i) => {
    const cx = x + (i % cols) * (cw + gap)
    const cy = y + Math.floor(i / cols) * (ch + gap)
    glass(ctx, cx, cy, cw, ch, 18)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    font(ctx, DISPLAY, 56 * s)
    ctx.fillStyle = TEXT
    ctx.fillText(n.value, cx + cw / 2, cy + 64 * s)
    const size = fitSize(ctx, n.label, BODY, 20 * s, cw - 20, 500)
    font(ctx, BODY, size, 500)
    ctx.fillStyle = MUTED
    ctx.fillText(n.label, cx + cw / 2, cy + 96 * s)
  })
  ctx.textAlign = 'left'
  return rows * ch + (rows - 1) * gap
}

/** Curva de eAPM por minuto. Devolve a altura. */
function apmPanel(ctx: Ctx, d: ProfileCardData, x: number, y: number, w: number, h: number, s: number) {
  if (d.apmCurve.length < 2) return 0
  const pad = 28 * s
  glass(ctx, x, y, w, h, 22)
  const t = panelTitle(ctx, 'Ritmo nos primeiros minutos', x + pad, y + pad, 32 * s)
  const top = y + pad + t
  sparkline(ctx, d.apmCurve, x + pad, top, w - pad * 2, h - (top - y) - pad - 26 * s, GOLD)
  font(ctx, BODY, 18 * s, 500)
  ctx.fillStyle = MUTED
  ctx.fillText('minuto 0', x + pad, y + h - pad + 4 * s)
  ctx.textAlign = 'right'
  ctx.fillText(`minuto ${d.apmCurve.length - 1}`, x + w - pad, y + h - pad + 4 * s)
  ctx.textAlign = 'left'
  return h
}

/** Nome do jogador e a linha de baixo (id, replays, vitórias, deuses). Devolve a altura. */
function identity(ctx: Ctx, d: ProfileCardData, x: number, y: number, w: number, base: number, s: number) {
  const size = fitSize(ctx, d.name, DISPLAY, base, w, 700, 30)
  font(ctx, DISPLAY, size)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  shadowText(ctx, ellipsis(ctx, d.name, w), x, y + size * 0.85)
  let h = size * 0.85 + 22 * s
  const games = d.wins + d.losses
  const parts = [
    `Perfil ${d.profileId}`,
    `${d.replays} replay${d.replays === 1 ? '' : 's'} analisado${d.replays === 1 ? '' : 's'}`,
    games ? `${d.wins}V ${d.losses}D (${Math.round((d.wins / games) * 100)}%)` : '',
  ].filter(Boolean)
  font(ctx, BODY, 26 * s, 500)
  ctx.fillStyle = SOFT
  ctx.fillText(ellipsis(ctx, parts.join('  ·  '), w), x, y + h + 26 * s)
  h += 26 * s * 1.5
  const portraits = d.gods.map((g) => loadedImage(godImage(g.name)))
  if (d.gods.length && portraits.some(Boolean)) {
    // Retratos dos deuses mais jogados, cada um com o nome e o número de partidas.
    const r = 20 * s
    const cy = y + h + 10 * s + r
    font(ctx, BODY, 24 * s, 700)
    ctx.textBaseline = 'middle'
    let cx = x
    for (const [i, g] of d.gods.entries()) {
      const label = `${g.name} (${g.count})`
      const need = (portraits[i] ? r * 2 + 10 * s : 0) + ctx.measureText(label).width
      if (cx + need > x + w) break
      if (portraits[i]) {
        circleImage(ctx, portraits[i]!, cx + r, cy, r, GOLD)
        cx += r * 2 + 10 * s
      }
      ctx.fillStyle = GOLD
      ctx.fillText(label, cx, cy)
      cx += ctx.measureText(label).width + 26 * s
    }
    ctx.textBaseline = 'alphabetic'
    h += r * 2 + 20 * s
  } else if (d.gods.length) {
    font(ctx, BODY, 24 * s, 700)
    ctx.fillStyle = GOLD
    const text = `Mais jogados: ${d.gods.map((g) => `${g.name} (${g.count})`).join(', ')}`
    ctx.fillText(ellipsis(ctx, text, w), x, y + h + 24 * s)
    h += 24 * s * 1.5
  }
  return h
}

export function drawProfileCard(ctx: Ctx, f: Format, d: ProfileCardData, assets: Assets) {
  const W = f.width
  const H = f.height
  paintBackground(ctx, W, H)
  if (f.id === 'stories') {
    const pad = 64
    const cw = W - pad * 2
    const footBottom = H - 120
    drawHeader(ctx, assets, pad, 110, cw, 'PERFIL DO JOGADOR', todayLabel())
    let y = 110 + 68 + 50
    y += identity(ctx, d, pad, y, cw, 104, 1) + 34
    y += keysPanel(ctx, d, pad, y, cw, 1) + 28
    y += habitsPanel(ctx, d, pad, y, cw, 1) + 28
    y += numbersRow(ctx, d, pad, y, cw, 1, 2) + 28
    const left = footBottom - FOOTER_H - 30 - y
    if (left > 150) apmPanel(ctx, d, pad, y, cw, Math.min(320, left), 1)
    drawFooter(ctx, assets, pad, footBottom, cw)
  } else if (f.id === 'square') {
    const pad = 56
    const s = 0.8
    const cw = W - pad * 2
    const footBottom = H - 40
    drawHeader(ctx, assets, pad, 48, cw, 'PERFIL DO JOGADOR', todayLabel(), 0.85)
    let y = 48 + 58 + 30
    y += identity(ctx, d, pad, y, cw, 78, s) + 22
    y += keysPanel(ctx, d, pad, y, cw, s, 78) + 20
    y += habitsPanel(ctx, d, pad, y, cw, s, 2) + 20
    if (footBottom - FOOTER_H * 0.85 - 20 - y >= 118 * 0.7) numbersRow(ctx, d, pad, y, cw, 0.7)
    drawFooter(ctx, assets, pad, footBottom, cw, undefined, 0.85)
  } else {
    const pad = 80
    const cw = W - pad * 2
    const footBottom = H - 40
    const s = 0.9
    drawHeader(ctx, assets, pad, 52, cw, 'PERFIL DO JOGADOR', todayLabel())
    const top = 52 + 68 + 36
    const gap = 40
    const lw = cw * 0.52
    const rw = cw - lw - gap
    let y = top
    y += identity(ctx, d, pad, y, lw, 96, s) + 28
    y += keysPanel(ctx, d, pad, y, lw, s) + 24
    numbersRow(ctx, d, pad, y, lw, 0.78)
    const rx = pad + lw + gap
    const hh = habitsPanel(ctx, d, rx, top, rw, s)
    const left = footBottom - FOOTER_H - 28 - (top + hh + 24)
    if (left > 160) apmPanel(ctx, d, rx, top + hh + 24, rw, Math.min(300, left), s)
    drawFooter(ctx, assets, pad, footBottom, cw)
  }
}
