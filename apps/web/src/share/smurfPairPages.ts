// Imagens 2 e 3 do par no Smurf Detector, para postar em sequência depois da imagem 1 (veredito e confiança):
//   2. Hábitos lado a lado: medidor, faixas de leitura e os valores reais de cada hábito (barras espelhadas).
//   3. Detalhes: teclas de grupo de controle, nota por hábito (medido/inferido) e conexão e configuração.
//   4. eAPM por deus: barras agrupadas, uma cor por conta, com destaque para os deuses que as duas jogaram.
//   5. Nomes: todos os nomes que cada conta já usou, quando alguma já trocou.
// Só desenha o que a página já calculou.
import { heat } from '../ui/charts'
import {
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
  font,
  glass,
  paintBackground,
  pct,
  roundRect,
  rgba,
  todayLabel,
  wrap,
  type Assets,
  type Ctx,
  type Format,
} from './canvas'
import { MODERATE, STRONG, WEAK, caveat, fitLines, gauge, namesLine, notesBlock, scoreColor, strengthColor, type SmurfPairData } from './smurfReport'

export const COLOR_A = '#e0b04a'
export const COLOR_B = '#2a9aa5'

export interface SmurfPairExtras {
  moderate: number
  strong: number
  /** Hábitos com os valores reais de cada conta (veja habitRows). */
  habits: { label: string; a: number | null; b: number | null; max: number; unit: '%' | ''; far: boolean }[]
  keys: { a: number[] | null; b: number[] | null }
  levels: { label: string; similarity: number | null; level: string }[]
  setup: { label: string; a: string; b: string; match: boolean | null }[]
  /** eAPM médio por deus (os primeiros da lista da página: deuses em comum e os mais jogados). */
  godEapm?: { god: string; a: number | null; b: number | null; na: number; nb: number; both: boolean }[]
  /** Todos os nomes de cada conta, do mais recente para o mais antigo. */
  names?: { a: UsedName[]; b: UsedName[] }
}

export interface UsedName {
  name: string
  /** Quantas partidas e em que período. */
  use: string
  current: boolean
}

const LEVEL_COLORS: Record<string, [string, string]> = {
  'lido do replay': ['#3fb950', '#04140a'],
  estimado: ['#d29922', '#1a1205'],
  'dado da partida': ['#8b949e', '#0d1117'],
}

/** Moldura comum: fundo, cabeçalho com a página, nomes, título da seção, aviso e rodapé. Devolve a área livre. */
function frame(ctx: Ctx, f: Format, d: SmurfPairData, assets: Assets, page: string, section: string) {
  const W = f.width
  const H = f.height
  const pad = f.id === 'wide' ? 84 : 64
  const top = f.id === 'stories' ? 110 : 56
  const footBottom = H - (f.id === 'stories' ? 120 : 44)
  const cw = W - pad * 2
  paintBackground(ctx, W, H)
  drawHeader(ctx, assets, pad, top, cw, 'SMURF DETECTOR', `${page}  ·  ${d.date ?? todayLabel()}`)
  const base = f.id === 'stories' ? 92 : f.id === 'wide' ? 96 : 76
  const nameY = top + 68 + 26 + base * 0.85
  const size = namesLine(ctx, d.a, d.b, pad, nameY, cw, base)
  let y = nameY + size * 0.2 + 30
  font(ctx, DISPLAY, f.id === 'square' ? 34 : 40)
  ctx.fillStyle = GOLD
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(section, pad, y + 8)
  y += f.id === 'square' ? 30 : 44
  const caveatY = footBottom - FOOTER_H - 26
  caveat(ctx, pad, caveatY, f.id === 'square' ? 22 : 24)
  drawFooter(ctx, assets, pad, footBottom, cw)
  return { x: pad, y, w: cw, bottom: caveatY - 40 }
}

function sectionTitle(ctx: Ctx, text: string, x: number, y: number, size: number, sub?: string) {
  font(ctx, BODY, size, 700)
  ctx.fillStyle = TEXT
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(text, x, y + size)
  let h = size * 1.35
  if (sub) {
    font(ctx, BODY, size * 0.68, 500)
    ctx.fillStyle = MUTED
    ctx.fillText(sub, x, y + h + size * 0.62)
    h += size * 0.95
  }
  return h + size * 0.35
}

