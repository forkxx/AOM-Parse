export const dicts: Map<number, Uint8Array>
export const FINGERPRINT: number
export function packText(text: string, dict?: number): Uint8Array
export function unpackText(value: string | ArrayBuffer | Uint8Array | number[]): string
