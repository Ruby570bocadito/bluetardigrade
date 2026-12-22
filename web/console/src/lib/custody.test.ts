import { describe, expect, test } from 'bun:test'
import { cleanFileName, fileNameFrom, readClaim, shortHash } from './custody'

const HASH = 'a'.repeat(64)

describe('chain of custody claims', () => {
  test('a well-formed claim passes, with its detail trimmed and cleaned', () => {
    expect(readClaim({ kind: 'forensic', file: 'forensic-0123456789abcdef.json', sha256: HASH, bytes: 2048, detail: ' items=3\n' })).toEqual({
      kind: 'forensic',
      file: 'forensic-0123456789abcdef.json',
      sha256: HASH,
      bytes: 2048,
      detail: 'items=3',
    })
  })

  test('anything off is refused: kind, file, hash, size, detail', () => {
    const ok = { kind: 'chart', file: 'grafico.png', sha256: HASH, bytes: 10 }
    expect(readClaim(ok)).not.toBeNull()
    for (const bad of [
      null,
      [],
      'x',
      { ...ok, kind: 'anything' },
      { ...ok, file: '../secretos.txt' },
      { ...ok, file: 'C:\\temp\\a.csv' },
      { ...ok, file: '' },
      { ...ok, file: 'a'.repeat(200) },
      { ...ok, file: 'linea\nnueva.csv' },
      { ...ok, sha256: HASH.toUpperCase() },
      { ...ok, sha256: 'abc' },
      { ...ok, bytes: -1 },
      { ...ok, bytes: 1.5 },
      { ...ok, bytes: '10' },
      { ...ok, detail: 42 },
    ]) {
      expect(readClaim(bad)).toBeNull()
    }
  })

  test('the file name comes from Content-Disposition, plain or encoded, never with a path', () => {
    expect(fileNameFrom('attachment; filename="alerts-20261217-145501.csv"')).toBe('alerts-20261217-145501.csv')
    expect(fileNameFrom('attachment; filename=events.jsonl')).toBe('events.jsonl')
    expect(fileNameFrom("attachment; filename*=UTF-8''informe%20ejecutivo.md")).toBe('informe ejecutivo.md')
    expect(fileNameFrom('attachment; filename="../../etc/passwd"')).toBeNull()
    expect(fileNameFrom('inline')).toBeNull()
    expect(fileNameFrom(null)).toBeNull()
    expect(cleanFileName('  a.csv ')).toBe('a.csv')
  })

  test('a short hash keeps both ends', () => {
    expect(shortHash('0123456789abcdef'.repeat(4))).toBe('01234567…89abcdef')
    expect(shortHash('abc')).toBe('abc')
  })
})
