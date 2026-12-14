import { useEffect, useRef, useState, type RefObject } from 'react'

/** Largura real de um elemento, para desenhar SVG no tamanho em que aparece. */
function useWidth<T extends Element>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(600)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width]
}

export const SERIES_COLORS = ['#e0b04a', '#2a9aa5', '#ff7b72', '#a371f7', '#56d364', '#58a6ff', '#f0883e', '#d98bd9']

export interface Series {
  label: string
  color: string
  values: number[]
}

/** Uma faixa de eras por jogador, desenhada acima do gráfico (em minutos). */
export interface EraRow {
  color: string
  label: string
  segments: { from: number; to: number; name: string }[]
}

export const ERA_COLORS: Record<string, string> = {
  Arcaica: '#3a404c',
  Clássica: '#1d6d75',
  Heroica: '#7a5b1c',
  Mítica: '#7a2e2a',
}

/** Curva de APM minuto a minuto (sugestão 12). */
export function LineChart({ series, eras = [], unit = 'APM' }: { series: Series[]; eras?: EraRow[]; unit?: string }) {
  const [ref, W] = useWidth<SVGSVGElement>()
  const ROW = 18
  const T = 14 + eras.length * (ROW + 4)
  const H = 220 + T
  const L = 38
  const R = 12
  const B = 26
  const n = Math.max(2, ...series.map((s) => s.values.length))
  const max = Math.max(10, ...series.flatMap((s) => s.values))
  const top = Math.ceil(max / 50) * 50
  const x = (i: number) => L + ((W - L - R) * i) / (n - 1)
  const y = (v: number) => T + (H - T - B) * (1 - v / top)
  const yTicks = [0, top / 2, top]
  const step = n > 30 ? 10 : 5
  const xTicks = Array.from({ length: Math.floor((n - 1) / step) + 1 }, (_, i) => i * step)

  const xm = (m: number) => L + ((W - L - R) * Math.min(m, n - 1)) / (n - 1)

  return (
    <svg ref={ref} className="viz" viewBox={`0 0 ${W} ${H}`} height={H} role="img" aria-label={`${unit} por minuto`}>
      {eras.map((row, k) => (
        <g key={row.label}>
          <circle cx={L - 14} cy={4 + k * (ROW + 4) + ROW / 2} r={5} fill={row.color}>
            <title>{row.label}</title>
          </circle>
          {row.segments.map((seg) => {
            const x0 = xm(seg.from)
            const w = Math.max(0, xm(seg.to) - x0 - 2)
            return (
              <g key={seg.name}>
                <rect x={x0} y={4 + k * (ROW + 4)} width={w} height={ROW} rx={4} fill={ERA_COLORS[seg.name] ?? '#3a404c'}>
                  <title>{`${row.label}: era ${seg.name} a partir de ${Math.floor(seg.from)}:${String(Math.round((seg.from % 1) * 60)).padStart(2, '0')}`}</title>
                </rect>
                {w > 58 && (
                  <text x={x0 + 6} y={4 + k * (ROW + 4) + 13} fill="#ece8df" fontSize={11} fontWeight={600}>
                    {seg.name}
                  </text>
                )}
              </g>
            )
          })}
        </g>
      ))}
      {eras.flatMap((row) =>
        row.segments.slice(1).map((seg) => (
          <line key={`${row.label}-${seg.name}`} x1={xm(seg.from)} x2={xm(seg.from)} y1={T - 4} y2={H - B} stroke={row.color} strokeDasharray="3 4" opacity={0.6} />
        )),
      )}
      {yTicks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#ffffff" opacity={0.07} />
          <text x={L - 8} y={y(v) + 4} fill="#9aa3b2" fontSize={11} textAnchor="end">
            {Math.round(v)}
          </text>
        </g>
      ))}
      {xTicks.map((m) => (
        <text key={m} x={x(m)} y={H - 6} fill="#9aa3b2" fontSize={11} textAnchor={m === 0 ? 'start' : 'middle'}>
          {m} min
        </text>
      ))}
      {series.map((s) => (
        <polyline
          key={s.label}
          points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
          fill="none"
          stroke={s.color}
          strokeWidth={2.5}
          strokeLinejoin="round"
        />
      ))}
      {series.map((s) => {
        if (!s.values.length) return null
        const peak = s.values.indexOf(Math.max(...s.values))
        return <circle key={s.label} cx={x(peak)} cy={y(s.values[peak]!)} r={4.5} fill={s.color} stroke="#121419" strokeWidth={2}>
          <title>{`${s.label}: pico de ${s.values[peak]} ${unit} no minuto ${peak + 1}`}</title>
        </circle>
      })}
    </svg>
  )
}

/** Cor de uma tecla no mapa de calor (0..1). */
export function heat(t: number): [string, string] {
  if (t < 0.02) return ['#20252f', '#6b7280']
  const a =
    t < 0.5
      ? [32 + (90 - 32) * t * 2, 37 + (74 - 37) * t * 2, 47 + (34 - 47) * t * 2]
      : [90 + (255 - 90) * (t - 0.5) * 2, 74 + (226 - 74) * (t - 0.5) * 2, 34 + (154 - 34) * (t - 0.5) * 2]
  return [`rgb(${a.map(Math.round).join(',')})`, t > 0.55 ? '#1a1405' : '#ece8df']
}

