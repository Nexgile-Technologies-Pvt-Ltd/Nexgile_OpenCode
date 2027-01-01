/** DOR-3: the tools for threads of Cowork at `/mcp`: what they take, what they answer, and what their descriptions cost each conversation. */
import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { estimateToolDefinitionTokens } from '../../shared/src/mcp-config/tool-settings.ts'
import { COWORK_MCP_LIMITS, COWORK_MCP_TOOL_NAMES, COWORK_MCP_TOOLS, isCoworkMcpToolName, type CoworkMcpToolName } from '../src/cowork-mcp-tools.ts'
import { SPECS_MCP_TOOL_NAMES } from '../src/mcp-tools.ts'
import { COWORK_THREAD_LIMITS as L } from '../src/schemas/cowork-threads.ts'

const inputOf = (name: CoworkMcpToolName) => z.toJSONSchema(COWORK_MCP_TOOLS[name].input, { io: 'input' }) as { properties: Record<string, unknown>; required?: string[]; additionalProperties?: unknown }
const takes = (name: CoworkMcpToolName, input: unknown) => COWORK_MCP_TOOLS[name].input.safeParse(input).success

describe('the tools for threads of Cowork', () => {
  test('are six, with names that no tool of Specs has, and each says whether it changes something', () => {
    expect(COWORK_MCP_TOOL_NAMES).toEqual(['list_code_workspaces', 'start_code_thread', 'get_code_thread', 'send_to_code_thread', 'stop_code_thread', 'read_code_thread_changes'])
    expect(COWORK_MCP_TOOL_NAMES.filter((name) => (SPECS_MCP_TOOL_NAMES as readonly string[]).includes(name))).toEqual([])
    expect(COWORK_MCP_TOOL_NAMES.filter((name) => COWORK_MCP_TOOLS[name].access === 'write')).toEqual(['start_code_thread', 'send_to_code_thread', 'stop_code_thread'])
    expect([isCoworkMcpToolName('get_code_thread'), isCoworkMcpToolName('toString'), isCoworkMcpToolName('add_comment')]).toEqual([true, false, false])
  })

  test('cost a conversation less than 1,500 tokens in all, even as they are written, before the server shortens them', () => {
    const tools = COWORK_MCP_TOOL_NAMES.map((name) => {
      const { $schema: _, ...inputSchema } = inputOf(name) as Record<string, unknown>
      return { name, description: COWORK_MCP_TOOLS[name].description, inputSchema }
    })
    expect(estimateToolDefinitionTokens(tools)).toBeLessThan(1_500)
  })

  test('none of them approves, merges, or raises a limit, and none takes a user, a token or a mode that asks nobody', () => {
    for (const name of COWORK_MCP_TOOL_NAMES) {
      expect([name, /approve|merge|budget_/.test(name)]).toEqual([name, false])
      expect(Object.keys(inputOf(name).properties).filter((key) => /user|person|token|approve|merge|level|thread_?id/i.test(key))).toEqual([])
    }
    for (const permissionMode of ['allow-all', 'auto', 'execute', '']) expect([permissionMode, takes('start_code_thread', { task: 'x', permissionMode })]).toEqual([permissionMode, false])
  })

  test('take what a program can know, and refuse the rest: an unknown name, nothing, too much, two lines, signs that turn the text around', () => {
    for (const [name, input] of [
      ['list_code_workspaces', {}], ['list_code_workspaces', { organisation: 'acme' }],
      ['start_code_thread', { task: 'Round up' }], ['start_code_thread', { task: 'Round up\nin all currencies', repository: 'acme/shop', workspace: 'Shop', title: 'Rounding', context: 'log', baseBranch: 'main', permissionMode: 'safe', openPullRequest: false, budgetUsd: 0.5, organisation: 'acme', requestId: 'abcd-1234' }],
      ['get_code_thread', {}], ['get_code_thread', { thread: 'build', waitSeconds: 50, version: 1 }],
      ['send_to_code_thread', { thread: 'build', text: 'Yes', isAnswer: true }], ['stop_code_thread', { thread: 'build' }], ['read_code_thread_changes', { thread: 'https://app.nexgile.test/x' }],
    ] as const) expect([name, input, takes(name, input)]).toEqual([name, input, true])
    for (const [name, input] of [
      ['list_code_workspaces', { org: 'acme' }], ['list_code_workspaces', { organisation: '../x' }],
      ['start_code_thread', {}], ['start_code_thread', { task: '   ' }], ['start_code_thread', { task: 'x'.repeat(L.task + 1) }], ['start_code_thread', { task: 'x', title: 'a\nb' }], ['start_code_thread', { task: 'x', title: `a\u202Eb` }],
      ['start_code_thread', { task: 'x', repository: 'x'.repeat(301) }], ['start_code_thread', { task: 'x', budgetUsd: 0 }], ['start_code_thread', { task: 'x', budgetUsd: -1 }], ['start_code_thread', { task: 'x', requestId: 'short' }], ['start_code_thread', { task: 'x', requestId: 'with spaces in it' }],
      ['get_code_thread', { waitSeconds: COWORK_MCP_LIMITS.wait + 1 }], ['get_code_thread', { version: 0 }], ['get_code_thread', { thread: '' }],
      ['send_to_code_thread', { thread: 'build' }], ['send_to_code_thread', { text: 'Yes' }], ['send_to_code_thread', { thread: 'build', text: 'x'.repeat(L.message + 1) }],
      ['stop_code_thread', {}], ['read_code_thread_changes', { thread: 'x'.repeat(501) }],
    ] as const) expect([name, JSON.stringify(input).slice(0, 60), takes(name, input)]).toEqual([name, JSON.stringify(input).slice(0, 60), false])
  })

  test('answer strictly: a field that the contract does not know is a mistake of ours', () => {
    for (const name of COWORK_MCP_TOOL_NAMES) {
      const { additionalProperties } = z.toJSONSchema(COWORK_MCP_TOOLS[name].output, { io: 'output' }) as { additionalProperties?: unknown }
      expect([name, additionalProperties]).toEqual([name, false])
    }
  })

  test('wait shorter than the 60 seconds after which programs give up', () => {
    expect(COWORK_MCP_LIMITS.wait).toBeLessThan(60)
  })
})
