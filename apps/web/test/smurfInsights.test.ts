import { describe, expect, it } from 'vitest'
import { MISSING_GROUP_PRIOR, type Features, type GroupResult, type ReplayFingerprint } from '@aom-parse/parser'
import { SHORT_LABEL, cleanEntries, confidenceFor, contributions, evidenceFor, godLabel, plural, verdictFor } from '../src/smurfInsights'

const entry = (profileId: number, source: string, minutes: number) => ({ profileId, name: `p${profileId}`, civId: 1, map: 'm', minutes, commandCount: 1, features: {} as Features, source }) as ReplayFingerprint & { source: string }

const group = (id: string, weight: number, similarity: number | null): GroupResult => ({ id, label: id, level: 'direto', weight, description: '', similarity, components: [] })

describe('cleanEntries', () => {
  it('tira o replay repetido e a partida curta de quem tem partidas longas', () => {
    const { used, ignored } = cleanEntries([entry(1, 'a', 20), entry(1, 'a', 20), entry(1, 'b', 1), entry(2, 'c', 1)])
    expect(used.map((e) => e.source)).toEqual(['a', 'c'])
    expect(ignored.map((x) => x.reason)).toEqual(['repetida', 'curta'])
  })
})

describe('verdictFor', () => {
  const base = { nameA: 'A', nameB: 'B', selfRef: 0.62, base: 20 }
  it('só diz "indícios fortes" com 70% e o par entre os mais parecidos', () => {
    expect(verdictFor({ ...base, score: 0.76, topA: true, topB: true }).level).toBe('strong')
    expect(verdictFor({ ...base, score: 0.76, topA: false, topB: false }).level).toBe('moderate')
    expect(verdictFor({ ...base, score: 0.55, topA: false, topB: false }).level).toBe('inconclusive')
    expect(verdictFor({ ...base, score: 0.4, topA: false, topB: false }).level).toBe('none')
  })
  it('explica em uma frase, com a referência da própria conta', () => {
    const v = verdictFor({ ...base, score: 0.76, topA: true, topB: true })
    expect(v.reason).toBe('Os hábitos batem mais do que os replays da própria conta batem entre si (62%), e cada um é o jogador mais parecido do outro entre 20.')
  })
  it('"indícios fortes" exige 3 partidas em cada conta e mostra a folga para o 2º', () => {
    const v = verdictFor({ ...base, score: 0.76, topA: true, topB: true, replaysA: 2, replaysB: 8, gap: 0.12 })
    expect(v.level).toBe('moderate')
    expect(v.reason).toContain('menos de 3 partidas')
    const ok = verdictFor({ ...base, score: 0.76, topA: true, topB: true, replaysA: 3, replaysB: 8, gap: 0.02 })
    expect(ok.level).toBe('strong')
    expect(ok.reason).toContain('folga para o 2º mais parecido é de 2 pontos')
    expect(ok.reason).toContain('quase empatado')
  })
})

describe('confidenceFor', () => {
  const p = (name: string, replays: number, gods: string[]) => ({ name, replays, ignored: 0, gods })
  it('fica baixa com menos de 3 partidas e diz como melhorar', () => {
    const c = confidenceFor({ a: p('A', 4, ['Thor']), b: p('B', 2, ['Zeus']), base: 20, selectionCompared: true })
    expect(c.level).toBe('baixa')
    expect(c.tip).toBe('Envie mais 3 replays de B, de preferência com Thor.')
  })
  it('fica alta com dados suficientes', () => {
    expect(confidenceFor({ a: p('A', 6, ['Thor']), b: p('B', 8, ['Thor']), base: 20, selectionCompared: true }).level).toBe('alta')
  })
})

describe('contributions', () => {
  it('soma exatamente a nota, com a média de pessoas diferentes para grupo sem dado e a seleção de fora', () => {
    const groups = [group('grupos', 3, 0.9), group('ritmo', 2, 0.5), group('abertura', 1, null), group('selecao', 2, null)]
    const rows = contributions(groups)
    const score = (3 * 0.9 + 2 * 0.5 + 1 * MISSING_GROUP_PRIOR) / 6
    expect(rows.reduce((s, r) => s + r.points, 0) / 100).toBeCloseTo(score, 10)
    expect(rows.find((r) => r.id === 'selecao')).toMatchObject({ points: 0, mode: 'de fora' })
    expect(rows.find((r) => r.id === 'abertura')?.mode).toBe('sem dado')
  })
})

describe('evidenceFor', () => {
  it('separa a favor, contra e o que não deu para medir', () => {
    const keys = [0.7, 0.1, 0.1, 0.1, 0, 0, 0, 0, 0, 0]
    const f = (eapm: number, burst: number) => ({ eapm, cgAssignKeys: keys, trainBurst: burst }) as unknown as Features
    const e = evidenceFor({
      nameA: 'A',
      nameB: 'B',
      a: f(97, 0.08),
      b: f(96, 0.02),
      groups: [group('grupos', 3, 0.88), group('ritmo', 2, 0.91), group('abertura', 1, 0.38), group('selecao', 2, null)],
      topA: true,
      topB: true,
      base: 20,
      setup: [{ label: 'Servidores das partidas', a: 'Brasil', b: 'Europa', match: false }],
      gods: { a: ['Tsukuyomi'], b: ['Thor'] },
      history: null,
    })
    expect(e.pro[0]).toBe('Mesmo uso dos grupos de controle: tecla 1 como principal (70% e 70%)')
    expect(e.pro).toContain('Ritmo parecido: 97 e 96 ações por minuto')
    expect(e.con).toContain('Abertura diferente (38%)')
    expect(e.con).toContain('A treina unidades em rajada 4× mais')
    expect(e.unknown[0]).toMatch(/^Deuses: nenhum em comum/)
  })
})

describe('textos', () => {
  it('rótulos curtos cabem nos cartões', () => {
    for (const label of Object.values(SHORT_LABEL)) expect(label.length).toBeLessThanOrEqual(14)
  })
  it('plural e nomes de deus', () => {
    expect(plural(1, 'replay')).toBe('1 replay')
    expect(plural(8, 'replay')).toBe('8 replays')
    expect(godLabel('gaia')).toBe('Gaia')
    expect(godLabel('amaterasu')).toBe('Amaterasu')
  })
})