/** Teclas 1..0 com a cor pelo uso (sugestão 13). `values` pode ser contagem ou fração; `format` diz como mostrar. */
export function KeyHeat({ values, max, format }: { values: number[]; max: number; format: (v: number) => string }) {
  return (
    <div className="keys">
      {values.map((v, i) => {
        const [bg, fg] = heat(max > 0 ? v / max : 0)
        const key = (i + 1) % 10
        return (
          <div key={i} className="key" style={{ background: bg, color: fg }} title={`Tecla ${key}: ${format(v)}`}>
            {key}
            <small>{format(v)}</small>
          </div>
        )
      })}
    </div>
  )
}

/** Medidor semicircular de 0 a 100% com faixas (sugestão 14). */
export function Gauge({ value, moderate, strong }: { value: number; moderate: number; strong: number }) {
  const cx = 110
  const cy = 118
  const r = 86
  const pt = (a: number) => [cx + r * Math.cos(Math.PI * (1 - a)), cy - r * Math.sin(Math.PI * (1 - a))] as const
  const arc = (a0: number, a1: number) => {
    const [x0, y0] = pt(a0)
    const [x1, y1] = pt(a1)
    return `M${x0} ${y0}A${r} ${r} 0 0 1 ${x1} ${y1}`
  }
  const v = Math.max(0, Math.min(1, value))
  const [nx, ny] = pt(v)
  const color = v >= strong ? '#ff7b72' : v >= moderate ? '#e3b341' : '#8b949e'
  return (
    <svg viewBox="0 0 220 150" width="220" role="img" aria-label={`Semelhança de ${Math.round(v * 100)}%`}>
      <path d={arc(0, moderate - 0.005)} stroke="#3d4452" strokeWidth={15} fill="none" />
      <path d={arc(moderate + 0.005, strong - 0.005)} stroke="#5a4a22" strokeWidth={15} fill="none" />
      <path d={arc(strong + 0.005, 1)} stroke="#5c2a2a" strokeWidth={15} fill="none" />
      {v > 0.005 && <path d={arc(0, v)} stroke={color} strokeWidth={15} fill="none" />}
      <circle cx={nx} cy={ny} r={8} fill="#ece8df" stroke="#121419" strokeWidth={3} />
      <text x={cx} y={cy - 12} textAnchor="middle" fill="#ece8df" fontSize={42} fontWeight={700} fontFamily="Cinzel, Georgia, serif">
        {Math.round(v * 100)}%
      </text>
      <text x={cx} y={cy + 12} textAnchor="middle" fill="#9aa3b2" fontSize={12}>
        semelhança
      </text>
      <text x={18} y={cy + 18} fill="#9aa3b2" fontSize={10}>
        0
      </text>
      <text x={194} y={cy + 18} fill="#9aa3b2" fontSize={10}>
        100
      </text>
    </svg>
  )
}

/** Radar com dois perfis sobrepostos (sugestão 15). Valores de 0 a 1. */
export function Radar({ axes, series }: { axes: string[]; series: Series[] }) {
  const cx = 280
  const cy = 175
  const r = 120
  const n = axes.length
  const p = (i: number, v: number) => [cx + r * v * Math.sin((2 * Math.PI * i) / n), cy - r * v * Math.cos((2 * Math.PI * i) / n)] as const
  return (
    <svg className="viz" viewBox="0 0 560 350" style={{ maxWidth: 560 }} role="img" aria-label="Radar dos hábitos">
      {[0.25, 0.5, 0.75, 1].map((v) => (
        <polygon key={v} points={axes.map((_, i) => p(i, v).join(',')).join(' ')} fill="none" stroke="#ffffff" opacity={0.09} />
      ))}
      {axes.map((a, i) => {
        const [x, y] = p(i, 1)
        const [lx, ly] = p(i, 1.14)
        const anchor = Math.abs(lx - cx) < 10 ? 'middle' : lx > cx ? 'start' : 'end'
        return (
          <g key={a}>
            <line x1={cx} y1={cy} x2={x} y2={y} stroke="#ffffff" opacity={0.09} />
            <text x={lx} y={ly + 4} fill="#c9c3b6" fontSize={12.5} textAnchor={anchor}>
              {a}
            </text>
          </g>
        )
      })}
      {series.map((s) => (
        <g key={s.label}>
          <polygon
            points={s.values.map((v, i) => p(i, Math.max(0, Math.min(1, v))).join(',')).join(' ')}
            fill={s.color}
            fillOpacity={0.2}
            stroke={s.color}
            strokeWidth={2.5}
            strokeLinejoin="round"
          />
          {s.values.map((v, i) => {
            const [x, y] = p(i, Math.max(0, Math.min(1, v)))
            return <circle key={i} cx={x} cy={y} r={3.5} fill={s.color} />
          })}
        </g>
      ))}
    </svg>
  )
}