/** Chips das faixas de leitura da nota. Devolve a altura usada. */
function bands(ctx: Ctx, x: number, y: number, w: number, size: number, moderate: number, strong: number) {
  const items: [string, string][] = [
    [WEAK, `abaixo de ${pct(moderate)}: sem indícios ou inconclusivo`],
    [MODERATE, `${pct(moderate)} a ${Math.round(strong * 100) - 1}%: moderados`],
    [STRONG, `${pct(strong)} ou mais: fortes`],
  ]
  font(ctx, BODY, size, 700)
  const h = size * 1.9
  let cx = x
  let cy = y
  for (const [c, t] of items) {
    // Um selo mais largo que a coluna diminui a letra até caber.
    let fs = size
    font(ctx, BODY, fs, 700)
    while (ctx.measureText(t).width + size * 1.4 > w && fs > 10) font(ctx, BODY, --fs, 700)
    const tw = ctx.measureText(t).width + size * 1.4
    if (cx > x && cx + tw > x + w) {
      cx = x
      cy += h + size * 0.5
    }
    roundRect(ctx, cx, cy, tw, h, h / 2)
    ctx.fillStyle = rgba(c, 0.2)
    ctx.fill()
    ctx.fillStyle = c === WEAK ? SOFT : c
    ctx.textBaseline = 'middle'
    ctx.fillText(t, cx + size * 0.7, cy + h / 2 + 1)
    cx += tw + size * 0.6
  }
  ctx.textBaseline = 'alphabetic'
  return cy + h - y
}

/** Medidor, veredito e faixas. Devolve a altura usada. */
function verdictBlock(ctx: Ctx, d: SmurfPairData, e: SmurfPairExtras, x: number, y: number, w: number, r: number, titleSize: number, bandSize: number) {
  const color = strengthColor(d.strength)
  gauge(ctx, x + r + 6, y + r + 10, r, d.score, color)
  const tx = x + r * 2 + 50
  const tw = w - (tx - x)
  const t = fitLines(ctx, d.title, BODY, titleSize, tw, 3, 700, Math.round(titleSize * 0.6))
  ctx.fillStyle = color
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  let ty = y + r * 0.25 + t.size * 0.9
  for (const l of t.lines) {
    ctx.fillText(l, tx, ty)
    ty += t.size * 1.15
  }
  const bh = bands(ctx, tx, ty - t.size * 0.4 + 10, tw, bandSize, e.moderate, e.strong)
  return Math.max(r * 2 + 30, ty - y + bh)
}

const fmtValue = (v: number | null, unit: '%' | '') =>
  v == null ? '—' : unit === '%' ? `${v.toLocaleString('pt-BR', { maximumFractionDigits: v < 10 ? 1 : 0 })}%` : String(Math.round(v))

