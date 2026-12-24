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

/**
 * relatorio.html: a mesma página do site com título, ícone e prévia de link neutros, para os links de relatório não
 * mostrarem o nome do site no WhatsApp, no Discord etc. (o que vem depois do # não chega a quem monta a prévia).
 */
const reportPage = (): Plugin => ({
  name: 'pagina-dos-relatorios',
  enforce: 'post',
  apply: 'build',
  generateBundle(_options, bundle) {
    const index = bundle['index.html']
    if (index?.type !== 'asset') throw new Error('index.html não saiu no build')
    const html = String(index.source)
      .replace(/<!-- Prévia de links.*?-->/, '')
      .replace(/^.*(?:property="og:|name="twitter:|name="description"|name="apple-mobile-web-app-title"|rel="(?:canonical|manifest|icon|apple-touch-icon)"|<title>).*\n/gm, '')
      .replace(
        '</head>',
        `  <title>Relatório</title>
    <meta name="robots" content="noindex" />
    <meta name="description" content="Relatório privado. Abra com a senha." />
    <meta property="og:title" content="Relatório privado" />
    <meta property="og:description" content="Abra com a senha." />
    <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23e0b04a' stroke-width='2'%3E%3Crect x='5' y='11' width='14' height='9' rx='2'/%3E%3Cpath d='M8 11V8a4 4 0 0 1 8 0v3'/%3E%3C/svg%3E" />
  </head>`,
      )
    this.emitFile({ type: 'asset', fileName: 'relatorio.html', source: html })
  },
})

// BASE_PATH permite publicar em subpasta (ex.: GitHub Pages em /aom-parse/).
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), constancyModelOnDemand(), reportPage()],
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
