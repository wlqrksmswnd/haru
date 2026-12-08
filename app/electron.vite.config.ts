import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    build: {
      rollupOptions: {
        // index = the overlay, keys = the integration key window (stage 3.5-8)
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          keys: resolve(__dirname, 'src/renderer/keys.html')
        }
      }
    }
  }
})
