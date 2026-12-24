/**
 * Leitura do resultado do Smurf Detector para leigos: veredito em frase, confiança, o que pesa a favor e contra,
 * quanto cada hábito somou na nota e os valores reais de cada hábito. Só interpreta números que o algoritmo já
 * calculou (compareProfiles e rankAgainst); não muda a nota.
 */
import { MISSING_GROUP_PRIOR, type Features, type GroupResult, type Level, type ProfileFingerprint, type ReplayFingerprint } from '@aom-parse/parser'

/**
 * Limiares, conferidos no banco inteiro em 22/12/2026 (docs/smurf-detector.md): com 70% ou mais, cerca de 9 em cada 10
 * pares são da mesma pessoa; entre 60% e 70%, quase todos ainda são de pessoas diferentes.
 */
export const STRONG = 0.7
export const MODERATE = 0.6
/** Abaixo disto a semelhança está na faixa comum entre pessoas diferentes. */
export const INCONCLUSIVE = 0.5
/**
 * Média dos 1,8 milhão de pares de contas diferentes do banco (22/12/2026): com a constância na nota (perfil Padrão) e
 * só com a soma dos hábitos (os outros perfis).
 */
export const UNRELATED_MEAN = 0.3
export const UNRELATED_MEAN_BASE = 0.37
/** Partidas mais curtas que isto (em minutos) ficam de fora quando a conta tem partidas mais longas. */
export const MIN_MINUTES = 3
/** Replays por conta para a nota ficar estável. */
export const GOOD_REPLAYS = 5
/**
 * Partidas mínimas em cada conta para "indícios fortes". Na auditoria de 20/12/2026, com 1 partida a própria conta
 * ficou em 1º em só 56% dos sorteios (92% com 3), e 12 dos 16 pares mútuos de pessoas diferentes tinham uma conta com
 * 1 replay.
 */
export const STRONG_MIN_REPLAYS = 3

export const pct = (x: number | null | undefined) => (x == null ? '—' : `${Math.round(x * 100)}%`)

