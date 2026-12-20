// Small helpers shared by the login proxies (auth-proxy.ts for CDSE, github-auth.ts for GitHub).

export const json = (status: number, body: unknown, cookies: string[] = []): Response => {
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  for (const c of cookies) headers.append('Set-Cookie', c)
  return new Response(body == null ? null : JSON.stringify(body), { status, headers })
}

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim()
  }
  return null
}

/**
 * Whether a POST comes from the site itself or one of the extra origins. Browsers send Origin on
 * every POST; requiring a known one blocks other sites (CSRF) and casual reuse of the proxy.
 */
export function originAllowed(request: Request, allowedOrigins = ''): boolean {
  const origin = request.headers.get('Origin')
  const allowed = allowedOrigins.split(',').map((s) => s.trim()).filter(Boolean)
  return !!origin && (origin === new URL(request.url).origin || allowed.includes(origin))
}
