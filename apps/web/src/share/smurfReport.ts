// Relatórios do Smurf Detector: um par de contas (nota, veredito e o que bateu) e o resumo de quem se
// parece com quem. Só desenha: a nota e o veredito vêm prontos da página, sem mexer no cálculo.
import {
  BODY,
  DISPLAY,
  FOOTER_H,
  GOLD,
  MODERATE,
  MUTED,
  SOFT,
  STRONG,
  TEXT,
  WEAK,
  bar,
  drawFooter,
  drawHeader,
  ellipsis,
  fitSize,
  font,
  glass,
  paintBackground,
  pct,
  shadowText,
  todayLabel,
  wrap,
  type Assets,
  type Ctx,
  type Format,
} from './canvas'

export type Strength = 'strong' | 'moderate' | 'weak'

export const strengthColor = (s: string) => (s === 'strong' ? STRONG : s === 'moderate' ? MODERATE : WEAK)

export interface SmurfPairData {
  a: string
  b: string
  replaysA: number
  replaysB: number
  score: number
  title: string
  strength: string
  notes: string[]
  groups: { label: string; similarity: number | null }[]
}

export interface SmurfSummaryData {
  accounts: number
  replays: number
  pairs: { a: string; b: string; score: number; strength: string }[]
}

const CAVEAT = 'Semelhança de hábitos é um indício, não uma prova.'

/** Anel com a nota no meio. */
export function gauge(ctx: Ctx, cx: number, cy: number, r: number, value: number, color: string) {
  const lw = r * 0.16
  const start = Math.PI * 0.75
  const sweep = Math.PI * 1.5
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineWidth = lw
  ctx.strokeStyle = 'rgba(255,255,255,0.1)'
  ctx.beginPath()
  ctx.arc(cx, cy, r, start, start + sweep)
  ctx.stroke()
  ctx.shadowColor = color
  ctx.shadowBlur = r * 0.25
  ctx.strokeStyle = color
  ctx.beginPath()
  ctx.arc(cx, cy, r, start, start + sweep * Math.max(0.01, Math.min(1, value)))
  ctx.stroke()
  ctx.restore()
  font(ctx, DISPLAY, r * 0.78)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  shadowText(ctx, pct(value), cx, cy + r * 0.02)
  font(ctx, BODY, r * 0.13, 500)
  ctx.fillStyle = SOFT
  ctx.fillText('de semelhança', cx, cy + r * 0.5)
  ctx.textAlign = 'left'
}

/** Lista de grupos de hábitos com barras. Devolve a altura usada. */
function groupBars(ctx: Ctx, groups: SmurfPairData['groups'], x: number, y: number, w: number, rowH: number) {
  const labelW = w * 0.46
  const valueW = 90
  groups.forEach((g, i) => {
    const cy = y + i * rowH + rowH / 2
    font(ctx, BODY, Math.min(30, rowH * 0.42), 500)
    ctx.fillStyle = TEXT
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillText(ellipsis(ctx, g.label, labelW - 16), x, cy)
    bar(ctx, x + labelW, cy - rowH * 0.13, w - labelW - valueW - 14, rowH * 0.26, g.similarity, GOLD)
    font(ctx, DISPLAY, Math.min(40, rowH * 0.55))
    ctx.textAlign = 'right'
    ctx.fillText(pct(g.similarity), x + w, cy + 2)
    ctx.textAlign = 'left'
  })
  return rowH * groups.length
}

export function namesLine(ctx: Ctx, a: string, b: string, x: number, y: number, w: number, base: number) {
  const text = `${a}  ×  ${b}`
  const size = fitSize(ctx, text, DISPLAY, base, w, 700, 30)
  font(ctx, DISPLAY, size)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  // Desenha o "×" em dourado.
  const left = `${a}  `
  const lw = ctx.measureText(left).width
  const xw = ctx.measureText('×  ').width
  shadowText(ctx, ellipsis(ctx, a, w), x, y)
  ctx.fillStyle = GOLD
  ctx.fillText('×', x + lw, y)
  shadowText(ctx, b, x + lw + xw, y)
  return size
}

export function notesBlock(ctx: Ctx, notes: string[], x: number, y: number, w: number, size: number, maxLines: number) {
  font(ctx, BODY, size, 500)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  let cy = y
  let left = maxLines
  for (const n of notes) {
    if (left <= 0) break
    const lines = wrap(ctx, n, w - 28, left)
    ctx.fillStyle = GOLD
    ctx.fillText('•', x, cy)
    ctx.fillStyle = SOFT
    for (const l of lines) {
      ctx.fillText(l, x + 28, cy)
      cy += size * 1.4
    }
    left -= lines.length
  }
  return cy - y
}

export function caveat(ctx: Ctx, x: number, y: number, size: number) {
  font(ctx, BODY, size, 700)
  ctx.fillStyle = MUTED
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(CAVEAT, x, y)
}