/** "1 replay", "2 replays"; o plural padrão acrescenta "s". */
export function plural(n: number, one: string, many = `${one}s`) {
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`
}

/** Pares de partidas sorteados para medir a constância de uma conta: com 300 partidas, todos seriam 45 mil. */
export const SELF_PAIRS = 2000

/** Nome de deus com a primeira letra maiúscula ("gaia" → "Gaia"). */
export function godLabel(name: string) {
  return name.replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase())
}

/** Selo de cada nível de medida, em linguagem comum. */
export const LEVEL_PLAIN: Record<Level, { label: string; help: string }> = {
  direto: { label: 'lido do replay', help: 'O jogo grava isso no replay; é medido exatamente.' },
  inferido: { label: 'estimado', help: 'Deduzido de um padrão nos comandos; pode errar.' },
  cabeçalho: { label: 'dado da partida', help: 'Vem do cabeçalho do replay: deus, mapa, servidor.' },
}

/** Rótulo curto de cada hábito, para imagens e telas estreitas. */
export const SHORT_LABEL: Record<string, string> = {
  grupos: 'Grupos',
  'uso-grupos': 'Uso dos grupos',
  mix: 'Comandos',
  ritmo: 'Ritmo',
  filas: 'Shift e filas',
  micro: 'Cliques',
  selecao: 'Seleção',
  abertura: 'Abertura',
  deuses: 'Deuses',
}

export type Strength = 'strong' | 'moderate' | 'weak'
export const scoreClass = (s: number): Strength => (s >= STRONG ? 'strong' : s >= MODERATE ? 'moderate' : 'weak')

// ---------------------------------------------------------------------------------------------------------------
// Partidas usadas
// ---------------------------------------------------------------------------------------------------------------

export type IgnoreReason = 'repetida' | 'curta'

/**
 * Tira o mesmo replay contado duas vezes (o mesmo arquivo enviado de novo, ou baixado de duas fontes) e as partidas
 * curtas demais (menos de 3 minutos) de contas que têm partidas mais longas: um jogo abandonado no primeiro minuto
 * puxa a média de ritmo e de abertura para baixo.
 */
export function cleanEntries<T extends ReplayFingerprint & { source: string }>(entries: T[]) {
  const key = (e: T) => (e.profileId != null ? String(e.profileId) : `nome:${e.name}`)
  const seen = new Set<string>()
  const unique: T[] = []
  const ignored: { entry: T; reason: IgnoreReason }[] = []
  for (const e of entries) {
    const k = `${e.source}|${key(e)}`
    if (seen.has(k)) ignored.push({ entry: e, reason: 'repetida' })
    else {
      seen.add(k)
      unique.push(e)
    }
  }
  const hasLong = new Set(unique.filter((e) => e.minutes >= MIN_MINUTES).map(key))
  const used: T[] = []
  for (const e of unique) {
    if (e.minutes < MIN_MINUTES && hasLong.has(key(e))) ignored.push({ entry: e, reason: 'curta' })
    else used.push(e)
  }
  return { used, ignored }
}

// ---------------------------------------------------------------------------------------------------------------
// Veredito
// ---------------------------------------------------------------------------------------------------------------

export interface VerdictInput {
  score: number
  nameA: string
  nameB: string
  /** b é o mais parecido com a (e vice-versa). */
  topA: boolean
  topB: boolean
  /** Média de quanto os replays de cada conta se parecem entre si, ou null. */
  selfRef: number | null
  /** Quantos jogadores estavam carregados para comparar. */
  base: number
  /** Só as duas contas na tela: "o mais parecido" não diz nada. */
  behaviorOnly?: boolean
  /** Partidas válidas de cada conta (abaixo de STRONG_MIN_REPLAYS em alguma, não passa de "indícios moderados"). */
  replaysA?: number
  replaysB?: number
  /**
   * Folga (0..1) entre este par e o 2º mais parecido, do lado em que ela é menor; null quando o par não é o mais
   * parecido de nenhum dos dois. Pares reais tiveram folga de 8 a 13 pontos; os falsos, quase sempre menos de 4.
   */
  gap?: number | null
  /** Média da nota entre pessoas diferentes no perfil em uso (padrão: UNRELATED_MEAN). */
  unrelated?: number
}

export interface Verdict {
  level: 'strong' | 'moderate' | 'inconclusive' | 'none'
  cls: Strength
  title: string
  /** Versão curta, para imagens e listas. */
  short: string
  reason: string
}

export function verdictFor(v: VerdictInput): Verdict {
  const top = v.topA || v.topB
  const fewReplays = Math.min(v.replaysA ?? Infinity, v.replaysB ?? Infinity) < STRONG_MIN_REPLAYS
  let level: Verdict['level']
  if (v.score >= STRONG && (top || v.behaviorOnly) && !fewReplays) level = 'strong'
  else if (v.score >= MODERATE) level = 'moderate'
  else if (v.score >= INCONCLUSIVE) level = 'inconclusive'
  else level = 'none'
  const titles: Record<Verdict['level'], [string, string]> = {
    strong: ['Indícios fortes de que é a mesma pessoa', 'Indícios fortes'],
    moderate: ['Indícios moderados de que é a mesma pessoa', 'Indícios moderados'],
    inconclusive: ['Inconclusivo: hábitos parecidos só em parte', 'Inconclusivo'],
    none: ['Sem indícios de que é a mesma pessoa', 'Sem indícios'],
  }
  const parts: string[] = []
  if (v.selfRef !== null)
    parts.push(
      v.score >= v.selfRef
        ? `Os hábitos batem mais do que os replays da própria conta batem entre si (${pct(v.selfRef)})`
        : `Os hábitos batem menos do que os replays da própria conta batem entre si (${pct(v.selfRef)})`,
    )
  if (!v.behaviorOnly) {
    if (v.topA && v.topB) parts.push(`cada um é o jogador mais parecido do outro entre ${v.base}`)
    else if (v.topA) parts.push(`${v.nameB} é o mais parecido com ${v.nameA} entre ${v.base}`)
    else if (v.topB) parts.push(`${v.nameA} é o mais parecido com ${v.nameB} entre ${v.base}`)
    else if (v.score >= MODERATE) parts.push(`mas outros jogadores carregados se parecem ainda mais com eles`)
    if (top && v.gap != null && v.score >= MODERATE)
      parts.push(`a folga para o 2º mais parecido é de ${Math.round(v.gap * 100)} ponto${Math.round(v.gap * 100) === 1 ? '' : 's'}${v.gap < 0.04 ? ' (pequena: outro jogador está quase empatado)' : ''}`)
  }
  if (v.score >= STRONG && fewReplays && (top || v.behaviorOnly))
    parts.push(`fica em "moderados" porque uma das contas tem menos de ${STRONG_MIN_REPLAYS} partidas válidas, e com tão pouco a nota oscila demais`)
  if (level === 'none') parts.push(`a nota fica na faixa comum entre pessoas diferentes (média de ${pct(v.unrelated ?? UNRELATED_MEAN)})`)
  let reason = parts.join(', e ').replace(', e mas', ', mas')
  reason = reason ? reason.charAt(0).toUpperCase() + reason.slice(1) + '.' : ''
  return { level, cls: level === 'strong' ? 'strong' : level === 'moderate' ? 'moderate' : 'weak', title: titles[level][0], short: titles[level][1], reason }
}

// ---------------------------------------------------------------------------------------------------------------
// Confiança
// ---------------------------------------------------------------------------------------------------------------

export interface Check {
  ok: boolean
  text: string
  detail?: string
  /** Quanto a falta pesa (2 derruba para confiança baixa, 1 para média). */
  severity?: number
}

export interface Confidence {
  level: 'baixa' | 'média' | 'alta'
  checks: Check[]
  tip: string | null
}

export interface ConfidenceInput {
  a: { name: string; replays: number; ignored: number; gods: string[] }
  b: { name: string; replays: number; ignored: number; gods: string[] }
  base: number
  /** A seleção entrou na nota (as duas contas gravaram replays). */
  selectionCompared: boolean
  behaviorOnly?: boolean
}

/** A falta que mais pesa na confiança, para resumir numa linha. */
export const mainGap = (c: Confidence) => [...c.checks].filter((x) => !x.ok).sort((x, y) => (y.severity ?? 0) - (x.severity ?? 0))[0] ?? null

export function confidenceFor(c: ConfidenceInput): Confidence {
  const checks: Check[] = []
  let rank = 2
  const cap = (r: number) => (rank = Math.min(rank, r))
  for (const p of [c.a, c.b]) {
    const sent = p.replays + p.ignored
    const detail = p.ignored ? `${plural(sent, 'enviada')}, ${p.ignored} ignorada${p.ignored === 1 ? '' : 's'} (repetida ou curta demais)` : undefined
    if (p.replays < 3) {
      cap(0)
      checks.push({ ok: false, severity: 2, text: `${p.name} tem só ${plural(p.replays, 'partida válida', 'partidas válidas')}`, detail: [detail, `o ideal é ${GOOD_REPLAYS} ou mais`].filter(Boolean).join('; ') })
    } else if (p.replays < GOOD_REPLAYS) {
      cap(1)
      checks.push({ ok: false, severity: 1, text: `${p.name} tem ${plural(p.replays, 'partida válida', 'partidas válidas')}`, detail: [detail, `o ideal é ${GOOD_REPLAYS} ou mais`].filter(Boolean).join('; ') })
    } else checks.push({ ok: true, text: `${p.name} tem ${plural(p.replays, 'partida válida', 'partidas válidas')}`, detail })
  }
  if (!c.behaviorOnly) {
    if (c.base < 6) {
      cap(1)
      checks.push({ ok: false, severity: 1, text: `Só ${c.base} jogadores na base de comparação`, detail: 'com mais contas carregadas, a referência fica melhor' })
    } else checks.push({ ok: true, text: `Base de comparação com ${c.base} jogadores` })
  }
  const common = c.a.gods.filter((g) => c.b.gods.includes(g))
  if (!common.length) {
    cap(1)
    checks.push({ ok: false, severity: 1, text: 'Nenhum deus em comum', detail: `${c.a.gods.join(', ') || '—'} × ${c.b.gods.join(', ') || '—'}: parte dos hábitos muda com o deus` })
  } else checks.push({ ok: true, text: `${plural(common.length, 'deus', 'deuses')} em comum`, detail: common.join(', ') })
  checks.push(
    c.selectionCompared
      ? { ok: true, text: 'As duas contas gravaram replays', detail: 'dá para comparar a seleção' }
      : { ok: false, text: 'A seleção não foi comparada', detail: 'só aparece em replays gravados pelas duas contas' },
  )
  const weakest = c.a.replays <= c.b.replays ? c.a : c.b
  const other = weakest === c.a ? c.b : c.a
  let tip: string | null = null
  if (weakest.replays < GOOD_REPLAYS) {
    const n = GOOD_REPLAYS - weakest.replays
    tip = `Envie mais ${plural(n, 'replay')} de ${weakest.name}${!common.length && other.gods.length ? `, de preferência com ${other.gods.slice(0, 2).join(' ou ')}` : ''}.`
  } else if (!common.length && other.gods.length) tip = `Um replay de ${weakest.name} com ${other.gods[0]} deixa a comparação mais justa.`
  return { level: (['baixa', 'média', 'alta'] as const)[rank]!, checks, tip }
}

// ---------------------------------------------------------------------------------------------------------------
// Quanto cada hábito somou
// ---------------------------------------------------------------------------------------------------------------

export interface Contribution {
  id: string
  label: string
  weight: number
  similarity: number | null
  /** Pontos que o hábito somou na nota (0 a 100; a soma é a nota). */
  points: number
  /** Como entrou: com a semelhança medida, com a média de pessoas diferentes (sem dado), ou de fora. */
  mode: 'medido' | 'sem dado' | 'de fora'
}

/** Mesma conta de weightedScore no parser: semelhança × peso / soma dos pesos. */
export function contributions(groups: GroupResult[]): Contribution[] {
  const rows = groups.map((g) => {
    const sim = g.similarity ?? (g.id === 'selecao' ? null : MISSING_GROUP_PRIOR)
    return { g, sim }
  })
  const wsum = rows.reduce((s, r) => s + (r.sim === null ? 0 : r.g.weight), 0) || 1
  return rows.map(({ g, sim }) => ({
    id: g.id,
    label: g.label,
    weight: g.weight,
    similarity: g.similarity,
    points: sim === null ? 0 : (100 * g.weight * sim) / wsum,
    mode: g.similarity !== null ? 'medido' : sim === null ? 'de fora' : 'sem dado',
  }))
}

// ---------------------------------------------------------------------------------------------------------------
// Hábitos lado a lado
// ---------------------------------------------------------------------------------------------------------------

export interface HabitRow {
  label: string
  help: string
  a: number | null
  b: number | null
  /** Valor máximo do eixo (o maior entre os jogadores carregados, com folga). */
  max: number
  unit: '%' | ''
  /** Posição de cada conta entre os jogadores carregados (0 a 100), ou null. */
  rankA: number | null
  rankB: number | null
  /** Diferença grande em relação ao espalhamento entre os jogadores. */
  far: boolean
  /** Mediana entre os jogadores carregados (na mesma escala de a e b), e quantos têm o valor. */
  median: number | null
  base: number
}

const HABITS: { label: string; help: string; get: (f: Features) => number | null; unit: '%' | '' }[] = [
  { label: 'Ações por minuto', help: 'Ações efetivas por minuto (eAPM), sem contar eventos automáticos.', get: (f) => f.eapm, unit: '' },
  { label: 'Ordens com Shift', help: 'Parte das ordens enfileiradas com Shift.', get: (f) => f.shiftTask, unit: '%' },
  { label: 'Ordens pelos grupos', help: 'Parte das ordens dadas às unidades de um grupo salvo (Ctrl+número).', get: (f) => f.cgCommandFrac, unit: '%' },
  { label: 'Clique no chão', help: 'Parte das ordens dadas clicando no chão, e não num alvo.', get: (f) => f.groundFrac, unit: '%' },
  { label: 'Comanda 1 unidade', help: 'Parte das ordens dadas a uma unidade só.', get: (f) => f.singleUnitFrac, unit: '%' },
  { label: 'Cliques repetidos', help: 'Ordens repetidas para as mesmas unidades em seguida ("spam de clique").', get: (f) => f.repeatFrac, unit: '%' },
  { label: 'Treina em rajada', help: 'Parte dos treinos feitos várias unidades de uma vez.', get: (f) => f.trainBurst, unit: '%' },
]

export function habitRows(a: ProfileFingerprint, b: ProfileFingerprint, profiles: ProfileFingerprint[]): HabitRow[] {
  const all = [...new Map([...profiles, a, b].map((p) => [p.key, p])).values()]
  return HABITS.map((h) => {
    const values = all.map((p) => h.get(p.features)).filter((x): x is number => x != null)
    const va = h.get(a.features)
    const vb = h.get(b.features)
    const scale = h.unit === '%' ? 100 : 1
    const rank = (v: number | null) => (v == null || values.length < 3 ? null : Math.round((100 * values.filter((x) => x < v).length) / Math.max(1, values.length - 1)))
    const sorted = [...values].sort((x, y) => x - y)
    const spread = sorted.length >= 4 ? sorted[Math.floor(sorted.length * 0.75)]! - sorted[Math.floor(sorted.length * 0.25)]! : (sorted.at(-1) ?? 1) - (sorted[0] ?? 0)
    return {
      label: h.label,
      help: h.help,
      a: va == null ? null : va * scale,
      b: vb == null ? null : vb * scale,
      max: Math.max(1e-9, ...values) * scale * 1.05,
      unit: h.unit,
      rankA: rank(va),
      rankB: rank(vb),
      far: va != null && vb != null && spread > 0 && Math.abs(va - vb) > spread * 0.75,
      median: sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2) * scale : null,
      base: sorted.length,
    }
  })
}

export const fmtHabit = (v: number | null, unit: '%' | '') =>
  v == null ? '—' : unit === '%' ? `${v.toLocaleString('pt-BR', { maximumFractionDigits: v < 10 ? 1 : 0 })}%` : Math.round(v).toLocaleString('pt-BR')

// ---------------------------------------------------------------------------------------------------------------
// A favor, contra e o que não deu para medir
// ---------------------------------------------------------------------------------------------------------------

export interface SetupRow {
  label: string
  a: string
  b: string
  match: boolean | null
}

export interface EvidenceInput {
  nameA: string
  nameB: string
  a: Features
  b: Features
  groups: GroupResult[]
  topA: boolean
  topB: boolean
  base: number
  behaviorOnly?: boolean
  setup: SetupRow[]
  gods: { a: string[]; b: string[] }
  /** Histórico do aomstats, se as duas contas foram buscadas pelo link. */
  history: { overlapping: number; together: number; hourSimilarity: number | null } | null
}

export interface Evidence {
  pro: string[]
  con: string[]
  /** Contradições fortes (vão em vermelho). */
  conStrong: string[]
  unknown: string[]
}

const mainKey = (keys: number[] | null) => {
  if (!keys) return null
  let best = 0
  keys.forEach((v, i) => {
    if (v > keys[best]!) best = i
  })
  return { key: (best + 1) % 10, share: keys[best]! }
}

export function evidenceFor(e: EvidenceInput): Evidence {
  const pro: string[] = []
  const con: string[] = []
  const conStrong: string[] = []
  const unknown: string[] = []
  const g = new Map(e.groups.map((x) => [x.id, x]))
  const sim = (id: string) => g.get(id)?.similarity ?? null
  const eapmA = Math.round(e.a.eapm)
  const eapmB = Math.round(e.b.eapm)

  // Grupos de controle: a tecla principal diz muito.
  const ka = mainKey(e.a.cgAssignKeys)
  const kb = mainKey(e.b.cgAssignKeys)
  const sg = sim('grupos')
  if (ka && kb && sg !== null) {
    if (ka.key === kb.key && sg >= 0.7) pro.push(`Mesmo uso dos grupos de controle: tecla ${ka.key} como principal (${pct(ka.share)} e ${pct(kb.share)})`)
    else if (sg >= 0.8) pro.push(`Grupos de controle muito parecidos (${pct(sg)})`)
    else if (sg < 0.55) con.push(`Grupos de controle diferentes (${pct(sg)})${ka.key !== kb.key ? `: tecla principal ${ka.key} × ${kb.key}` : ''}`)
  } else if (!e.a.cgAssignKeys && !e.b.cgAssignKeys) unknown.push('Grupos de controle: nenhum dos dois usa')
  else if (!e.a.cgAssignKeys || !e.b.cgAssignKeys) con.push(`Só ${e.a.cgAssignKeys ? e.nameA : e.nameB} usa grupos de controle`)

  const sr = sim('ritmo')
  if (sr !== null) {
    if (sr >= 0.8) pro.push(`Ritmo parecido: ${eapmA} e ${eapmB} ações por minuto`)
    else if (sr < 0.55) con.push(`Ritmo diferente: ${eapmA} e ${eapmB} ações por minuto`)
  }
  const phrases: Record<string, [string, string]> = {
    'uso-grupos': ['Dão ordens pelos grupos salvos do mesmo jeito', 'Uso dos grupos salvos diferente'],
    mix: ['Mesmo tipo de comando no dia a dia (mix parecido)', 'Mix de comandos diferente'],
    filas: ['Uso parecido de Shift e filas', 'Uso de Shift e filas diferente'],
    micro: ['Mesmo jeito de clicar e comandar unidades', 'Jeito de clicar diferente'],
    selecao: ['Seleção de unidades parecida', 'Seleção de unidades diferente'],
    abertura: ['Abertura parecida', 'Abertura diferente'],
  }
  for (const [id, [p, c]] of Object.entries(phrases)) {
    const s = sim(id)
    if (s === null) continue
    if (s >= 0.85) pro.push(`${p} (${pct(s)})`)
    else if (s < 0.55) con.push(`${c} (${pct(s)})`)
  }
  if (!e.behaviorOnly) {
    if (e.topA && e.topB) pro.push(`Cada um é o mais parecido do outro entre ${e.base} jogadores`)
    else if (!e.topA && !e.topB && e.base > 2) con.push('Há outros jogadores carregados ainda mais parecidos com eles')
  }
  // Treino em rajada e clique no chão ajudam a explicar o radar antigo.
  if (e.a.trainBurst != null && e.b.trainBurst != null) {
    const [hi, lo, nh] = e.a.trainBurst >= e.b.trainBurst ? [e.a.trainBurst, e.b.trainBurst, e.nameA] : [e.b.trainBurst, e.a.trainBurst, e.nameB]
    if (hi >= 0.04 && hi >= lo * 3) con.push(`${nh} treina unidades em rajada ${lo > 0 ? `${Math.round(hi / lo)}× mais` : 'e o outro não'}`)
  }

  for (const r of e.setup) {
    if (r.match === null) continue
    const label = r.label.replace(/\s*\(.*\)$/, '')
    if (/idioma|país/i.test(label) && r.match) pro.push(`${label}: ${r.a} nas duas`)
    else if (/servidor|região/i.test(label) && !r.match) con.push(`${label} diferente (pesa pouco: o servidor é escolhido para a partida)`)
    else if (/idioma|país/i.test(label) && !r.match) con.push(`${label} diferente: ${r.a} × ${r.b}`)
  }

  if (!e.behaviorOnly) {
    const common = e.gods.a.filter((x) => e.gods.b.includes(x))
    if (!common.length) unknown.push(`Deuses: nenhum em comum (${e.gods.a.slice(0, 2).join(', ')} × ${e.gods.b.slice(0, 2).join(', ')})`)
    if (sim('selecao') === null) unknown.push('Seleção: uma das contas não gravou replay')
    if (e.history) {
      if (e.history.overlapping > 0) conStrong.push(`${plural(e.history.overlapping, 'partida jogada', 'partidas jogadas')} ao mesmo tempo pelas duas contas`)
      if (e.history.together > 0) pro.push(`Estiveram na mesma partida ${plural(e.history.together, 'vez', 'vezes')} (pode ser manipulação de rating ou acaso)`)
      if (e.history.hourSimilarity !== null) {
        if (e.history.hourSimilarity >= 0.75) pro.push(`Jogam nos mesmos horários (${pct(e.history.hourSimilarity)})`)
        else if (e.history.hourSimilarity < 0.4) con.push(`Jogam em horários diferentes (${pct(e.history.hourSimilarity)})`)
      } else unknown.push('Horário em que jogam: poucas partidas no histórico')
    } else unknown.push('Partidas ao mesmo tempo e horários: falta o histórico das contas')
  }
  return { pro: pro.slice(0, 5), con: con.slice(0, 5), conStrong, unknown }
}

// ---------------------------------------------------------------------------------------------------------------
// Resumo em texto
// ---------------------------------------------------------------------------------------------------------------

export function summaryText(d: {
  a: string
  b: string
  score: number
  verdict: Verdict
  confidence: Confidence
  evidence: Evidence
  link: string | null
  date: string
}) {
  const lines = [
    `Smurf Detector (AOM Parse) · ${d.a} × ${d.b} · ${d.date}`,
    `${pct(d.score)} de semelhança: ${d.verdict.title}.`,
    `Confiança ${d.confidence.level}.`,
  ]
  if (d.verdict.reason) lines.push(d.verdict.reason)
  if (d.evidence.pro.length) lines.push('', 'A favor:', ...d.evidence.pro.map((x) => `- ${x}`))
  if (d.evidence.conStrong.length || d.evidence.con.length) lines.push('', 'Contra:', ...[...d.evidence.conStrong, ...d.evidence.con].map((x) => `- ${x}`))
  if (d.evidence.unknown.length) lines.push('', 'Não deu para medir:', ...d.evidence.unknown.map((x) => `- ${x}`))
  lines.push('', 'Semelhança de hábitos é um indício, não uma prova.')
  if (d.link) lines.push(`Relatório completo: ${d.link}`)
  return lines.join('\n')
}
