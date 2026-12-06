import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { existsSync } from 'node:fs'
import { readdir, readFile, unlink } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const configDirectory = path.dirname(fileURLToPath(import.meta.url))
const outputDirectory = path.resolve(configDirectory, '../COTVRPG.Api/wwwroot')

const cleanStaleGeneratedBundles = {
  name: 'clean-stale-generated-bundles',
  apply: 'build' as const,
  async closeBundle() {
    const assetsDirectory = path.join(outputDirectory, 'assets')
    if (!existsSync(assetsDirectory)) return

    const html = await readFile(path.join(outputDirectory, 'index.html'), 'utf8')
    const referencedBundles = new Set(
      [...html.matchAll(/\/assets\/(index-[A-Za-z0-9_-]+\.(?:js|css))/g)].map(match => match[1]),
    )
    const entries = await readdir(assetsDirectory, { withFileTypes: true })
    const staleBundles = entries.filter(entry =>
      entry.isFile() &&
      /^index-[A-Za-z0-9_-]+\.(?:js|css)$/.test(entry.name) &&
      !referencedBundles.has(entry.name),
    )
    await Promise.all(staleBundles.map(entry => unlink(path.join(assetsDirectory, entry.name))))
  },
}

// https://vite.dev/config/
export default defineConfig({
  base: '/',
  plugins: [react(), cleanStaleGeneratedBundles],
  build: {
    outDir: '../COTVRPG.Api/wwwroot',
    emptyOutDir: false,
  },
  server: {
    proxy: {
      '/api': 'http://localhost:5226',
    },
  },
})