/** Hábitos lado a lado: um ponto por conta em cada linha, com o traço da diferença. Devolve a altura usada. */
function dumbbells(ctx: Ctx, d: SmurfPairData, e: SmurfPairExtras, x: number, y: number, w: number, rowH: number) {
  const size = Math.min(28, rowH * 0.42)
  // Legenda com as cores das contas.
  font(ctx, BODY, size, 700)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  let lx = x
  for (const [name, color] of [
    [d.a, COLOR_A],
    [d.b, COLOR_B],
  ] as const) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(lx + size * 0.4, y + size * 0.5, size * 0.4, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = TEXT
    const label = ellipsis(ctx, name, w / 2 - size * 2)
    ctx.fillText(label, lx + size * 1.1, y + size * 0.55)
    lx += size * 1.1 + ctx.measureText(label).width + size * 1.6
  }
  let cy = y + size * 1.9
  const labelW = w * 0.34
  const valueW = size * 5.2
  const trackX = x + labelW
  const trackW = w - labelW - valueW - size * 0.8
  for (const h of e.habits) {
    const mid = cy + rowH / 2
    font(ctx, BODY, size, h.far ? 700 : 500)
    ctx.fillStyle = TEXT
    ctx.textAlign = 'left'
    ctx.fillText(ellipsis(ctx, h.label, labelW - 12), x, mid)
    ctx.fillStyle = 'rgba(255,255,255,0.12)'
    ctx.fillRect(trackX, mid - 2, trackW, 4)
    const px = (v: number) => trackX + Math.max(0, Math.min(1, v / h.max)) * trackW
    if (h.a != null && h.b != null) {
      ctx.fillStyle = h.far ? '#ff7b72' : 'rgba(205,211,221,0.55)'
      const x0 = Math.min(px(h.a), px(h.b))
      ctx.fillRect(x0, mid - 4, Math.abs(px(h.a) - px(h.b)), 8)
    }
    for (const [v, color] of [
      [h.a, COLOR_A],
      [h.b, COLOR_B],
    ] as const) {
      if (v == null) continue
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(px(v), mid, size * 0.42, 0, Math.PI * 2)
      ctx.fill()
    }
    font(ctx, BODY, size * 0.9, 700)
    ctx.textAlign = 'right'
    const vb = fmtValue(h.b, h.unit)
    ctx.fillStyle = COLOR_B
    ctx.fillText(vb, x + w, mid)
    const wb = ctx.measureText(`  ${vb}`).width
    ctx.fillStyle = MUTED
    ctx.fillText('·', x + w - wb, mid)
    ctx.fillStyle = COLOR_A
    ctx.fillText(fmtValue(h.a, h.unit), x + w - wb - ctx.measureText('·  ').width, mid)
    cy += rowH
  }
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  return cy - y
}

export function drawSmurfSignature(ctx: Ctx, f: Format, d: SmurfPairData, e: SmurfPairExtras, assets: Assets, page = '2/3') {
  const area = frame(ctx, f, d, assets, page, 'HÁBITOS LADO A LADO')
  const { x, w, bottom } = area
  let y = area.y
  const note = 'Valor real de cada conta. Em vermelho, as diferenças grandes.'
  if (f.id === 'stories') {
    y += verdictBlock(ctx, d, e, x, y, w, 120, 44, 21) + 40
    font(ctx, BODY, 24, 500)
    ctx.fillStyle = MUTED
    ctx.fillText(note, x, y)
    y += 30
    const rowH = Math.min(96, (bottom - y - 60) / (e.habits.length + 0.8))
    dumbbells(ctx, d, e, x, y, w, rowH)
  } else if (f.id === 'square') {
    y += verdictBlock(ctx, d, e, x, y, w, 85, 34, 16) + 10
    font(ctx, BODY, 19, 500)
    ctx.fillStyle = MUTED
    ctx.fillText(note, x, y + 6)
    y += 18
    const rowH = Math.min(64, (bottom - y - 30) / (e.habits.length + 0.9))
    dumbbells(ctx, d, e, x, y, w, rowH)
  } else {
    const leftW = 560
    let ly = y + 10
    ly += verdictBlock(ctx, d, e, x, ly, leftW, 110, 40, 17) + 20
    notesBlock(ctx, d.notes.slice(0, 1), x, ly + 10, leftW, 22, 5)
    const rx = x + leftW + 70
    const rw = w - leftW - 70
    const rowH = Math.min(78, (bottom - y - 40) / (e.habits.length + 0.9))
    glass(ctx, rx - 30, y - 6, rw + 30, e.habits.length * rowH + rowH * 1.4 + 30, 24)
    dumbbells(ctx, d, e, rx, y + 14, rw - 20, rowH)
  }
}