export function drawSmurfPair(ctx: Ctx, f: Format, d: SmurfPairData, assets: Assets, page?: string) {
  const W = f.width
  const H = f.height
  const pad = f.id === 'wide' ? 84 : 64
  const top = f.id === 'stories' ? 110 : 56
  const footBottom = H - (f.id === 'stories' ? 120 : 44)
  const cw = W - pad * 2
  const color = strengthColor(d.strength)
  paintBackground(ctx, W, H)
  drawHeader(ctx, assets, pad, top, cw, 'SMURF DETECTOR', page ? `${page}  ·  ${todayLabel()}` : todayLabel())
  const groups = d.groups.filter((g) => g.similarity != null)
  const sub = `${d.replaysA} × ${d.replaysB} replays comparados`

  if (f.id === 'stories') {
    let y = top + 68 + 70
    // Nomes empilhados, para caberem nicks longos.
    for (const [i, name] of [d.a, d.b].entries()) {
      const size = fitSize(ctx, name, DISPLAY, 132, cw, 700, 40)
      font(ctx, DISPLAY, size)
      y += size * 0.82
      ctx.textAlign = 'center'
      ctx.textBaseline = 'alphabetic'
      shadowText(ctx, name, W / 2, y)
      if (i === 0) {
        font(ctx, DISPLAY, 64)
        ctx.fillStyle = GOLD
        ctx.fillText('×', W / 2, y + 74)
        y += 100
      }
    }
    font(ctx, BODY, 30, 500)
    ctx.fillStyle = SOFT
    ctx.textAlign = 'center'
    ctx.fillText(sub, W / 2, y + 56)
    y += 56
    const r = 170
    gauge(ctx, W / 2, y + 50 + r, r, d.score, color)
    y += 50 + r * 2
    font(ctx, DISPLAY, 72)
    ctx.fillStyle = color
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.fillText(d.title.toUpperCase(), W / 2, y + 20)
    ctx.textAlign = 'left'
    y += 60
    const rows = groups.slice(0, 6)
    const boxH = rows.length * 68 + 44
    glass(ctx, pad, y, cw, boxH, 24)
    groupBars(ctx, rows, pad + 36, y + 22, cw - 72, 68)
    y += boxH + 56
    const caveatY = footBottom - FOOTER_H - 30
    const lines = Math.floor((caveatY - 40 - y) / (28 * 1.4)) + 1
    if (lines > 0) notesBlock(ctx, d.notes.slice(0, 2), pad, y, cw, 28, Math.min(4, lines))
    caveat(ctx, pad, caveatY, 28)
  } else if (f.id === 'square') {
    let y = top + 68 + 36
    const size = namesLine(ctx, d.a, d.b, pad, y + 90, cw, 104)
    y += 90 + size * 0.15 + 30
    font(ctx, BODY, 26, 500)
    ctx.fillStyle = SOFT
    ctx.textAlign = 'left'
    ctx.fillText(sub, pad, y)
    y += 30
    const r = 150
    const gx = pad + r + 10
    gauge(ctx, gx, y + r + 20, r, d.score, color)
    font(ctx, DISPLAY, fitSize(ctx, d.title.toUpperCase(), DISPLAY, 46, r * 2 + 40))
    ctx.fillStyle = color
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.fillText(d.title.toUpperCase(), gx, y + r * 2 + 66)
    const bx = pad + r * 2 + 70
    const rows = groups.slice(0, 6)
    const rowH = 58
    const boxH = rows.length * rowH + 40
    glass(ctx, bx - 26, y + 6, W - pad - bx + 26, boxH, 22)
    groupBars(ctx, rows, bx, y + 26, W - pad - bx - 24, rowH)
    y = Math.max(y + r * 2 + 100, y + boxH + 40)
    const nh = notesBlock(ctx, d.notes.slice(0, 1), pad, y, cw, 24, 2)
    caveat(ctx, pad, Math.max(y + nh + 8, footBottom - FOOTER_H - 24), 24)
  } else {
    let y = top + 68 + 30
    const size = namesLine(ctx, d.a, d.b, pad, y + 110, cw, 130)
    y += 110 + size * 0.15 + 34
    font(ctx, BODY, 30, 500)
    ctx.fillStyle = SOFT
    ctx.textAlign = 'left'
    ctx.fillText(sub, pad, y)
    y += 30
    const r = 170
    const gx = pad + r + 30
    gauge(ctx, gx, y + r + 30, r, d.score, color)
    const title = d.title.toUpperCase()
    font(ctx, DISPLAY, fitSize(ctx, title, DISPLAY, 54, r * 2 + 80))
    ctx.fillStyle = color
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.fillText(title, gx, y + r * 2 + 84)
    const bx = pad + r * 2 + 150
    const rows = groups.slice(0, 7)
    const rowH = 60
    const boxH = rows.length * rowH + 40
    glass(ctx, bx - 30, y + 10, W - pad - bx + 30, boxH, 24)
    groupBars(ctx, rows, bx, y + 30, W - pad - bx - 30, rowH)
    const ny = y + boxH + 56
    notesBlock(ctx, d.notes.slice(0, 1), bx - 30, ny, W - pad - bx + 30, 24, 2)
    caveat(ctx, pad, footBottom - FOOTER_H - 26, 24)
  }

  drawFooter(ctx, assets, pad, footBottom, cw)
}

