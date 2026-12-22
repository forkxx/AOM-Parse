/**
 * Compressão das colunas grandes do banco (fingerprints.data e matches.summary), sem perda. O plano grátis do D1 aceita
 * 500 MB por banco e, em 22/12/2026, cada impressão digital (~2,9 KB de texto) ocupava uma página de 4 KB inteira.
 *
 * Formato do BLOB: 1 byte com o número do dicionário e o resto em deflate (raw) com esse dicionário, um texto parecido
 * com os que serão guardados: só o que é diferente dele ocupa espaço (~2,3 KB viram ~0,5 KB; sem dicionário, ~0,95 KB).
 * Linhas em texto (de antes da compactação) são lidas igual.
 *
 * NUNCA mude um dicionário que já foi usado: as linhas gravadas com ele deixam de abrir. Para melhorar, crie outro número.
 * Usado pelo Worker e pelo coletor (collector/src/pack.ts).
 */
import { Buffer } from 'node:buffer'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

const FINGERPRINT_DICT =
  '{"profileId":1070000000,"name":"x","civId":6,"map":"giza","minutes":29.6133,"commandCount":1613,"features":{"cgAssignKeys":[1,0,0,0,0,0,0,0,0,0],"cgRoleKeys":{"$s":20,"i":[10],"v":[1]},"cgOpeningKeys":null,"cgFirstSec":486.15,"cgAssignPerMin":0.0338,"cgUseKeys":[1,0,0,0,0,0,0,0,0,0],"cgCommandFrac":0.0512,"mix":[0.3999,0.3241,0.1309,0.0106,0.0487,0.0041,0.0147,0.0035,0.0317,0.0041,0.0153,0.0035,0.0088],"bigrams":{"$s":169,"i":[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,20,21,23,25,26,27,28,29,34,35,36,39,40,41,42,43,44,47,51,52,65,66,70,73,76,78,80,82,84,91,95,98,101,104,105,106,107,108,111,112,116,117,119,130,131,132,138,140,144,145,147,154,156,157,158,159,168],"v":[0.2885,0.0235,0.0253,0.0041,0.0405,0.0024,0.0024,0.0012,0.0047,0.0024,0.0012,0.0018,0.0018,0.0194,0.292,0.0012,0.0006,0.0041,0.0006,0.0006,0.0024,0.0012,0.0024,0.0282,0.0024,0.0958,0.0006,0.0012,0.0018,0.0012,0.0024,0.0012,0.0006,0.0035,0.0006,0.0006,0.0012,0.0006,0.0488,0.0018,0.0006,0.0006,0.0006,0.0006,0.0012,0.0006,0.0006,0.0123,0.0006,0.0018,0.0006,0.0006,0.0041,0.0024,0.0012,0.0012,0.0006,0.0006,0.0212,0.0006,0.0006,0.0035,0.0024,0.0006,0.0006,0.0006,0.0112,0.0006,0.0012,0.0006,0.0012,0.0024,0.0012,0.0012,0.0006,0.0035]},"eapm":54.4687,"apmCurve":[47,45,26,32,34,45,33,46,27,41,44,49,45,76,81],"intervals":[0.2922,0.2233,0.0738,0.0912,0.1365,0.1234,0.0465,0.013],"shiftTask":0.1836,"shiftBuild":0.861,"trainBurst":0.0598,"autoqueuePerMin":0.2026,"prequeuePerMin":1.8235,"unitsPerTask":1.7503,"singleUnitFrac":0.3744,"groundFrac":0.627,"repeatFrac":0.4772,"rallyPerBuild":0.3722,"firstMinuteActions":47,"firstResearchSec":104.75,"povSelectPerMin":null,"povRecallPerMin":null,"povRecallKeys":null,"eapmEarly":38.5,"eapmMid":51.875,"eapmLate":65.3771,"trainPerBatch":1.0318,"cancelQueuePerMin":0.2701,"cgRedoFrac":0,"firstBuildSec":7.3,"stancePerMin":0,"formationPerMin":0.0338,"deletePerMin":0.2026,"stopPerMin":0,"classicalSec":213,"heroicSec":569.1,"mythicSec":1109},"setup":{"server":"westeurope","assetPack":false,"autoTrain":false,"gamepad":false,"language":null}}{"profileId":1070000000,"name":"x","civId":13,"map":"blue_lagoon","minutes":17.265,"commandCount":555,"features":{"cgAssignKeys":null,"cgRoleKeys":null,"cgOpeningKeys":null,"cgFirstSec":null,"cgAssignPerMin":0,"cgUseKeys":null,"cgCommandFrac":0,"mix":[0.6114,0.1407,0.0754,0.0302,0.0704,0.005,0.0302,0.0117,0.005,0,0.005,0,0.0151],"bigrams":{"$s":169,"i":[0,1,2,3,4,5,6,7,8,10,12,13,14,15,16,17,20,25,26,27,28,29,30,33,39,40,42,47,52,65,78,84,91,92,95,98,104,105,106,130,140,156,157,159,168],"v":[0.4597,0.0554,0.0336,0.0168,0.0218,0.005,0.0017,0.005,0.0034,0.0017,0.0067,0.0201,0.0638,0.0084,0.0034,0.0386,0.0017,0.005,0.0252,0.0067,0.0319,0.0034,0.0067,0.0017,0.0201,0.005,0.0034,0.0017,0.0705,0.005,0.0017,0.0285,0.0017,0.0034,0.0034,0.0034,0.0017,0.0017,0.0017,0.0017,0.0034,0.005,0.0034,0.0034,0.0034]},"eapm":32.146,"apmCurve":[31,28,23,23,22,54,33,31,30,36,22,28,40,24,45],"intervals":[0.0235,0.1895,0.0884,0.1245,0.2292,0.2256,0.1101,0.009],"shiftTask":0.0767,"shiftBuild":0.4667,"trainBurst":0,"autoqueuePerMin":0.4054,"prequeuePerMin":0.1738,"unitsPerTask":2.05,"singleUnitFrac":0.4055,"groundFrac":0.5315,"repeatFrac":0.4247,"rallyPerBuild":0.9333,"firstMinuteActions":31,"firstResearchSec":10.45,"povSelectPerMin":null,"povRecallPerMin":null,"povRecallKeys":null,"eapmEarly":30.625,"eapmMid":32.75,"eapmLate":null,"trainPerBatch":1,"cancelQueuePerMin":0.2317,"cgRedoFrac":null,"firstBuildSec":6.7,"stancePerMin":0,"formationPerMin":0,"deletePerMin":0,"stopPerMin":0,"classicalSec":187.35,"heroicSec":663.7,"mythicSec":null},"setup":{"server":"westeurope","assetPack":true,"autoTrain":true,"gamepad":false,"language":null}}{"profileId":1070000000,"name":"x","civId":23,"map":"alfheim","minutes":53.9775,"commandCount":1052,"counts":{"cgAssign":62,"cgUse":288,"actions":1052},"features":{"cgAssignKeys":[0.8548,0.0645,0,0.0806,0,0,0,0,0,0],"cgRoleKeys":{"$s":20,"i":[0,1,10,11,13],"v":[0.0323,0.0161,0.8226,0.0484,0.0806]},"cgOpeningKeys":[1,0,0,0,0,0,0,0,0,0],"cgFirstSec":225.45,"cgAssignPerMin":1.1486,"cgUseKeys":[0.6319,0.3264,0,0.0417,0,0,0,0,0,0],"cgCommandFrac":0.3504,"mix":[0.4805,0.2212,0.1224,0.0435,0.0381,0.0045,0,0.0036,0.0045,0.0045,0,0.0172,0.0598],"bigrams":{"$s":169,"i":[0,1,2,3,4,5,7,8,11,12,13,14,15,16,17,21,25,26,27,28,29,30,34,35,37,39,40,41,42,43,51,52,65,91,92,104,105,106,107,119,126,143,145,146,147,154,156,157,158,159,160,161,163,167,168],"v":[0.3394,0.0381,0.0345,0.0154,0.0163,0.0036,0.0018,0.0027,0.0027,0.0254,0.0172,0.1742,0.0064,0.0045,0.0109,0.0009,0.0073,0.0463,0.0018,0.0635,0.0009,0.0018,0.0009,0.0036,0.0036,0.0127,0.0009,0.0064,0.0181,0.0045,0.0009,0.0381,0.0045,0.0027,0.0009,0.0018,0.0009,0.0009,0.0009,0.0036,0.0009,0.0027,0.0027,0.0009,0.0009,0.01,0.0145,0.0045,0.0045,0.0027,0.0036,0.0009,0.0018,0.0009,0.0263]},"eapm":19.4896,"apmCurve":[15,8,10,11,12,18,10,16,25,14,19,14,12,12,14],"intervals":[0.1265,0.0733,0.0647,0.1323,0.1931,0.1884,0.1237,0.098],"shiftTask":0.1528,"shiftBuild":0.9556,"trainBurst":0.0369,"autoqueuePerMin":0.0741,"prequeuePerMin":0.0926,"unitsPerTask":2.6712,"singleUnitFrac":0.2962,"groundFrac":0.4189,"repeatFrac":0.2585,"rallyPerBuild":0.3111,"firstMinuteActions":15,"firstResearchSec":255.15,"povSelectPerMin":null,"povRecallPerMin":null,"povRecallKeys":null,"eapmEarly":12.5,"eapmMid":17.125,"eapmLate":21.4601,"trainPerBatch":1.0209,"cancelQueuePerMin":0.7225,"cgRedoFrac":0.9516,"firstBuildSec":6.4,"stancePerMin":0.0371,"formationPerMin":0,"deletePerMin":0.352,"stopPerMin":0,"classicalSec":138.85,"heroicSec":696.65,"mythicSec":1274.4},"setup":{"server":"brazilsouth","assetPack":false,"autoTrain":false,"gamepad":false,"language":null},"context":{"teamSize":2,"ranked":false,"hourUtc":0},"early":{"minutes":10,"counts":{"cgAssign":6,"cgUse":2,"actions":139},"features":{"cgAssignKeys":[1,0,0,0,0,0,0,0,0,0],"cgRoleKeys":{"$s":20,"i":[0,10],"v":[0.1667,0.8333]},"cgOpeningKeys":[1,0,0,0,0,0,0,0,0,0],"cgFirstSec":225.45,"cgAssignPerMin":0.6,"cgUseKeys":[1,0,0,0,0,0,0,0,0,0],"cgCommandFrac":0.0171,"mix":[0.4558,0.3129,0.1088,0.0272,0.0544,0,0,0,0.0136,0,0,0.0068,0.0204],"bigrams":{"$s":169,"i":[0,1,2,3,4,8,11,12,13,14,15,16,17,21,25,26,28,29,39,52,104,105,143,157,160],"v":[0.2055,0.1027,0.0822,0.0068,0.0274,0.0068,0.0068,0.0137,0.0548,0.1918,0.0205,0.0137,0.0205,0.0068,0.0068,0.0959,0.0068,0.0068,0.0274,0.0548,0.0068,0.0068,0.0068,0.0137,0.0068]},"eapm":13.9,"apmCurve":[],"intervals":[0.087,0.0145,0.0652,0.1449,0.1957,0.1594,0.1087,0.2246],"shiftTask":0.3731,"shiftBuild":0.875,"trainBurst":0.0435,"autoqueuePerMin":0,"prequeuePerMin":0.2,"unitsPerTask":0.9021,"singleUnitFrac":0.5672,"groundFrac":0.2388,"repeatFrac":0.2687,"rallyPerBuild":0.5,"firstMinuteActions":15,"firstResearchSec":255.15,"povSelectPerMin":null,"povRecallPerMin":null,"povRecallKeys":null,"eapmEarly":12.5,"eapmMid":19.5,"eapmLate":null,"trainPerBatch":1.0222,"cancelQueuePerMin":0.2,"cgRedoFrac":0.8333,"firstBuildSec":6.4,"stancePerMin":0,"formationPerMin":0,"deletePerMin":0.1,"stopPerMin":0}}}'