/** Um teclado 1..0 colorido pelo uso. Devolve a altura usada. */
export function keyboard(ctx: Ctx, name: string, color: string, values: number[] | null, max: number, x: number, y: number, w: number, nameSize: number, maxKey = 999) {
  font(ctx, BODY, nameSize, 700)
  ctx.fillStyle = color
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(ellipsis(ctx, name, w), x, y + nameSize)
  const top = y + nameSize * 1.5
  const gap = Math.max(6, w * 0.012)
  const kw = Math.min(maxKey, (w - gap * 9) / 10)
  const kh = kw * 1.02
  if (!values) {
    font(ctx, BODY, nameSize * 0.85, 500)
    ctx.fillStyle = MUTED
    ctx.fillText('Não usou grupos de controle.', x, top + kh / 2)
    return top - y + kh
  }
  values.forEach((v, i) => {
    const [bg, fg] = heat(max > 0 ? v / max : 0)
    const kx = x + i * (kw + gap)
    roundRect(ctx, kx, top, kw, kh, kw * 0.14)
    ctx.fillStyle = bg
    ctx.fill()
    ctx.lineWidth = 1.5
    ctx.strokeStyle = 'rgba(255,255,255,0.14)'
    ctx.stroke()
    ctx.fillStyle = fg
    ctx.textAlign = 'center'
    font(ctx, DISPLAY, kh * 0.46)
    ctx.fillText(String((i + 1) % 10), kx + kw / 2, top + kh * 0.52)
    font(ctx, BODY, Math.max(11, kh * 0.2), 700)
    ctx.fillText(pct(v), kx + kw / 2, top + kh * 0.85)
  })
  ctx.textAlign = 'left'
  return top - y + kh
}

function keysSection(ctx: Ctx, d: SmurfPairData, e: SmurfPairExtras, x: number, y: number, w: number, side: boolean, s: number, maxKey = 999) {
  let h = sectionTitle(ctx, 'Teclas de grupo de controle', x, y, 28 * s, 'Parte dos Ctrl+N feita em cada tecla, somando os replays de cada conta.')
  const max = Math.max(0.01, ...(e.keys.a ?? []), ...(e.keys.b ?? []))
  if (side) {
    const kw = (w - 40) / 2
    const ha = keyboard(ctx, d.a, COLOR_A, e.keys.a, max, x, y + h, kw, 24 * s)
    keyboard(ctx, d.b, COLOR_B, e.keys.b, max, x + kw + 40, y + h, kw, 24 * s)
    h += ha
  } else {
    h += keyboard(ctx, d.a, COLOR_A, e.keys.a, max, x, y + h, w, 26 * s, maxKey) + 18 * s
    h += keyboard(ctx, d.b, COLOR_B, e.keys.b, max, x, y + h, w, 26 * s, maxKey)
  }
  // Escala de cor.
  const sy = y + h + 18 * s
  font(ctx, BODY, 18 * s, 500)
  ctx.fillStyle = MUTED
  ctx.textBaseline = 'middle'
  ctx.fillText('Pouco uso', x, sy)
  const gx = x + ctx.measureText('Pouco uso').width + 14
  const g = ctx.createLinearGradient(gx, 0, gx + 160 * s, 0)
  g.addColorStop(0, heat(0.05)[0])
  g.addColorStop(0.5, heat(0.5)[0])
  g.addColorStop(1, heat(1)[0])
  roundRect(ctx, gx, sy - 4 * s, 160 * s, 8 * s, 4 * s)
  ctx.fillStyle = g
  ctx.fill()
  ctx.fillStyle = MUTED
  ctx.fillText('Muito uso', gx + 160 * s + 14, sy)
  ctx.textBaseline = 'alphabetic'
  return h + 36 * s
}

