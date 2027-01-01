/** USE-8: the tools for the company map at `/mcp`: what they take, what they answer, and what their descriptions cost each conversation. */
import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { estimateToolDefinitionTokens } from '../../shared/src/mcp-config/tool-settings.ts'
import { isMapMcpToolName, MAP_MCP_LIMITS as L, MAP_MCP_TOOL_NAMES, MAP_MCP_TOOLS, type MapMcpToolName } from '../src/company-map-mcp-tools.ts'
import { COWORK_MCP_TOOL_NAMES } from '../src/cowork-mcp-tools.ts'
import { SPECS_MCP_TOOL_NAMES } from '../src/mcp-tools.ts'
import { isMapOAuthScope, MAP_OAUTH_SCOPES } from '../src/schemas/oauth.ts'

const inputOf = (name: MapMcpToolName) => z.toJSONSchema(MAP_MCP_TOOLS[name].input, { io: 'input' }) as { properties: Record<string, unknown>; required?: string[] }
const takes = (name: MapMcpToolName, input: unknown) => MAP_MCP_TOOLS[name].input.safeParse(input).success
const WORD = { kind: 'word', content: { title: 'Backlog' }, from: 'the handbook' }

describe('the tools for the company map', () => {
  test('are five, with names that no other tool has, each with the one right that it takes', () => {
    expect(MAP_MCP_TOOL_NAMES).toEqual(['company_map_search', 'company_map_read', 'data_ask', 'data_explain', 'company_map_propose'])
    expect(MAP_MCP_TOOL_NAMES.filter((name) => ([...SPECS_MCP_TOOL_NAMES, ...COWORK_MCP_TOOL_NAMES] as readonly string[]).includes(name))).toEqual([])
    expect(Object.fromEntries(MAP_MCP_TOOL_NAMES.map((name) => [name, `${MAP_MCP_TOOLS[name].access} ${MAP_MCP_TOOLS[name].scope}`]))).toEqual({
      company_map_search: 'read company_map:read', company_map_read: 'read company_map:read', data_ask: 'read data:read', data_explain: 'read data:read', company_map_propose: 'write company_map:write',
    })
    expect(MAP_MCP_TOOL_NAMES.every((name) => isMapOAuthScope(MAP_MCP_TOOLS[name].scope))).toBe(true)
    expect([isMapMcpToolName('data_ask'), isMapMcpToolName('toString'), isMapMcpToolName('company_map_write')]).toEqual([true, false, false])
    // what a program in the name of a person chose numbers for stays a right of its own
    expect(MAP_OAUTH_SCOPES as readonly string[]).not.toContain('company_map:ask')
  })

  test('cost a conversation less than 1,500 tokens in all, even as they are written, before the server shortens them', () => {
    const tools = MAP_MCP_TOOL_NAMES.map((name) => {
      const { $schema: _, ...inputSchema } = inputOf(name) as Record<string, unknown>
      return { name, description: MAP_MCP_TOOLS[name].description, inputSchema }
    })
    expect(estimateToolDefinitionTokens(tools)).toBeLessThan(1_500)
  })

  test('none of them approves or writes what counts, and none takes a person, a token or an approval', () => {
    for (const name of MAP_MCP_TOOL_NAMES) {
      expect([name, /approve|write|delete|remove/.test(name)]).toEqual([name, false])
      expect(Object.keys(inputOf(name).properties).filter((key) => /user|person|token|approve|decision|role|readers/i.test(key))).toEqual([])
    }
    expect(MAP_MCP_TOOLS.company_map_propose.description).toContain('Nothing counts before another person approves it')
    for (const more of [{ decision: 'approve' }, { approve: true }, { state: 'approved' }]) expect([more, takes('company_map_propose', { proposals: [{ ...WORD, ...more }] })]).toEqual([more, false])
  })

  test('take what a program can know, and refuse the rest: an unknown name, nothing, too much, two lines, signs that turn the text around', () => {
    const id = crypto.randomUUID()
    for (const [name, input] of [
      ['company_map_search', { query: 'turnover' }], ['company_map_search', { query: 'Umsatz der Kunden', organisation: 'acme' }],
      ['company_map_read', { entries: ['number/turnover', 'thing/customer'] }],
      ['data_ask', { question: 'select 1\nfrom invoice' }], ['data_ask', { question: 'select 1', title: 'One', rows: L.rows, page: '50-abcdefghijklmnop', organisation: 'acme' }],
      ['data_explain', { question: id }], ['company_map_propose', { proposals: [WORD], requestId: 'abcd1234' }], ['company_map_propose', { proposals: [{ ...WORD, entry: 'word/backlog' }] }],
    ] as const) expect([name, input, takes(name, input)]).toEqual([name, input, true])
    for (const [name, input] of [
      ['company_map_search', {}], ['company_map_search', { query: '  ' }], ['company_map_search', { query: 'a\nb' }], ['company_map_search', { query: 'a\u202Eb' }], ['company_map_search', { query: 'x'.repeat(501) }], ['company_map_search', { query: 'x', organisation: '../x' }],
      ['company_map_read', { entries: [] }], ['company_map_read', { entries: ['turnover'] }], ['company_map_read', { entries: ['number/a b'] }], ['company_map_read', { entries: ['number/a/b'] }], ['company_map_read', { entries: Array.from({ length: L.read + 1 }, (_, at) => `word/w${at}`) }],
      ['data_ask', {}], ['data_ask', { question: 'select 1', rows: 0 }], ['data_ask', { question: 'select 1', rows: L.rows + 1 }], ['data_ask', { question: 'select 1', connection: 'crm' }], ['data_ask', { question: `select '\u202E'` }], ['data_ask', { question: 'x'.repeat(100_001) }],
      ['data_explain', { question: 'the last one' }], ['company_map_propose', { proposals: [] }], ['company_map_propose', { proposals: [{ kind: 'word', content: {}, from: 'x' }] }], ['company_map_propose', { proposals: [{ kind: 'word', content: { title: 'x' } }] }],
      ['company_map_propose', { proposals: [{ ...WORD, kind: 'policy' }] }], ['company_map_propose', { proposals: [WORD], requestId: 'short' }], ['company_map_propose', { proposals: Array.from({ length: L.proposals + 1 }, () => WORD) }],
    ] as const) expect([name, JSON.stringify(input).slice(0, 60), takes(name, input)]).toEqual([name, JSON.stringify(input).slice(0, 60), false])
  })

  test('answer strictly: a field that the contract does not know is a mistake of ours', () => {
    for (const name of MAP_MCP_TOOL_NAMES) {
      const { additionalProperties } = z.toJSONSchema(MAP_MCP_TOOLS[name].output, { io: 'output' }) as { additionalProperties?: unknown }
      expect([name, additionalProperties]).toEqual([name, false])
    }
  })

  test('the rows of a page are the most that the contract lets through, and a caller hears of its question before a program gives up', () => {
    expect([L.rows, L.rowsUsually <= L.rows, L.tellSeconds < 60, L.askSeconds]).toEqual([200, true, true, 300])
  })
})
