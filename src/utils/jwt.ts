/** The claims of a JWT, unverified. Throws when it isn't one. */
export function jwtClaims(token: string): Record<string, unknown> {
  const binary = atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))
  // The payload is UTF-8; atob alone would garble names with umlauts.
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes))
}