/** Nota por hábito com o selo medido/inferido/cabeçalho. Devolve a altura usada. */
function levelBars(ctx: Ctx, e: SmurfPairExtras, x: number, y: number, w: number, rowH: number, cols: number, maxRows: number) {
  const items = e.levels.slice(0, maxRows * cols)
  const perCol = Math.ceil(items.length / cols)
  const colW = (w - (cols - 1) * 40) / cols
  const size = Math.min(26, rowH * 0.46)
  items.forEach((g, i) => {
    const cx = x + Math.floor(i / perCol) * (colW + 40)
    const cy = y + (i % perCol) * rowH + rowH / 2
    font(ctx, BODY, size, 500)
    ctx.fillStyle = TEXT
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    const labelW = colW * 0.5
    const badge = g.level
    const [bg, fg] = LEVEL_COLORS[badge] ?? [GOLD, '#1a1405']
    font(ctx, BODY, size * 0.72, 700)
    const bw = ctx.measureText(badge).width + size * 0.8
    font(ctx, BODY, size, 500)
    const label = ellipsis(ctx, g.label, labelW - bw - 14)
    ctx.fillText(label, cx, cy)
    const lw = ctx.measureText(label).width
    roundRect(ctx, cx + lw + 10, cy - size * 0.55, bw, size * 1.1, size * 0.55)
    ctx.fillStyle = bg
    ctx.fill()
    font(ctx, BODY, size * 0.72, 700)
    ctx.fillStyle = fg
    ctx.fillText(badge, cx + lw + 10 + size * 0.4, cy + 1)
    const valueW = size * 2.6
    bar(ctx, cx + labelW, cy - size * 0.2, colW - labelW - valueW - 10, size * 0.4, g.similarity, scoreColor(g.similarity))
    font(ctx, DISPLAY, size * 1.25)
    ctx.fillStyle = TEXT
    ctx.textAlign = 'right'
    ctx.fillText(pct(g.similarity), cx + colW, cy + 2)
    ctx.textAlign = 'left'
  })
  ctx.textBaseline = 'alphabetic'
  return perCol * rowH
}

/** Tabela "Conexão e configuração", cortada para caber em `maxH`. Devolve a altura usada. */
function setupTable(ctx: Ctx, d: SmurfPairData, e: SmurfPairExtras, x: number, y: number, w: number, maxH: number, size: number) {
  if (!e.setup.length) return 0
  let h = sectionTitle(ctx, 'Conexão e configuração', x, y, size * 1.15, 'Do cabeçalho do replay. Não entra na nota.')
  const c0 = w * 0.3
  const c3 = size * 5
  const cw = (w - c0 - c3) / 2
  const lineH = size * 1.3
  const rowPad = size * 0.55
  // Cabeçalho da tabela.
  font(ctx, BODY, size * 0.85, 700)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = COLOR_A
  ctx.fillText(ellipsis(ctx, d.a, cw - 12), x + c0, y + h + size)
  ctx.fillStyle = COLOR_B
  ctx.fillText(ellipsis(ctx, d.b, cw - 12), x + c0 + cw, y + h + size)
  h += size * 1.6
  for (const r of e.setup) {
    font(ctx, BODY, size, 500)
    const la = wrap(ctx, r.label, c0 - 16, 2)
    const va = wrap(ctx, r.a, cw - 16, 2)
    const vb = wrap(ctx, r.b, cw - 16, 2)
    const rowH = Math.max(la.length, va.length, vb.length) * lineH + rowPad * 2
    if (h + rowH > maxH) break
    ctx.fillStyle = 'rgba(255,255,255,0.12)'
    ctx.fillRect(x, y + h, w, 1.5)
    const ty = y + h + rowPad + size
    const col = (lines: string[], cx: number, color: string) => {
      ctx.fillStyle = color
      lines.forEach((l, i) => ctx.fillText(l, cx, ty + i * lineH))
    }
    col(la, x, SOFT)
    col(va, x + c0, TEXT)
    col(vb, x + c0 + cw, TEXT)
    const mark = r.match === null ? '—' : r.match ? '= igual' : '≠ diferente'
    font(ctx, BODY, size, 700)
    ctx.fillStyle = r.match ? SOFT : MUTED
    ctx.textAlign = 'right'
    ctx.fillText(mark, x + w, ty)
    ctx.textAlign = 'left'
    h += rowH
  }
  return h
}