/** Dicionários por número. O coletor acrescenta o 2 (resumo da partida), que o Worker não lê. */
export const dicts = new Map([[1, Buffer.from(FINGERPRINT_DICT)]])
export const FINGERPRINT = 1

/** Texto → bytes para gravar numa coluna. */
export function packText(text, dict = FINGERPRINT) {
  const body = deflateRawSync(Buffer.from(text), { level: 9, dictionary: dicts.get(dict) })
  return new Uint8Array(Buffer.concat([Buffer.from([dict]), body]))
}

/** Valor da coluna → texto. O D1 devolve BLOB como lista de números; o SQLite dos testes, como Uint8Array. */
export function unpackText(value) {
  if (typeof value === 'string') return value
  const bytes = Buffer.from(value)
  const dictionary = dicts.get(bytes[0])
  if (!dictionary) throw new Error(`Dicionário de compressão desconhecido: ${bytes[0]}`)
  return inflateRawSync(bytes.subarray(1), { dictionary }).toString('utf8')
}

/**
 * Jogadores de uma partida → bytes (prints.data): 2 bytes com o tamanho do índice, o índice em JSON
 * [[posição, conta, deus, bytes], ...] e as impressões digitais comprimidas em sequência. O índice permite abrir só a de
 * uma conta.
 */
export function packPlayers(players) {
  const bodies = players.map((p) => Buffer.from(packText(p.text)))
  const index = Buffer.from(JSON.stringify(players.map((p, i) => [p.slot, p.profileId ?? null, p.god ?? null, bodies[i].length])))
  const size = Buffer.alloc(2)
  size.writeUInt16LE(index.length)
  return new Uint8Array(Buffer.concat([size, index, ...bodies]))
}

/** Bytes (ou hexadecimal) → [{slot, profileId, god, text}]. Com `only`, só os jogadores aceitos são descomprimidos. */
export function unpackPlayers(value, only = () => true) {
  const bytes = typeof value === 'string' ? Buffer.from(value, 'hex') : Buffer.from(value)
  let at = 2 + bytes.readUInt16LE(0)
  const out = []
  for (const [slot, profileId, god, length] of JSON.parse(bytes.subarray(2, at).toString('utf8'))) {
    if (only(profileId)) out.push({ slot, profileId, god, text: unpackText(bytes.subarray(at, at + length)) })
    at += length
  }
  return out
}
