import type { GameCommand, Vec3 } from './commands.js'
import type { GameTables } from './xmb.js'

/**
 * Leitura campo a campo do payload de cada tipo de comando.
 *
 * Todo payload começa com dois int32 = -1 (8 bytes 0xff, constantes em todos os comandos dos replays de teste). Os
 * offsets abaixo contam a partir do início do payload. Campos marcados "incerto" têm o tamanho certo, mas o significado
 * ainda é hipótese. Todos os campos foram conferidos nos 3 replays de teste (build 608707).
 */

export type CommandDetail =
  | { kind: 'task'; targetId: number | null; target: Vec3 | null; range: number; ground: boolean; queued: boolean }
  | { kind: 'research'; techId: number; tech: string | null }
  | { kind: 'train'; protoId: number; proto: string | null; count: number }
  | { kind: 'build'; protoId: number; proto: string | null; at: Vec3; queued: boolean; builders: number }
  | { kind: 'setGatherPoint'; at: Vec3 | null; targetId: number | null; building: number | null }
  | { kind: 'delete'; units: number }
  | { kind: 'stop'; units: number }
  | {
      kind: 'useProtoPower'
      powerId: number
      power: string | null
      godPower: boolean
      at: Vec3
      at2: Vec3
      targetId: number | null
      /** int32 @8: -1 em poderes divinos; um id fixo (330) em habilidades de unidade (incerto). */
      sourceArg: number
      /** float @44: -1 em poderes divinos e 1 em habilidades (incerto). */
      sign: number
      flag: number
    }
  | { kind: 'marketBuySell'; resourceId: number; resource: string; action: 'buy' | 'sell'; quantity: number }
  | { kind: 'ungarrison'; buildings: number[]; protoId: number; proto: string | null }
  | { kind: 'resign'; resigningPlayer: number }
  /** Inferido: unidades entram na construção `buildingId` (do próprio jogador; 0..11 = construções iniciais). */
  | { kind: 'garrison'; units: number[]; buildingId: number }
  /** Sino da cidade: `units` traz os centros urbanos. */
  | { kind: 'townBell'; townCenters: number[] }
  /** Exploração automática: um evento por batedor, numerados 1, 2, 3... */
  | { kind: 'autoScoutEvent'; scout: number | null; sequence: number; at: Vec3 | null }
  /** Cheat do lobby personalizado. O significado de `code` e `arg` é incerto (100/2 e 100/4 no único replay com cheats). */
  | { kind: 'cheat'; code: number; arg: number }
  /** Mover construção atlante (Time Shift) para o ponto `to`. */
  | { kind: 'timeShift'; building: number | null; to: Vec3 | null }
  /** Aldeões procuram abrigo (tecla de "buscar abrigo"). */
  | { kind: 'seekShelter'; units: number[] }
  /** Tributo: quem manda é `GameCommand.player`; `tax` é a taxa cobrada (20% sem a tecnologia de cunhagem). */
  | { kind: 'tribute'; toPlayer: number; resourceId: number; resource: string; amount: number; tax: number }
  | { kind: 'finishUnitTransform'; protoId: number; proto: string | null }
  | { kind: 'startUnitTransform'; protoId: number; proto: string | null }
  | { kind: 'setUnitStance'; stance: number }
  | { kind: 'changeControlGroup'; add: boolean; group: number; key: string }
  | { kind: 'repair'; arg: number }
  | { kind: 'taunt'; taunt: number; recipients: number[] }
  | { kind: 'cancelQueuedItem'; queueItemId: number }
  | { kind: 'setFormation'; formation: 'line' | 'box' | 'spread' | 'unknown'; formationId: number }
  | { kind: 'autoqueue'; protoId: number; proto: string | null }
  | { kind: 'toggleAutoUnitAbility'; enabled: boolean }
  | { kind: 'buildWallConnector'; protoId: number; proto: string | null; at: Vec3; direction: Vec3 }
  | { kind: 'prequeueTech'; techId: number; tech: string | null }
  | { kind: 'prebuyGodPower'; powerId: number; power: string | null }
  /** 55: comando do jogador (sourceKind 3) com só um ponto no mapa; visto em partidas 3v3. Provavelmente o sinalizador para aliados (inferido). */
  | { kind: 'flare'; at: Vec3 }
  | { kind: 'raw'; name: string }