export function drawSmurfDetails(ctx: Ctx, f: Format, d: SmurfPairData, e: SmurfPairExtras, assets: Assets, page = '3/3') {
  const area = frame(ctx, f, d, assets, page, 'O QUE BATEU E O QUE NÃO BATEU')
  const { x, w, bottom } = area
  let y = area.y
  if (f.id === 'stories') {
    y += keysSection(ctx, d, e, x, y, w, false, 1) + 10
    y += sectionTitle(ctx, 'Nota por hábito', x, y, 28)
    y += levelBars(ctx, e, x, y, w, 50, 1, 9) + 26
    setupTable(ctx, d, e, x, y, w, bottom - y, 21)
  } else if (f.id === 'square') {
    y += keysSection(ctx, d, e, x, y, w, true, 0.78)
    y += levelBars(ctx, e, x, y, w, 38, 2, 5) + 16
    setupTable(ctx, d, e, x, y, w, bottom - y, 17)
  } else {
    const colW = (w - 70) / 2
    const ky = y + keysSection(ctx, d, e, x, y, colW, false, 0.85, 58) + 4
    setupTable(ctx, d, e, x, ky, colW, bottom - ky + 8, 18)
    const rx = x + colW + 70
    const rows = Math.min(e.levels.length, 10)
    const rowH = Math.min(56, (bottom - y - 70) / Math.max(1, rows))
    glass(ctx, rx - 24, y - 8, colW + 24, 70 + rows * rowH + 14, 22)
    const th = sectionTitle(ctx, 'Nota por hábito', rx, y + 6, 28)
    levelBars(ctx, e, rx, y + 6 + th, colW - 20, rowH, 1, 10)
  }
}

/** Página 4: eAPM médio de cada conta por deus, em barras agrupadas (mesma escala), com o nº de replays. */
export function drawSmurfGodEapm(ctx: Ctx, f: Format, d: SmurfPairData, e: SmurfPairExtras, assets: Assets, page = '4/4') {
  const area = frame(ctx, f, d, assets, page, 'eAPM POR DEUS')
  const { x, w, bottom } = area
  let y = area.y
  const rows = e.godEapm ?? []
  if (!rows.length) return
  const s = f.id === 'square' ? 0.82 : 1
  const common = rows.filter((r) => r.both).length
  y += sectionTitle(
    ctx,
    'Ações efetivas por minuto com cada deus',
    x,
    y,
    28 * s,
    common ? `Entre parênteses, quantos replays. ${common} em comum, destacado${common === 1 ? '' : 's'}.` : 'Entre parênteses, quantos replays. Nenhum deus em comum.',
  )
  // Legenda: cor de cada conta.
  font(ctx, BODY, 24 * s, 700)
  ctx.textBaseline = 'middle'
  let lx = x
  for (const [name, color] of [
    [d.a, COLOR_A],
    [d.b, COLOR_B],
  ] as const) {
    roundRect(ctx, lx, y + 4 * s, 18 * s, 18 * s, 5 * s)
    ctx.fillStyle = color
    ctx.fill()
    ctx.fillStyle = TEXT
    const label = ellipsis(ctx, name, w / 2 - 40 * s)
    ctx.fillText(label, lx + 28 * s, y + 13 * s)
    lx += 28 * s + ctx.measureText(label).width + 40 * s
  }
  y += 44 * s
  const max = Math.max(1, ...rows.flatMap((r) => [r.a ?? 0, r.b ?? 0]))
  const gap = 12 * s
  const rowH = Math.min(f.id === 'stories' ? 120 : 92 * s, (bottom - y - gap * (rows.length - 1)) / rows.length)
  const labelW = Math.min(260 * s, w * 0.3)
  const valueW = 130 * s
  const barH = Math.max(8, Math.min(18 * s, rowH * 0.2))
  for (const r of rows) {
    if (r.both) glass(ctx, x - 14 * s, y - 4 * s, w + 28 * s, rowH + 8 * s, 14 * s)
    font(ctx, BODY, Math.min(28 * s, rowH * 0.34), 700)
    ctx.fillStyle = TEXT
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    const god = r.god.charAt(0).toUpperCase() + r.god.slice(1)
    ctx.fillText(ellipsis(ctx, god, labelW - 10 * s), x, y + rowH * (r.both ? 0.36 : 0.5))
    if (r.both) {
      font(ctx, BODY, Math.min(18 * s, rowH * 0.22), 700)
      ctx.fillStyle = GOLD
      ctx.fillText('os dois', x, y + rowH * 0.72)
    }
    const bx = x + labelW
    const bw = w - labelW - valueW
    const lines: [number | null, number, string][] = [
      [r.a, r.na, COLOR_A],
      [r.b, r.nb, COLOR_B],
    ]
    lines.forEach(([v, n, color], i) => {
      const cy = y + rowH * (i === 0 ? 0.32 : 0.68)
      bar(ctx, bx, cy - barH / 2, bw, barH, v == null ? null : v / max, color)
      font(ctx, BODY, Math.min(22 * s, rowH * 0.26), v == null ? 500 : 700)
      ctx.fillStyle = v == null ? MUTED : TEXT
      ctx.textAlign = 'right'
      ctx.fillText(v == null ? '—' : `${Math.round(v)} (${n})`, x + w, cy)
    })
    ctx.textAlign = 'left'
    y += rowH + gap
  }
  ctx.textBaseline = 'alphabetic'
}

