export const dicts: Map<number, Uint8Array>
export const FINGERPRINT: number
export function packText(text: string, dict?: number): Uint8Array
export function unpackText(value: string | ArrayBuffer | Uint8Array | number[]): string
export interface PackedPlayer {
  slot: number
  profileId: number | null
  god: string | null
  text: string
}
export function packPlayers(players: PackedPlayer[]): Uint8Array
export function unpackPlayers(value: string | Uint8Array | number[], only?: (profileId: number | null) => boolean): PackedPlayer[]