export function drawSmurfSummary(ctx: Ctx, f: Format, d: SmurfSummaryData, assets: Assets) {
  const W = f.width
  const H = f.height
  const pad = f.id === 'wide' ? 84 : 64
  const top = f.id === 'stories' ? 110 : 56
  const footBottom = H - (f.id === 'stories' ? 120 : 44)
  const cw = W - pad * 2
  paintBackground(ctx, W, H)
  drawHeader(ctx, assets, pad, top, cw, 'SMURF DETECTOR', todayLabel())

  const title = 'QUEM SE PARECE COM QUEM'
  const tSize = fitSize(ctx, title, DISPLAY, f.id === 'stories' ? 150 : f.id === 'wide' ? 130 : 104, cw)
  font(ctx, DISPLAY, tSize)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  let y = top + 68 + 28 + tSize * 0.82
  shadowText(ctx, title, pad, y)
  font(ctx, BODY, f.id === 'square' ? 28 : 32, 500)
  ctx.fillStyle = SOFT
  y += f.id === 'square' ? 48 : 56
  ctx.fillText(`${d.accounts} contas · ${d.replays} replays analisados · pares mais parecidos primeiro`, pad, y)
  y += f.id === 'stories' ? 60 : 34

  const maxRows = f.id === 'stories' ? 9 : f.id === 'wide' ? 10 : 6
  const twoCols = f.id === 'wide' && d.pairs.length > 5
  const rows = d.pairs.slice(0, maxRows)
  const caveatY = footBottom - FOOTER_H - 26
  const areaH = caveatY - 96 - y
  const perCol = twoCols ? Math.ceil(rows.length / 2) : rows.length
  const gap = 16
  const rowH = Math.min(f.id === 'stories' ? 140 : 112, (areaH - gap * (perCol - 1)) / Math.max(1, perCol))
  const colW = twoCols ? (cw - 30) / 2 : cw

  // Mesmo tamanho de letra nos nomes de todas as linhas (o do par mais comprido).
  const valueW0 = rowH * 1.05
  const nameW0 = colW - 34 - rowH * 0.5 - colW * 0.24 - valueW0 - 40
  const nameSize = Math.min(...rows.map((p) => fitSize(ctx, `${p.a}  ×  ${p.b}`, DISPLAY, rowH * 0.4, nameW0, 700, 20)))
  rows.forEach((p, i) => {
    const col = twoCols ? Math.floor(i / perCol) : 0
    const idx = twoCols ? i % perCol : i
    const x = pad + col * (colW + 30)
    const ry = y + idx * (rowH + gap)
    const color = strengthColor(p.strength)
    glass(ctx, x, ry, colW, rowH, 20, color)
    const cy = ry + rowH / 2
    font(ctx, DISPLAY, rowH * 0.42)
    ctx.fillStyle = GOLD
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillText(`${i + 1}`, x + 34, cy + 2)
    const nameX = x + 34 + rowH * 0.5
    const valueW = rowH * 1.05
    const barW = colW * 0.24
    const nameW = colW - (nameX - x) - barW - valueW - 40
    const text = `${p.a}  ×  ${p.b}`
    font(ctx, DISPLAY, nameSize)
    ctx.fillStyle = TEXT
    ctx.fillText(ellipsis(ctx, text, nameW), nameX, cy + 2)
    bar(ctx, x + colW - valueW - barW - 16, cy - rowH * 0.07, barW, rowH * 0.14, p.score, color)
    font(ctx, DISPLAY, rowH * 0.46)
    ctx.fillStyle = color === WEAK ? TEXT : color
    ctx.textAlign = 'right'
    ctx.fillText(pct(p.score), x + colW - 26, cy + 2)
    ctx.textAlign = 'left'
  })

  // Legenda das cores.
  const legend: [string, string][] = [
    [STRONG, 'muito parecidos'],
    [MODERATE, 'parecidos em parte'],
    [WEAK, 'diferentes'],
  ]
  font(ctx, BODY, 22, 500)
  ctx.textBaseline = 'middle'
  let lx = pad
  const ly = caveatY - 46
  for (const [c, t] of legend) {
    ctx.fillStyle = c
    ctx.beginPath()
    ctx.arc(lx + 8, ly, 8, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = SOFT
    ctx.fillText(t, lx + 24, ly + 1)
    lx += 24 + ctx.measureText(t).width + 32
  }
  caveat(ctx, pad, caveatY, 24)
  drawFooter(ctx, assets, pad, footBottom, cw)
}
