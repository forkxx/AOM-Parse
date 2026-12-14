import { describe, expect, it } from 'vitest'
import {
  BinaryReader,
  ReplayFormatError,
  decompressReplay,
  detectContainer,
  findNode,
  parseHeaderTree,
  readReplayOverview,
} from '../src/index.js'
import { bytes, concat, gzip, node, toMythrec } from './helpers.js'

// Árvore sintética parecida com a de um replay: BG > (GM > GD > xx), MP > ST, e uma folha.
const tree = node(
  'BG',
  node('GM', node('GD', node('xx', bytes(1, 2, 3)))),
  node('MP', node('ST', bytes(0, 0, 0, 0))),
  node('zz', bytes(9, 9)),
)

describe('decompressReplay', () => {
  it('descompacta o bloco l33t', async () => {
    const result = await decompressReplay(toMythrec(tree))
    expect(result.layers).toEqual(['l33t'])
    expect(result.l33tDeclaredSize).toBe(tree.length)
    expect(result.data).toEqual(tree)
  })

  it('descompacta .mythrec.gz (gzip por fora)', async () => {
    const file = gzip(toMythrec(tree))
    expect(detectContainer(file)).toBe('gzip')
    const result = await decompressReplay(file)
    expect(result.layers).toEqual(['gzip', 'l33t'])
    expect(result.data).toEqual(tree)
  })

  it('rejeita arquivos sem o marcador l33t', async () => {
    await expect(decompressReplay(bytes(1, 2, 3, 4, 5))).rejects.toBeInstanceOf(ReplayFormatError)
  })
})

describe('parseHeaderTree', () => {
  it('lê a árvore e só desce em nós com filhos', () => {
    const root = parseHeaderTree(tree)
    expect(root.children.map((c) => c.token)).toEqual(['GM', 'MP', 'zz'])
    expect(findNode(root, 'BG/GM/GD/xx')?.length).toBe(3)
    expect(findNode(root, 'BG/MP/ST')?.length).toBe(4)
    expect(findNode(root, 'BG/zz')?.children).toEqual([])
  })

  it('ignora o token kL', () => {
    const withKL = node('BG', node('GM', node('GD', bytes(0x6b, 0x4c, 0, 0), node('ab', bytes(7)))))
    const root = parseHeaderTree(withKL)
    const gd = findNode(root, 'BG/GM/GD')
    expect(gd?.children.map((c) => c.token)).toEqual(['ab'])
  })

  it('exige a raiz BG', () => {
    expect(() => parseHeaderTree(node('XX'))).toThrow(/BG/)
  })
})

describe('readReplayOverview', () => {
  it('junta descompressão e cabeçalho', async () => {
    const commandLog = bytes(0x19, 0, 0, 0)
    const overview = await readReplayOverview(toMythrec(concat(tree, commandLog)))
    expect(overview.header.token).toBe('BG')
    expect(overview.headerEnd).toBe(tree.length)
    expect(overview.decompressedSize).toBe(tree.length + commandLog.length)
  })
})

describe('BinaryReader', () => {
  it('lê strings UTF-16 LE com prefixo de tamanho', () => {
    const r = new BinaryReader(bytes(2, 0, 0, 0, 0x5a, 0, 0x65, 0))
    expect(r.recString(0)).toEqual({ value: 'Ze', end: 8 })
  })
})
