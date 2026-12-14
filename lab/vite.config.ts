import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { fileURLToPath, URL } from 'node:url'

// Lab aislado: no forma parte del build de la app ni de `npm run check`.
// Se corre desde la raíz con `npm run lab` y reutiliza los node_modules del proyecto.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  cacheDir: fileURLToPath(new URL('../node_modules/.vite-lab', import.meta.url)),
  plugins: [svelte({ configFile: false })],
  clearScreen: false,
  server: {
    port: 5176,
    strictPort: true,
  },
})
