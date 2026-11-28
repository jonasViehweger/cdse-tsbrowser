import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

import { cloudflare } from "@cloudflare/vite-plugin";

// Two kinds of build:
//  - static (`npm run build`, mode "production"): plain files in dist/ for any static host
//    (GitHub Pages, …). Login with OAuth client credentials only.
//  - Cloudflare (`npm run build:cf` / `deploy`, mode "cloudflare"; also `npm run dev`): adds the
//    Worker with the CDSE login proxy (worker/auth-proxy.ts), enabling "Log in with CDSE".
// VITE_AUTH_PROXY (from .env.<mode>) decides; the Cloudflare plugin is only loaded then, since with
// a Worker it also changes the output layout (dist/client + dist/<worker>).
export default defineConfig(({ mode }) => {
  const withProxy = !!loadEnv(mode, '.', 'VITE_').VITE_AUTH_PROXY
  return {
    base: '/',
    plugins: [vue(), ...(withProxy ? [cloudflare()] : [])],
  }
})
