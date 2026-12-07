import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Hospedagem estática no GitHub Pages: https://<usuário>.github.io/RPG/
// Em dev roda na raiz ('/'); no build de produção usa a base '/RPG/'.
// O backend agora é o Supabase (sem '/api'); não há mais proxy para o .NET.
// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/RPG/' : '/',
  plugins: [react()],
  resolve: {
    alias: {
      '@cotvrpg/cartographic-core': fileURLToPath(new URL('../../CartographicCore/src/index.js', import.meta.url)),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
}))
