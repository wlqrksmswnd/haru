import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    build: {
      rollupOptions: {
        // index = the character, sheet = the conversation, cards = the small cards (stage 3.6 ③),
        // keys = the integration key window (stage 3.5-8)
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          sheet: resolve(__dirname, 'src/renderer/sheet.html'),
          cards: resolve(__dirname, 'src/renderer/cards.html'),
          keys: resolve(__dirname, 'src/renderer/keys.html')
        }
      }
    }
  }
})
