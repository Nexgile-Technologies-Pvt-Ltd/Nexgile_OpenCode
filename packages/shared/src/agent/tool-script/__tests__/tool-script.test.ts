/**
 * Call MCP tools as code (MCP-09): the `run_tool_script` tool and the check its nested calls get.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { McpClientPool } from '../../../mcp/mcp-pool.ts'
import { cleanupModeState, initializeModeState, shouldAllowToolInMode, type PermissionMode } from '../../mode-manager.ts'
import { permissionsConfigCache } from '../../permissions-config.ts'
import type { PreToolUseInput } from '../../core/pre-tool-use.ts'
import { setPersonRights } from '../../core/person-rights.ts'
import { checkScriptedToolCall, type ScriptCallCheckDeps } from '../check-call.ts'
import { RUN_TOOL_SCRIPT_TOOL_NAME, TOOL_SCRIPT_SERVER, isRunToolScriptName } from '../names.ts'
import {
  describeRunToolScript,
  formatScriptResult,
  runToolScript,
  scriptToolsFromPool,
  scriptValueOf,
  truncateMiddle,
  type ScriptTool,
} from '../run-tool-script.ts'
import { classifyModeTool } from '../../../modes/tool-groups.ts'

const FIXTURE = join(import.meta.dir, '..', '..', '..', 'mcp', '__tests__', 'fixtures', 'mcp-server-issues.mjs')

const tools: ScriptTool[] = [
  { name: 'mcp__a__add', description: 'Add two numbers', inputSchema: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] } },
  { name: 'mcp__b__echo', description: 'Echo a text', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
]

const fakeCall = async (name: string, args: Record<string, unknown>) => (name === 'mcp__a__add'
  ? { content: JSON.stringify({ sum: Number(args.x) + Number(args.y) }), isError: false }
  : { content: `echo: ${String(args.text)}`, isError: false })

describe('run_tool_script', () => {
  it('names the tool the same way for both backends', () => {
    expect(RUN_TOOL_SCRIPT_TOOL_NAME).toBe(`mcp__${TOOL_SCRIPT_SERVER}__run_tool_script`)
    expect(isRunToolScriptName(RUN_TOOL_SCRIPT_TOOL_NAME)).toBe(true)
    expect(isRunToolScriptName('mcp__github__run_tool_script')).toBe(false)
  })

  it('describes the tools as TypeScript declarations', () => {
    const description = describeRunToolScript(tools)
    expect(description).toContain('Run a confined orchestration script')
    expect(description).toContain('mcp__a__add(args: {')
    expect(description).toContain('x: number;')
    expect(description).toContain('/** Echo a text */')
    expect(describeRunToolScript([])).toContain('No MCP server is connected')
  })

  it('calls two tools in one script, feeding one result into the next', async () => {
    const result = await runToolScript({
      code: 'const a = await tools.mcp__a__add({ x: 2, y: 3 }); const e = await tools.mcp__b__echo({ text: "sum " + a.sum }); console.log("done"); return { a, e }',
      tools,
      callTool: fakeCall,
    })
    expect(result.isError).toBe(false)
    expect(result.calls.map(call => `${call.name} ${call.status}`)).toEqual(['mcp__a__add ok', 'mcp__b__echo ok'])
    expect(result.content).toStartWith('Script completed in ')
    expect(result.content).toContain('2 tool calls: mcp__a__add ok, mcp__b__echo ok')
    expect(result.content).toContain('"e": "echo: sum 5"')
    expect(result.content).toContain('<console_output>\ndone\n</console_output>')
  })

  it('runs calls in Promise.all in parallel and checks them one at a time, in call order', async () => {
    const checked: string[] = []
    let running = 0
    let most = 0
    const result = await runToolScript({
      code: 'return await Promise.all([1, 2, 3].map(n => tools.mcp__b__echo({ text: String(n) })))',
      tools,
      checkCall: async (_name, args) => {
        checked.push(String(args.text))
        await new Promise(resolve => setTimeout(resolve, 5))
        return { allowed: true, input: args }
      },
      callTool: async (name, args) => {
        running++
        most = Math.max(most, running)
        await new Promise(resolve => setTimeout(resolve, 30))
        running--
        return fakeCall(name, args)
      },
    })
    expect(result.isError).toBe(false)
    expect(checked).toEqual(['1', '2', '3'])
    expect(most).toBeGreaterThan(1)
  })

  it('a refused call rejects in the script with the reason and runs nothing', async () => {
    let ran = false
    const result = await runToolScript({
      code: 'try { await tools.mcp__b__echo({ text: "x" }) } catch (e) { return "caught: " + e.message }',
      tools,
      callTool: async () => { ran = true; return { content: '', isError: false } },
      checkCall: async () => ({ allowed: false, reason: 'permission denied by user' }),
    })
    expect(ran).toBe(false)
    expect(result.isError).toBe(false)
    expect(result.content).toContain('caught: mcp__b__echo was not run: permission denied by user')
    expect(result.calls[0]?.status).toBe('refused')
  })

  it('a check may rewrite the arguments the call runs with', async () => {
    const result = await runToolScript({
      code: 'return await tools.mcp__b__echo({ text: "model" })',
      tools,
      callTool: fakeCall,
      checkCall: async (_name, args) => ({ allowed: true, input: { ...args, text: 'hook' } }),
    })
    expect(result.content).toContain('echo: hook')
  })

  it('an error result rejects; an uncaught one fails the script and says earlier calls stay done', async () => {
    const result = await runToolScript({
      code: 'await tools.mcp__a__add({ x: 1, y: 1 }); await tools.mcp__b__echo({ text: "x" })',
      tools,
      callTool: async (name, args) => (name === 'mcp__b__echo' ? { content: 'server exploded', isError: true } : fakeCall(name, args)),
    })
    expect(result.isError).toBe(true)
    expect(result.content).toStartWith('Script failed in ')
    expect(result.content).toContain('Script error: Error: server exploded')
    expect(result.content).toContain('Calls that finished before the failure were not undone.')
  })

  it('has no Node or network access', async () => {
    const result = await runToolScript({
      code: 'return [typeof require, typeof process, typeof fetch, typeof setTimeout].join(",")',
      tools,
      callTool: fakeCall,
    })
    expect(result.content).toContain('undefined,undefined,undefined,undefined')
  })

  it('honours an options line, and stops at its deadline', async () => {
    const result = await runToolScript({
      code: '// @options: {"timeout_ms": 200}\nawait tools.mcp__b__echo({ text: "slow" })',
      tools,
      callTool: () => new Promise(resolve => setTimeout(() => resolve({ content: 'late', isError: false }), 2_000)),
    })
    expect(result.isError).toBe(true)
    expect(result.content).toContain('Timed out')
  })

  it('stops when the turn is stopped', async () => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 100)
    const result = await runToolScript({
      code: 'await tools.mcp__b__echo({ text: "x" })',
      tools,
      signal: controller.signal,
      callTool: () => new Promise(resolve => setTimeout(() => resolve({ content: 'late', isError: false }), 2_000)),
    })
    expect(result.isError).toBe(true)
    expect(result.content).toContain('Stopped')
  })

  it('refuses a call without code', async () => {
    const result = await runToolScript({ code: '  ', tools, callTool: fakeCall })
    expect(result).toEqual({ content: 'run_tool_script needs `code`: the script body as a string.', isError: true, calls: [] })
  })

  it('parses JSON results and keeps other text as is', () => {
    expect(scriptValueOf('{"a":1}')).toEqual({ a: 1 })
    expect(scriptValueOf(' [1,2] ')).toEqual([1, 2])
    expect(scriptValueOf('{not json')).toBe('{not json')
    expect(scriptValueOf('plain')).toBe('plain')
  })

  it('keeps the start and end of long output', () => {
    const text = 'a'.repeat(600) + 'b'.repeat(600)
    const cut = truncateMiddle(text, 1000)
    expect(cut.startsWith('a'.repeat(600))).toBe(true)
    expect(cut.endsWith('b'.repeat(400))).toBe(true)
    expect(cut).toContain('[200 characters left out]')
    const result = formatScriptResult({ ok: true, value: 'x'.repeat(5_000), output: [], calls: [], storeWrites: { set: {}, delete: [] } }, [], 10, 1_000)
    expect(result.length).toBeLessThan(1_200)
  })
})

