import { readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'

const entryMarker = /<meta data-game-entry\b[^>]*>/

export default defineConfig({
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  build: {
    lib: {
      entry: 'src/ui/main.ts',
      name: 'BuckyMine',
      formats: ['iife'],
    },
  },
  plugins: [{
    name: 'buckymine-html',
    transformIndexHtml: {
      order: 'pre',
      handler: html => html.replace(entryMarker, '<script type="module" src="/src/ui/main.ts"></script>'),
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const files = Object.values(bundle)
        const game = files.find(file => file.type === 'chunk' && file.isEntry)
        const css = files.find(file => file.type === 'asset' && file.fileName.endsWith('.css'))
        if (game?.type !== 'chunk' || css?.type !== 'asset') this.error('Missing game script or stylesheet')

        // Local file previews can have an opaque origin. Keep the playable document self-contained.
        const template = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
        // The offline file can be distributed on its own, including its bundled renderer.
        const notices = ['./LICENSE', './node_modules/three/LICENSE']
          .map(path => readFileSync(new URL(path, import.meta.url), 'utf8').trim())
          .join('\n\n')
        const styles = Buffer.from(css.source).toString('utf8').replace(/<\/style/gi, '<\\/style')
        const script = game.code.replace(/<\/script/gi, '<\\/script')
        const html = template.replace(entryMarker, () => `<!--\n${notices}\n-->\n<style>${styles}</style>`)
          .replace('</body>', () => `<script>${script}</script>\n  </body>`)
        this.emitFile({ type: 'asset', fileName: 'index.html', source: html })
        delete bundle[game.fileName]
        delete bundle[css.fileName]
      },
    },
  }],
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
})
