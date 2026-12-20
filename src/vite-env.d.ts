/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MOCK: string
  readonly VITE_AUTH_BASE: string
  readonly VITE_API_BASE: string
  /** Path of the CDSE login proxy (worker/auth-proxy.ts); unset for purely static deployments. */
  readonly VITE_AUTH_PROXY?: string
  /** Path of the GitHub App login routes (worker/github-auth.ts); unset for purely static deployments. */
  readonly VITE_GITHUB_AUTH?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
