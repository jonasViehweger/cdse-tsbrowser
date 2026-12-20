import { describe, it, expect } from 'vitest'
import { jwtClaims } from './jwt'

describe('jwtClaims', () => {
  it('decodes base64url and UTF-8', () => {
    const claims = { name: 'Jürgen Müller ÿ?>', id: 1 }
    const payload = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(claims))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    expect(jwtClaims(`h.${payload}.s`)).toEqual(claims)
  })

  it('throws on anything else', () => {
    expect(() => jwtClaims('opaque')).toThrow()
  })
})
