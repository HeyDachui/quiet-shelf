import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { electronSimple } from 'vite-plugin-electron/multi-env'
import { notBundle } from 'vite-plugin-electron/plugin'
import pkg from './package.json'

const external = Object.keys(
  'dependencies' in pkg ? (pkg.dependencies as Record<string, string>) : {},
)

function syncPdfDecoderAssets() {
  const source = path.join(__dirname, 'node_modules', 'pdfjs-dist', 'wasm')
  const target = path.join(__dirname, 'public', 'pdfjs', 'wasm')
  if (!existsSync(source)) return
  mkdirSync(target, { recursive: true })
  for (const name of readdirSync(source)) copyFileSync(path.join(source, name), path.join(target, name))
}

// https://vitejs.dev/config/
export default defineConfig(({ command }) => {
  rmSync('dist-electron', { recursive: true, force: true })
  syncPdfDecoderAssets()

  const isServe = command === 'serve'
  const isBuild = command === 'build'
  const sourcemap = isServe || !!process.env.VSCODE_DEBUG
  const productionCsp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' qread: data: blob:; connect-src 'self' qread:; worker-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"
  const developmentCsp = productionCsp.replace("connect-src 'self' qread:;", "connect-src 'self' qread: ws:;")

  return {
    resolve: {
      alias: {
        '@': path.join(__dirname, 'src'),
      },
    },
    plugins: [
      {
        name: 'quiet-shelf-csp',
        transformIndexHtml: html => html.replace('__QUIET_SHELF_CSP__', isServe ? developmentCsp : productionCsp),
      },
      react(),
      tailwindcss(),
      electronSimple({
        main: {
          input: {
            index: 'electron/main/index.ts',
            'index-worker': 'electron/main/index-worker.ts',
          },
          plugins: [notBundle()],
          options: {
            build: {
              sourcemap,
              minify: isBuild,
              outDir: 'dist-electron/main',
              copyPublicDir: false,
              rolldownOptions: {
                external,
              },
            },
          },
        },
        // Polyfill the Electron and Node.js API for Renderer process.
        // If you want use Node.js in Renderer process, the `nodeIntegration` needs to be enabled in the Main process.
        // See 👉 https://github.com/electron-vite/vite-plugin-electron-renderer
        // renderer: {},
      }),
    ],
    clearScreen: false,
  }
})
