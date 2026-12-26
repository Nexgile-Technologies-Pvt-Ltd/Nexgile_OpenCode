import { describe, expect, test } from 'bun:test'
import type { TFunction } from 'i18next'
import type { CatalogRegistryStatus } from '@nexgile/shared/catalog/types'
import { registryStatusText } from '../registry-status-text'

const t = ((key: string, values?: object) => `${key.split('.').at(-1)}${values ? JSON.stringify(values) : ''}`) as unknown as TFunction
const registry: CatalogRegistryStatus = { id: 'a', name: 'A', builtin: false, managed: false, enabled: true, entryCount: 4 }

describe('the line under a registry (#1113)', () => {
  test('a file with one broken entry did load: it says how many entries it gave and which one is missing', () => {
    expect(registryStatusText({ ...registry, skipped: { count: 1, reasons: ['MCP server "broken" has no mcp block'] } }, t))
      .toBe('registryEntries{"count":4} · registrySkipped{"count":1,"reasons":"MCP server \\"broken\\" has no mcp block"}')
  })

  test('a file that did not load says why, also when a copy of it is used', () => {
    expect(registryStatusText({ ...registry, entryCount: 0, error: 'HTTP 403' }, t)).toBe('registryError{"error":"HTTP 403"}')
    expect(registryStatusText({ ...registry, error: 'HTTP 403', fromCache: true }, t)).toBe('registryCached{"error":"HTTP 403"}')
  })

  test('a host that the workspace\'s network refuses: the line says who can allow it, not what the proxy answered', () => {
    const failed = { ...registry, entryCount: 0, error: 'Proxy refused to open a tunnel: 403 Forbidden' }
    const refused = [{ name: 'registry.example.test', why: 'host' as const }]
    expect(registryStatusText(failed, t, refused)).toBe('registryRefused{"names":"A"} hostRefused{"host":"registry.example.test"}')
    expect(registryStatusText({ ...failed, fromCache: true }, t, refused)).toBe('registryCached{"error":"hostRefused{\\"host\\":\\"registry.example.test\\"}"}')
  })
})
