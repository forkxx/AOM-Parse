import { BinaryReader } from './binary.js'
import { findNode, type HeaderNode } from './header.js'

export type ProfileValue = string | number | boolean | null

export class UnknownKeyTypeError extends Error {
  override name = 'UnknownKeyTypeError'
}

/**
 * Lê as "profile keys" do nó BG/MP/ST: pares nome → valor com jogadores, deuses, mapa, semente e opções.
 * Formato (restoration): 6 bytes de nó + 4 de preenchimento, int32 com o número de chaves, depois cada chave é
 * string (nome) + int32 (tipo) + valor. Tipos: 1/2 int32, 3 estado de sync (8 bytes), 4 int16, 6 bool, 10 string.
 */
export function parseProfileKeys(data: Uint8Array, root: HeaderNode): Map<string, ProfileValue> {
  const st = findNode(root, 'BG/MP/ST')
  const keys = new Map<string, ProfileValue>()
  if (!st || st.length < 8) return keys
  const r = new BinaryReader(data)
  let pos = st.offset + 10
  const count = r.i32(pos)
  pos += 4
  for (let i = 0; i < count; i++) {
    const name = r.recString(pos)
    const type = r.i32(name.end)
    pos = name.end + 4
    switch (type) {
      case 1:
      case 2:
        keys.set(name.value, r.i32(pos))
        pos += 4
        break
      case 3:
        keys.set(name.value, null)
        pos += 8
        break
      case 4:
        keys.set(name.value, r.view.getInt16(pos, true))
        pos += 2
        break
      case 6:
        keys.set(name.value, r.u8(pos) !== 0)
        pos += 1
        break
      case 10: {
        const s = r.recString(pos)
        keys.set(name.value, s.value)
        pos = s.end
        break
      }
      default:
        throw new UnknownKeyTypeError(`Tipo de chave desconhecido ${type} em "${name.value}"`)
    }
  }
  return keys
}

/** Lê a string do build no nó BG/FH, por exemplo "AoMRT_s.exe 601234 //stream/Athens/...". */
export function parseBuild(data: Uint8Array, root: HeaderNode): { raw: string; exe: string; number: number | null; branch: string } | null {
  const fh = findNode(root, 'BG/FH')
  if (!fh) return null
  const raw = new BinaryReader(data).recString(fh.offset + 6).value
  const [exe = '', num = '', branch = ''] = raw.split(' ')
  const number = /^\d+$/.test(num) ? Number(num) : null
  return { raw, exe, number, branch }
}
