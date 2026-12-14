import { defineConfig } from 'vitest/config'

// Os testes leem replays reais de 5 a 6 MB; com vários arquivos em paralelo, 5 s (padrão) fica apertado.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], testTimeout: 30_000 } })
