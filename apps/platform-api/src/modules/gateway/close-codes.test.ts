import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { GATEWAY_CLOSE_CODES } from '@nexgile/platform-client'
import { CLOSE } from './close-codes.ts'

const camel = (key: string) => key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())

describe('close codes', () => {
  test("every name is the platform-client table's key for that code, and every code of the table has a name", () => {
    const table = GATEWAY_CLOSE_CODES as Record<number, { key: string }>
    for (const [name, code] of Object.entries(CLOSE)) expect(camel(table[code]!.key)).toBe(name)
    expect(Object.values(CLOSE).map(Number).sort()).toEqual(Object.keys(GATEWAY_CLOSE_CODES).map(Number).sort())
  })

  test('the gateway modules close only with named codes, never a bare 41xx number', () => {
    const dir = new URL('./', import.meta.url)
    for (const file of ['relay.ts', 'handshake.ts', 'limits.ts', 'upstream.ts', 'connection.ts', 'index.ts', 'registry.ts']) {
      let source: string
      try {
        source = readFileSync(new URL(file, dir), 'utf8')
      } catch {
        continue
      }
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
      expect({ file, bare: code.match(/\b41\d\d\b/g) ?? [] }).toEqual({ file, bare: [] })
    }
  })

  test('docs/cloud/runner-gateway.md lists the same codes and names', () => {
    const doc = readFileSync(new URL('../../../../../docs/cloud/runner-gateway.md', import.meta.url), 'utf8')
    const rows = [...doc.matchAll(/^\|\s*(41\d\d)\s*\|\s*`([a-z_]+)`\s*\|/gm)].map((m) => [Number(m[1]), m[2]])
    expect(rows).toEqual(Object.entries(GATEWAY_CLOSE_CODES).map(([code, v]) => [Number(code), v.key]))
  })
})
