import { describe, expect, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { sha256, sha256Hex, toHex } from './sha256'

const text = (s: string) => new TextEncoder().encode(s)

describe('sha256', () => {
  test('matches the FIPS 180-4 examples', () => {
    expect(toHex(sha256(text('')))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(toHex(sha256(text('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(toHex(sha256(text('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    )
  })

  test('agrees with the platform digest on every block boundary and on larger exports', () => {
    for (const size of [1, 55, 56, 63, 64, 65, 119, 120, 128, 1000, 70_000]) {
      const data = new Uint8Array(randomBytes(size))
      expect(toHex(sha256(data))).toBe(createHash('sha256').update(data).digest('hex'))
    }
    const accents = text('Volcado de LSASS en LAB-WKS-01 · «añadido» ✓\n')
    expect(toHex(sha256(accents))).toBe(createHash('sha256').update(accents).digest('hex'))
  })

  test('the async digest gives the same answer with or without Web Crypto', async () => {
    const data = text('alerta,LAB-WKS-01\n')
    const expected = createHash('sha256').update(data).digest('hex')
    expect(await sha256Hex(data)).toBe(expected)
    const subtle = Object.getOwnPropertyDescriptor(globalThis.crypto, 'subtle')
    Object.defineProperty(globalThis.crypto, 'subtle', { value: undefined, configurable: true })
    try {
      expect(await sha256Hex(data)).toBe(expected)
    } finally {
      if (subtle) Object.defineProperty(globalThis.crypto, 'subtle', subtle)
      else delete (globalThis.crypto as { subtle?: unknown }).subtle
    }
  })
})
