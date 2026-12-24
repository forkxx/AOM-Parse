import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

function commit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7)
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return ''
  }
}

/** O modelo de constância fica num arquivo próprio, baixado sob demanda (src/constancyModel.ts). */
const constancyModelOnDemand = (): Plugin => ({
  name: 'modelo-de-constancia-sob-demanda',
  enforce: 'pre',
  resolveId(id, from) {
    if (id === './constancyModel.js' && from?.replace(/\\/g, '/').includes('/parser/')) return fileURLToPath(new URL('./src/constancyModel.ts', import.meta.url))
  },
})

// BASE_PATH permite publicar em subpasta (ex.: GitHub Pages em /aom-parse/).
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), constancyModelOnDemand()],
  worker: { format: 'es', plugins: () => [constancyModelOnDemand()] },
  // Preact no lugar do React (mesma API pelo preact/compat): o arquivo inicial caiu de 75 KB para ~14 KB comprimidos e o
  // início fica pronto ~40% antes num celular com 4G lento. O código continua escrito e tipado como React.
  resolve: {
    alias: [
      { find: /^react-dom\/client$/, replacement: 'preact/compat/client' },
      { find: /^react-dom$/, replacement: 'preact/compat' },
      { find: /^react\/jsx-runtime$/, replacement: 'preact/jsx-runtime' },
      { find: /^react\/jsx-dev-runtime$/, replacement: 'preact/jsx-dev-runtime' },
      { find: /^react$/, replacement: 'preact/compat' },
    ],
  },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_COMMIT__: JSON.stringify(commit()),
  },
})