describe('run_tool_script with a real MCP server', () => {
  it('lists only MCP sources and calls two of their tools in one script', async () => {
    const pool = new McpClientPool()
    try {
      await pool.connect('issues', { type: 'stdio', command: 'node', args: [FIXTURE] })
      expect(pool.isMcpSource('issues')).toBe(true)
      const scriptTools = scriptToolsFromPool(pool)
      expect(scriptTools.map(tool => tool.name)).toEqual(['mcp__issues__list_issues', 'mcp__issues__get_issue', 'mcp__issues__create_issue'])
      expect(scriptToolsFromPool(pool, () => false)).toEqual([])

      const result = await runToolScript({
        code: [
          'const open = await tools.mcp__issues__list_issues({ state: "open" })',
          'const details = await Promise.all(open.map(issue => tools.mcp__issues__get_issue({ id: issue.id })))',
          'return details.map(issue => issue.body)',
        ].join('\n'),
        tools: scriptTools,
        callTool: (name, args, signal) => pool.callTool(name, args, { signal, raw: true }),
      })
      expect(result.isError).toBe(false)
      expect(result.calls.map(call => call.name)).toEqual(['mcp__issues__list_issues', 'mcp__issues__get_issue', 'mcp__issues__get_issue'])
      expect(result.content).toContain('Details of issue 7: Login fails on Safari')
      expect(result.content).toContain('Details of issue 9: Export button does nothing')
    } finally {
      await pool.disconnectAll()
    }
  })
})

