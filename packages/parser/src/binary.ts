/** Leitura little-endian sobre um Uint8Array. Todos os inteiros do .mythrec são little-endian. */
export class BinaryReader {
  readonly view: DataView

  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }

  get length(): number {
    return this.bytes.length
  }

  u8(offset: number): number {
    return this.view.getUint8(offset)
  }

  u16(offset: number): number {
    return this.view.getUint16(offset, true)
  }

  u32(offset: number): number {
    return this.view.getUint32(offset, true)
  }

  i32(offset: number): number {
    return this.view.getInt32(offset, true)
  }

  f32(offset: number): number {
    return this.view.getFloat32(offset, true)
  }

  ascii(offset: number, length: number): string {
    let out = ''
    for (let i = 0; i < length; i++) out += String.fromCharCode(this.u8(offset + i))
    return out
  }

  /**
   * String do replay: uint16 com o número de caracteres, 2 bytes de preenchimento e depois
   * os caracteres em UTF-16 LE. Retorna o texto e o offset logo após a string.
   */
  recString(offset: number): { value: string; end: number } {
    const chars = this.u16(offset)
    const start = offset + 4
    const end = start + chars * 2
    const value = new TextDecoder('utf-16le').decode(this.bytes.subarray(start, end))
    return { value, end }
  }
}

/** Procura uma sequência de bytes, como bytes.Index em Go. Retorna -1 se não encontrar. */
export function indexOf(haystack: Uint8Array, needle: ArrayLike<number>, from = 0): number {
  const n = needle.length
  outer: for (let i = from; i <= haystack.length - n; i++) {
    for (let j = 0; j < n; j++) {
      if (haystack[i + j] !== needle[j]) continue outer
    }
    return i
  }
  return -1
}