/** Última página: todos os nomes que cada conta já usou. Os que não couberem são contados na última linha. */
export function drawSmurfNames(ctx: Ctx, f: Format, d: SmurfPairData, e: SmurfPairExtras, assets: Assets, page = '5/5') {
  const { x, y, w, bottom } = frame(ctx, f, d, assets, page, 'NOMES QUE CADA CONTA JÁ USOU')
  if (!e.names) return
  const lists = [
    { shown: d.a, names: e.names.a, color: COLOR_A },
    { shown: d.b, names: e.names.b, color: COLOR_B },
  ]
  const stacked = f.id === 'stories'
  const gap = 40
  const headH = 58
  const colW = stacked ? w : (w - gap) / 2
  // Empilhadas, as duas listas dividem a altura e usam a mesma linha; lado a lado, manda a mais comprida.
  const total = stacked ? lists[0]!.names.length + lists[1]!.names.length : Math.max(...lists.map((l) => l.names.length))
  const room = bottom - y - (stacked ? headH * 2 + gap : headH)
  const rowH = Math.max(26, Math.min(64, room / total))
  const fits = Math.floor(room / rowH)
  const half = Math.floor(fits / 2)
  let cy = y
  lists.forEach((l, i) => {
    const other = lists[1 - i]!.names.length
    const max = stacked ? Math.max(half, fits - other) : fits
    const cut = l.names.length > max
    const rows = cut ? l.names.slice(0, max - 1) : l.names
    const cx = stacked ? x : x + i * (colW + gap)
    let ry = stacked ? cy : y
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    font(ctx, BODY, 28, 700)
    ctx.fillStyle = l.color
    const count = `${l.names.length} ${l.names.length === 1 ? 'nome' : 'nomes'}`
    ctx.fillText(ellipsis(ctx, l.shown, colW - 160), cx, ry + headH / 2)
    font(ctx, BODY, 24, 500)
    ctx.fillStyle = MUTED
    ctx.textAlign = 'right'
    ctx.fillText(count, cx + colW, ry + headH / 2)
    ry += headH
    const size = Math.min(28, rowH * 0.58)
    for (const n of rows) {
      ctx.fillStyle = 'rgba(255,255,255,0.12)'
      ctx.fillRect(cx, ry, colW, 1.5)
      const mid = ry + rowH / 2
      font(ctx, BODY, size * 0.85, 500)
      ctx.textAlign = 'right'
      ctx.fillStyle = MUTED
      const use = n.current ? `atual · ${n.use}` : n.use
      ctx.fillText(use, cx + colW, mid)
      const useW = ctx.measureText(use).width
      font(ctx, BODY, size, n.name === l.shown ? 700 : 500)
      ctx.textAlign = 'left'
      ctx.fillStyle = n.name === l.shown ? l.color : TEXT
      ctx.fillText(ellipsis(ctx, n.name, colW - useW - 20), cx, mid)
      ry += rowH
    }
    if (cut) {
      font(ctx, BODY, size * 0.85, 700)
      ctx.fillStyle = MUTED
      ctx.textAlign = 'left'
      ctx.fillText(`e mais ${l.names.length - rows.length} nomes (lista completa no PDF)`, cx, ry + rowH / 2)
      ry += rowH
    }
    cy = ry + gap
  })
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
}