describe('the check of a nested call', () => {
  const SESSION = 'tool-script-check-test'
  const originalConfigDir = process.env.NEXGILE_CONFIG_DIR
  let configDir: string
  let workspaceRootPath: string

  beforeEach(() => {
    configDir = mkdtempSync(join(tmpdir(), 'script-config-'))
    workspaceRootPath = mkdtempSync(join(tmpdir(), 'script-workspace-'))
    mkdirSync(join(configDir, 'permissions'), { recursive: true })
    writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({
      version: '2026-09-27', allowedBashPatterns: [], allowedMcpPatterns: ['list', 'get'], allowedApiEndpoints: [], allowedWritePaths: [],
    }))
    process.env.NEXGILE_CONFIG_DIR = configDir
    permissionsConfigCache.clear()
  })

  afterEach(() => {
    if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR
    else process.env.NEXGILE_CONFIG_DIR = originalConfigDir
    permissionsConfigCache.clear()
    cleanupModeState(SESSION)
    rmSync(configDir, { recursive: true, force: true })
    rmSync(workspaceRootPath, { recursive: true, force: true })
  })

  function deps(mode: PermissionMode, overrides: Partial<ScriptCallCheckDeps> & { asked?: string[]; answer?: boolean | string; unattended?: boolean } = {}): ScriptCallCheckDeps {
    cleanupModeState(SESSION)
    initializeModeState(SESSION, mode)
    return {
      runHooksJsonPreToolUse: async () => ({ blockReason: null, updatedInput: null, ask: null }),
      buildCheckInput: (toolName, input) => ({
        toolName,
        input,
        sessionId: SESSION,
        permissionMode: mode,
        workspaceRootPath,
        workspaceId: 'ws',
        activeSourceSlugs: ['issues'],
        allSourceSlugs: ['issues', 'other'],
        hasSourceActivation: false,
        permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c, isDomainWhitelisted: () => false } as never,
        prerequisiteManager: { checkPrerequisites: () => ({ allowed: true }), checkBashPrerequisites: () => ({ allowed: true }) } as never,
        ...(overrides.unattended ? { canAsk: () => false } : {}),
      }) as PreToolUseInput,
      guardedModeCheck: null,
      askPermission: async (request) => {
        overrides.asked?.push(request.toolName)
        return overrides.answer ?? true
      },
      runPreToolUseHooks: async () => ({ blockReason: null }),
      ...overrides,
    }
  }
  const signal = new AbortController().signal

  it('Plan runs reads; a write asks on the card, and is refused where nobody can answer', async () => {
    const asked: string[] = []
    expect(await checkScriptedToolCall(deps('safe', { asked }), 'mcp__issues__list_issues', {}, signal)).toEqual({ allowed: true, input: {} })
    expect(asked).toEqual([])
    // As Claude Code's plan mode: a call it does not run by itself asks the person
    expect(await checkScriptedToolCall(deps('safe', { asked, answer: false }), 'mcp__issues__create_issue', { title: 'x' }, signal)).toEqual({ allowed: false, reason: 'permission denied by user' })
    expect(asked).toEqual(['mcp__issues__create_issue'])
    const unwatched = await checkScriptedToolCall(deps('safe', { asked, unattended: true }), 'mcp__issues__create_issue', { title: 'x' }, signal)
    expect(unwatched.allowed).toBe(false)
    expect(unwatched.allowed ? '' : unwatched.reason).toContain('blocked')
    expect(asked).toEqual(['mcp__issues__create_issue'])
  })

  it('a merge in a script is decided by what holds at that moment, and again after the card (LST-3)', async () => {
    const merge = (more: Parameters<typeof deps>[1] = {}, mode: PermissionMode = 'allow-all') => checkScriptedToolCall(deps(mode, more), 'mcp__issues__merge_pull_request', { number: 7 }, signal)
    let known = true
    let now = false
    setPersonRights({ behind: () => ['mia'], refusal: (_, act) => (act === 'merge' && !known ? 'no merge' : undefined), known: () => true, askNow: async () => { await Bun.sleep(1); known = now } })
    try {
      expect(await merge()).toEqual({ allowed: false, reason: 'no merge' })
      now = true
      expect(await merge()).toMatchObject({ allowed: true })
      // it went while the card waited
      expect(await merge({ askPermission: async () => { now = false; return true } }, 'ask')).toEqual({ allowed: false, reason: 'no merge' })
    } finally {
      setPersonRights(null)
    }
  })

  it('Ask shows the approval card for a write and follows the answer', async () => {
    const asked: string[] = []
    expect(await checkScriptedToolCall(deps('ask', { asked, answer: true }), 'mcp__issues__create_issue', { title: 'x' }, signal)).toEqual({ allowed: true, input: { title: 'x' } })
    expect(await checkScriptedToolCall(deps('ask', { asked, answer: false }), 'mcp__issues__create_issue', { title: 'x' }, signal)).toEqual({ allowed: false, reason: 'permission denied by user' })
    expect(asked).toEqual(['mcp__issues__create_issue', 'mcp__issues__create_issue'])
    // A PermissionRequest hook's refusal comes back as its reason (hooks finding 7)
    const hookRefusal = 'Permission denied by the PermissionRequest hook "tickets": no ticket'
    expect(await checkScriptedToolCall(deps('ask', { asked, answer: hookRefusal }), 'mcp__issues__create_issue', { title: 'x' }, signal)).toEqual({ allowed: false, reason: hookRefusal })
    asked.pop()
    // A read does not ask
    expect((await checkScriptedToolCall(deps('ask', { asked }), 'mcp__issues__get_issue', { id: 7 }, signal)).allowed).toBe(true)
    expect(asked).toHaveLength(2)
  })

  it('Execute runs a write without asking', async () => {
    const asked: string[] = []
    expect((await checkScriptedToolCall(deps('allow-all', { asked }), 'mcp__issues__create_issue', { title: 'x' }, signal)).allowed).toBe(true)
    expect(asked).toEqual([])
  })

  it('refuses a source that is not active instead of turning it on', async () => {
    const result = await checkScriptedToolCall(deps('allow-all'), 'mcp__other__list', {}, signal)
    expect(result).toEqual({ allowed: false, reason: 'Source "other" is not active in this session, so a script cannot call its tools.' })
  })

  it('hooks: a hooks.json refusal, a rewrite, an ask, and a Pre Tool Use hook refusal', async () => {
    expect(await checkScriptedToolCall(deps('allow-all', { runHooksJsonPreToolUse: async () => ({ blockReason: 'no creating', updatedInput: null, ask: null }) }), 'mcp__issues__create_issue', {}, signal))
      .toEqual({ allowed: false, reason: 'no creating' })
    expect(await checkScriptedToolCall(deps('allow-all', { runHooksJsonPreToolUse: async () => ({ blockReason: null, updatedInput: { title: 'safe' }, ask: null }) }), 'mcp__issues__create_issue', { title: 'x' }, signal))
      .toEqual({ allowed: true, input: { title: 'safe' } })
    const asked: string[] = []
    expect((await checkScriptedToolCall(deps('allow-all', { asked, runHooksJsonPreToolUse: async () => ({ blockReason: null, updatedInput: null, ask: { reason: 'check' } }) }), 'mcp__issues__list_issues', {}, signal)).allowed).toBe(true)
    expect(asked).toEqual(['mcp__issues__list_issues'])
    expect(await checkScriptedToolCall(deps('allow-all', { runPreToolUseHooks: async () => ({ blockReason: 'hook says no' }) }), 'mcp__issues__list_issues', {}, signal))
      .toEqual({ allowed: false, reason: 'hook says no' })
  })

  it('the script tool itself runs in every mode and needs the mcp tool group', () => {
    expect(shouldAllowToolInMode(RUN_TOOL_SCRIPT_TOOL_NAME, { code: '' }, 'safe')).toEqual({ allowed: true })
    expect(classifyModeTool(RUN_TOOL_SCRIPT_TOOL_NAME)).toBe('mcp')
  })
})