/** Recursos do mercado e do tributo. Confirmado: 2 = comida (mercado). Os demais seguem a ordem do jogo (incerto). */
export const RESOURCE_NAMES: Readonly<Record<number, string>> = { 0: 'gold', 1: 'wood', 2: 'food', 3: 'favor' }

const view = (p: Uint8Array) => new DataView(p.buffer, p.byteOffset, p.byteLength)

function vec(dv: DataView, at: number): Vec3 {
  return { x: dv.getFloat32(at, true), y: dv.getFloat32(at + 4, true), z: dv.getFloat32(at + 8, true) }
}

const isNone = (v: Vec3) => v.x === -1 && v.y === -1 && v.z === -1
const name = (list: string[] | undefined, id: number) => (list && id >= 0 && id < list.length ? (list[id] ?? null) : null)

/** Decodifica o payload de um comando. Retorna { kind: 'raw' } quando o payload é curto demais ou o tipo é opaco. */
export function commandDetail(c: GameCommand, tables?: GameTables): CommandDetail {
  const p = c.payload
  const dv = view(p)
  const i32 = (at: number) => (at + 4 <= p.length ? dv.getInt32(at, true) : -1)
  const f32 = (at: number) => (at + 4 <= p.length ? dv.getFloat32(at, true) : NaN)
  const queued = c.queued ?? ((c.pre[0] ?? 0) & 2) !== 0
  try {
    switch (c.type) {
      case 0: {
        // -1, -1, alvo (id da entidade ou -1 em clique no chão), 0, posição do alvo (vec3), alcance (float, 1.0), -1, -1, -1
        const targetId = i32(8)
        const target = vec(dv, 16)
        return {
          kind: 'task',
          targetId: targetId === -1 ? null : targetId,
          target: isNone(target) ? null : target,
          range: f32(28),
          ground: targetId === -1,
          queued,
        }
      }
      case 1:
        return { kind: 'research', techId: i32(8), tech: name(tables?.techs, i32(8)) }
      case 2:
        // -1, -1, proto, -1, u8 0xff, u8 quantidade (sempre 1: cada clique vira um comando)
        return { kind: 'train', protoId: i32(8), proto: name(tables?.protos, i32(8)), count: p[17] ?? 1 }
      case 3:
        // -1, -1, proto, posição (vec3), 0, 0, float -1 (rotação padrão, incerto), 4 × -1
        return { kind: 'build', protoId: i32(8), proto: name(tables?.protos, i32(8)), at: vec(dv, 12), queued, builders: c.units.length }
      case 4: {
        // -1, -1, ponto (vec3, -1 quando o alvo é uma entidade), -2 (chão) ou 0 (entidade), id da entidade alvo, -1
        const at = vec(dv, 8)
        const targetId = i32(24)
        return { kind: 'setGatherPoint', at: isNone(at) ? null : at, targetId: targetId === -1 ? null : targetId, building: c.units[0] ?? null }
      }
      case 7:
        return { kind: 'delete', units: c.units.length }
      case 9:
        return { kind: 'stop', units: c.units.length }
      case 12: {
        // -1, -1, origem, ponto 1 (vec3), ponto 2 (vec3), 0, 0, float ±1, alvo, id do poder, u8
        const powerId = i32(52)
        const power = tables?.powers[powerId]
        const target = i32(48)
        return {
          kind: 'useProtoPower',
          powerId,
          power: power?.name ?? null,
          godPower: power?.godPower ?? false,
          at: vec(dv, 12),
          at2: vec(dv, 24),
          targetId: target === -1 ? null : target,
          sourceArg: i32(8),
          sign: f32(44),
          flag: p[56] ?? 0,
        }
      }
      case 13: {
        // -1, -1, recurso, 0, quantidade (float; negativa = venda)
        const q = f32(16)
        const resourceId = i32(8)
        return {
          kind: 'marketBuySell',
          resourceId,
          resource: RESOURCE_NAMES[resourceId] ?? 'unknown',
          action: q < 0 ? 'sell' : 'buy',
          quantity: Math.abs(q),
        }
      }
      case 14: {
        const protoId = c.headerArgs?.[1] ?? -1
        return { kind: 'ungarrison', buildings: c.units, protoId, proto: name(tables?.protos, protoId) }
      }
      case 16:
        return { kind: 'resign', resigningPlayer: i32(8) }
      case 18:
        return { kind: 'garrison', units: c.units, buildingId: i32(8) }
      case 34:
        return { kind: 'townBell', townCenters: c.units }
      case 35:
        return { kind: 'autoScoutEvent', scout: c.units[0] ?? null, sequence: i32(4), at: c.vectors[0] ?? null }
      case 44:
        return { kind: 'cheat', code: i32(8), arg: i32(12) }
      case 68:
        return { kind: 'timeShift', building: c.units[0] ?? null, to: c.vectors[0] ?? null }
      case 55:
        return { kind: 'flare', at: vec(dv, 8) }
      case 71:
        return { kind: 'seekShelter', units: c.units }
      case 19: {
        // -1, -1, recurso, destinatário, quantidade (float), taxa (float), u8 1. Confirmado com 14 tributos (dez/2026):
        // os destinatários são sempre do time de quem manda, e a taxa é 20% da quantidade.
        const resourceId = i32(8)
        return { kind: 'tribute', toPlayer: i32(12), resourceId, resource: RESOURCE_NAMES[resourceId] ?? 'unknown', amount: f32(16), tax: f32(20) }
      }
      case 23:
        return { kind: 'finishUnitTransform', protoId: i32(8), proto: name(tables?.protos, i32(8)) }
      case 53:
        return { kind: 'startUnitTransform', protoId: i32(8), proto: name(tables?.protos, i32(8)) }
      case 25: {
        // -1, -1, u8, u8, int32. A postura aparece no primeiro byte ou no int32; o outro vem com -1.
        const a = p[8] ?? 0xff
        const b = i32(10)
        return { kind: 'setUnitStance', stance: a !== 0xff ? a : b }
      }
      case 37: {
        // -1, -1, u8 (1 = adiciona, 0 = remove), u8 grupo (0..9), 3 bytes 0
        const group = p[9] ?? 0
        return { kind: 'changeControlGroup', add: p[8] === 1, group, key: String((group + 1) % 10) }
      }
      case 38:
        return { kind: 'repair', arg: i32(8) }
      case 41:
        // -1, -1, número da provocação, ...; `units` traz os jogadores destinatários
        return { kind: 'taunt', taunt: i32(8), recipients: c.units }
      case 45:
        return { kind: 'cancelQueuedItem', queueItemId: i32(8) }
      case 48: {
        const id = i32(8)
        return { kind: 'setFormation', formationId: id, formation: (['line', 'box', 'spread'] as const)[id] ?? 'unknown' }
      }
      case 66:
        return { kind: 'autoqueue', protoId: i32(8), proto: name(tables?.protos, i32(8)) }
      case 67:
        return { kind: 'toggleAutoUnitAbility', enabled: p[8] === 1 }
      case 69:
        // -1, -1, proto (WallConnector), ponto (vec3), direção (vec3 unitário no plano x/z)
        return { kind: 'buildWallConnector', protoId: i32(8), proto: name(tables?.protos, i32(8)), at: vec(dv, 12), direction: vec(dv, 24) }
      case 72:
        return { kind: 'prequeueTech', techId: i32(8), tech: name(tables?.techs, i32(8)) }
      case 75:
        return { kind: 'prebuyGodPower', powerId: i32(8), power: tables?.powers[i32(8)]?.name ?? null }
      default:
        return { kind: 'raw', name: c.name }
    }
  } catch {
    return { kind: 'raw', name: c.name }
  }
}

/** Ids de entidade: os 18 bits baixos são o índice do slot e os bits altos a "geração" (o slot foi reutilizado). */
export function entityIndex(id: number): number {
  return id & 0x3ffff
}

export function entityGeneration(id: number): number {
  return id >>> 18
}
