import { expect, test } from 'bun:test'
import type { LoadedSource } from '@nexgile/shared/sources'
import { sourceIsOn, toolsAvailable } from './source-activation'

const source = (slug: string, type: 'local' | 'mcp' | 'api') => ({ config: { slug, type } }) as Pick<LoadedSource, 'config'>

test('a folder is on without a server, and at once; an MCP server or an API only when its server was built (#1184)', () => {
  const built = { mcpServers: { linear: {} }, apiServers: { bank: {} } }
  expect(sourceIsOn(source('settlement-files', 'local'), { mcpServers: {}, apiServers: {} })).toBe(true)
  expect([source('linear', 'mcp'), source('bank', 'api'), source('jira', 'mcp'), source('ledger', 'api')].map(s => sourceIsOn(s, built))).toEqual([true, true, false, false])
  expect([source('settlement-files', 'local'), source('linear', 'mcp'), source('bank', 'api'), undefined].map(toolsAvailable)).toEqual(['immediate', 'next-turn', 'next-turn', 'next-turn'])
})
