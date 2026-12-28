import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type InlineConfig, type Plugin } from 'vite'
import { CONTENT_SCRIPT_FILE } from './src/extract/contentScriptFile'

/**
 * 把擷取程式打包成單一檔案，供擷取時以 chrome.scripting 載入。
 *
 * 不交給 crxjs：它的動態載入方式要把檔案開放給網頁存取，網站因此能偵測到這個擴充功能，
 * 單一檔案的模式則會另外留下一份沒有人使用的分段檔。
 */
export function contentScript(): Plugin {
  let outDir = ''
  let building = false
  const config = (): InlineConfig => ({
    configFile: false,
    logLevel: 'error',
    publicDir: false,
    build: {
      target: 'esnext',
      outDir,
      emptyOutDir: false,
      lib: {
        entry: fileURLToPath(new URL('./src/extract/content.ts', import.meta.url)),
        formats: ['iife'],
        name: 'hydayCapture',
        fileName: () => CONTENT_SCRIPT_FILE,
      },
    },
  })
  return {
    name: 'hyday-content-script',
    configResolved(resolved) {
      building = resolved.command === 'build'
      outDir = resolve(resolved.root, resolved.build.outDir)
    },
    async closeBundle() {
      if (building) await build(config())
    },
    configureServer(server) {
      server.httpServer?.once('listening', () => {
        void build({ ...config(), build: { ...config().build, watch: {} } })
      })
    },
  }
}
