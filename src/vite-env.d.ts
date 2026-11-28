/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MOCK: string
  readonly VITE_AUTH_BASE: string
  readonly VITE_API_BASE: string
  /** Path of the CDSE login proxy (worker/auth-proxy.ts); unset for purely static deployments. */
  readonly VITE_AUTH_PROXY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
