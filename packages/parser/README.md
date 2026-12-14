# @aom-parse/parser

Parser de replays `.mythrec` de Age of Mythology: Retold, em TypeScript. Roda no navegador e no Node 20+ (usa `DecompressionStream`).

```ts
import { readReplayOverview, walk } from '@aom-parse/parser'

const overview = await readReplayOverview(new Uint8Array(await file.arrayBuffer()))
walk(overview.header, (node, depth) => console.log('  '.repeat(depth) + node.token, node.length))
```

Hoje: descompressão (gzip + l33t/zlib) e árvore do cabeçalho. Próximo: metadados, XMB e comandos ([roadmap](../../docs/roadmap.md)).
