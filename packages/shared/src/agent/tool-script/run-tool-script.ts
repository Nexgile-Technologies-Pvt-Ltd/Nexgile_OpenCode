/**
 * "Call MCP tools as code" (MCP-09): the `run_tool_script` tool.
 *
 * With the setting on, the model gets this one tool instead of every MCP tool. Its description
 * carries the connected MCP tools as TypeScript declarations, and the model writes a short
 * JavaScript script that calls several of them in one turn, feeds one result into the next and
 * returns only what it needs (the reference's tool-script feature, `run_tool_script`).
 *
 * The script runs in `@earendil-works/pi-codemode`: a QuickJS VM in a worker thread whose only
 * capability is calling the tools given to it; no files, processes, network, timers or
 * environment. Each nested call is checked like a direct call first (`checkCall`: hooks, the
 * permission mode and rules, an approval card when one is needed) and then goes through the
 * session's MCP pool. Both backends run it in the main process, where the pool lives.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  CodemodeSandbox,
  CodemodeSourceError,
  loadQuickJSWasm,
  parseCodemodeSource,
  renderDeclarations,
  type CodemodeResult,
  type CodemodeSandboxOptions,
  type CodemodeTool,
} from '@earendil-works/pi-codemode'
import type { McpClientPool } from '../../mcp/mcp-pool.ts'
import { RUN_TOOL_SCRIPT_TOOL_NAME } from './names.ts'

/** One tool a script can call: the MCP proxy name (`mcp__<slug>__<tool>`) and its schema. */
export interface ScriptTool {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

/** What a nested call's check decided. */
export type ScriptCallCheck =
  | { allowed: true; input: Record<string, unknown> }
  | { allowed: false; reason: string }

export interface ScriptCallResult {
  content: string
  isError: boolean
}

/** A nested call's outcome, for the result summary. */
export interface ScriptCallRecord {
  name: string
  status: 'ok' | 'error' | 'refused' | 'cancelled'
  durationMs: number
}

export interface RunToolScriptOptions {
  /** The model's `code` argument. */
  code: unknown
  /** The tools the script may call. */
  tools: readonly ScriptTool[]
  /** Run one call (the pool). */
  callTool: (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<ScriptCallResult>
  /** Check one call before it runs, as a direct call would be. Omitted: every call runs. */
  checkCall?: (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<ScriptCallCheck>
  /** The turn's signal: stopping the turn stops the script. */
  signal?: AbortSignal
  /** Deadline when the script sets none (default 5 minutes). */
  timeoutMs?: number
  /** Where the worker and wasm come from (default: `resolveCodemodeRuntime()`). */
  runtime?: Pick<CodemodeSandboxOptions, 'workerUrl' | 'wasm'>
}

export interface RunToolScriptResult extends ScriptCallResult {
  calls: ScriptCallRecord[]
}

/** Default deadline of a script, tool calls included. */
export const TOOL_SCRIPT_TIMEOUT_MS = 5 * 60_000

/** Default output budget in tokens (the script may set `max_output_tokens`). */
export const TOOL_SCRIPT_OUTPUT_TOKENS = 10_000

/** Characters per token for the output budget. */
const CHARS_PER_TOKEN = 4

/** Memory the VM may use. */
const TOOL_SCRIPT_MEMORY_BYTES = 256 * 1024 * 1024

const BASE_DESCRIPTION = `Run a confined orchestration script that can call the connected MCP tools listed below.

Use this when you need more than one MCP call to answer a question: call them, feed one result into the next, filter and aggregate in code, and return only the small value you actually need. One call to this tool replaces one round-trip per MCP call.`

const USAGE = `How scripts work:
- \`code\` is plain JavaScript, run as the body of an async function: use top-level \`await\` and end with \`return <value>\`. No imports, no TypeScript annotations.
- Call a tool as \`await tools.<name>({ ...arguments })\`. It resolves to the tool's result: the parsed value when the result is JSON, otherwise its text. A call that fails or is refused rejects with an Error carrying the reason; use try/catch or Promise.allSettled.
- Calls inside Promise.all run in parallel. Each call is checked like a direct call: one that needs approval asks the user first.
- \`text(value)\` and \`console.log(...)\` add to the output; \`ALL_TOOLS\` lists the tools.
- The script has no files, processes, network, timers or environment, only the tools. It stops after 5 minutes; a first line such as \`// @options: {"timeout_ms": 60000, "max_output_tokens": 2000}\` changes the limits.
- Only the output and the returned value reach you, so filter large results inside the script.`

/** The tools of the pool's connected MCP sources (API sources are left out). */
export function scriptToolsFromPool(pool: McpClientPool, allowSlug: (slug: string) => boolean = () => true): ScriptTool[] {
  const slugs = pool.getConnectedSlugs().filter(slug => pool.isMcpSource(slug) && allowSlug(slug))
  if (slugs.length === 0) return []
  return pool.getProxyToolDefs(slugs).map(def => ({
    name: def.name,
    description: def.description,
    inputSchema: def.inputSchema as Record<string, unknown>,
  }))
}

/** The `run_tool_script` description: what it does, how scripts work, and the tools' declarations. */
export function describeRunToolScript(tools: readonly ScriptTool[]): string {
  const catalog = tools.length > 0
    ? `Available tools:\n\`\`\`ts\n${renderDeclarations({ tools: tools.map(toDeclaration) })}\n\`\`\``
    : 'No MCP server is connected right now, so there is nothing to call.'
  return [BASE_DESCRIPTION, USAGE, catalog].join('\n\n')
}

/** The `run_tool_script` input schema (JSON Schema): one required `code` string. */
export const RUN_TOOL_SCRIPT_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    code: {
      type: 'string',
      description: 'The script body. Plain JavaScript only: no TypeScript annotations, no imports. End with `return <value>` to send a value back.',
    },
  },
  required: ['code'],
  additionalProperties: false,
} as const

function toDeclaration(tool: ScriptTool): CodemodeTool {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema ?? { type: 'object', properties: {} },
    execute: () => undefined,
  }
}

/**
 * The worker and wasm for a bundled main process: the build writes `codemode-worker.mjs` and
 * `quickjs.wasm` next to `main.cjs` (scripts/electron-build-main.ts). Elsewhere (tests, the
 * headless server from source) the package's own files are used.
 */
export function resolveCodemodeRuntime(dirs: readonly (string | undefined)[] = defaultRuntimeDirs()): Pick<CodemodeSandboxOptions, 'workerUrl' | 'wasm'> {
  for (const dir of dirs) {
    if (!dir) continue
    const worker = join(dir, 'codemode-worker.mjs')
    const wasm = join(dir, 'quickjs.wasm')
    if (existsSync(worker) && existsSync(wasm)) {
      return { workerUrl: pathToFileURL(worker), wasm: loadQuickJSWasm(wasm) }
    }
  }
  return {}
}

function defaultRuntimeDirs(): (string | undefined)[] {
  return [process.env.NEXGILE_CODEMODE_DIR, typeof __dirname === 'string' ? __dirname : undefined]
}

/** The text of a call result for the script: parsed JSON when the whole text is JSON. */
export function scriptValueOf(content: string): unknown {
  const trimmed = content.trim()
  if (trimmed && (trimmed[0] === '{' || trimmed[0] === '[')) {
    try {
      return JSON.parse(trimmed)
    } catch {
      // Not JSON after all: the text
    }
  }
  return content
}

/** Keep the start and the end of a text longer than `limit` characters. */
export function truncateMiddle(text: string, limit: number): string {
  if (text.length <= limit) return text
  const head = Math.floor(limit * 0.6)
  const tail = limit - head
  return `${text.slice(0, head)}\n… [${text.length - limit} characters left out] …\n${text.slice(text.length - tail)}`
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`
}

function stringify(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2) ?? String(value)
  } catch {
    return String(value)
  }
}

/** Run a script. Never throws: a failure is an error result with the script's partial output. */
export async function runToolScript(options: RunToolScriptOptions): Promise<RunToolScriptResult> {
  const started = Date.now()
  if (typeof options.code !== 'string' || !options.code.trim()) {
    return { content: 'run_tool_script needs `code`: the script body as a string.', isError: true, calls: [] }
  }

  let code: string
  let maxOutputTokens = TOOL_SCRIPT_OUTPUT_TOKENS
  let timeoutMs = options.timeoutMs ?? TOOL_SCRIPT_TIMEOUT_MS
  try {
    const parsed = parseCodemodeSource(options.code)
    code = parsed.code
    if (parsed.options.maxOutputTokens !== undefined) maxOutputTokens = parsed.options.maxOutputTokens
    if (parsed.options.timeoutMs !== undefined) timeoutMs = parsed.options.timeoutMs
  } catch (error) {
    const message = error instanceof CodemodeSourceError || error instanceof Error ? error.message : String(error)
    return { content: `Script not run: ${message}`, isError: true, calls: [] }
  }

  const calls: ScriptCallRecord[] = []
  // One check at a time, so approval cards come one after another, in call order
  let checking: Promise<unknown> = Promise.resolve()
  const checkInTurn = (name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ScriptCallCheck> => {
    const check = options.checkCall
    if (!check) return Promise.resolve({ allowed: true, input: args })
    const next = checking.then(() => check(name, args, signal))
    checking = next.catch(() => undefined)
    return next
  }

  const tools: CodemodeTool[] = options.tools.map(tool => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    execute: async (rawArgs, { signal }) => {
      const callStarted = Date.now()
      const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs as Record<string, unknown> : {}
      const record = (status: ScriptCallRecord['status']) => calls.push({ name: tool.name, status, durationMs: Date.now() - callStarted })
      let checked: ScriptCallCheck
      try {
        checked = await checkInTurn(tool.name, args, signal)
      } catch (error) {
        record('refused')
        throw new Error(`${tool.name} was not run: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (!checked.allowed) {
        record('refused')
        throw new Error(`${tool.name} was not run: ${checked.reason}`)
      }
      if (signal.aborted) {
        record('cancelled')
        throw new Error(`${tool.name} was cancelled`)
      }
      const result = await options.callTool(tool.name, checked.input, signal).catch((error: unknown) => ({
        content: error instanceof Error ? error.message : String(error),
        isError: true,
      }))
      if (result.isError) {
        record(signal.aborted ? 'cancelled' : 'error')
        throw new Error(result.content)
      }
      record('ok')
      return scriptValueOf(result.content)
    },
  }))

  let result: CodemodeResult
  let sandbox: CodemodeSandbox | null = null
  try {
    sandbox = new CodemodeSandbox({
      tools,
      timeoutMs,
      memoryLimitBytes: TOOL_SCRIPT_MEMORY_BYTES,
      ...(options.runtime ?? resolveCodemodeRuntime()),
    })
    result = await sandbox.execute(code, { signal: options.signal })
  } catch (error) {
    // The sandbox could not start (no worker or wasm where the build should have put them)
    result = { ok: false, error: { kind: 'sandbox', message: error instanceof Error ? error.message : String(error) }, output: [], calls: [] }
  } finally {
    await sandbox?.close().catch(() => {})
  }

  const content = formatScriptResult(result, calls, Date.now() - started, maxOutputTokens * CHARS_PER_TOKEN)
  return { content, isError: !result.ok, calls }
}

/** The text the model gets: status line, output, returned value, console lines and calls. */
export function formatScriptResult(
  result: CodemodeResult,
  calls: readonly ScriptCallRecord[],
  elapsedMs: number,
  outputLimit: number,
): string {
  const parts: string[] = []
  const callSummary = calls.length === 0
    ? 'no tool calls'
    : `${calls.length} tool call${calls.length === 1 ? '' : 's'}: ${calls.map(call => `${call.name} ${call.status}`).join(', ')}`
  parts.push(result.ok
    ? `Script completed in ${seconds(elapsedMs)} (${callSummary})`
    : `Script failed in ${seconds(elapsedMs)} (${callSummary})`)

  const texts: string[] = []
  const consoleLines: string[] = []
  let images = 0
  for (const item of result.output) {
    if (item.type === 'image') images++
    else if (item.console) consoleLines.push(item.text)
    else texts.push(item.text)
  }
  if (result.ok && result.value !== undefined) texts.push(stringify(result.value))

  let body = texts.join('\n')
  if (images > 0) body += `${body ? '\n' : ''}[${images} image${images === 1 ? '' : 's'} left out: run_tool_script returns text only]`
  if (consoleLines.length > 0) body += `${body ? '\n' : ''}<console_output>\n${consoleLines.join('\n')}\n</console_output>`
  if (body) parts.push(truncateMiddle(body, Math.max(1_000, outputLimit)))

  if (!result.ok) {
    const { error } = result
    const label = error.kind === 'timeout' ? 'Timed out' : error.kind === 'aborted' ? 'Stopped' : 'Script error'
    parts.push(`${label}: ${error.name && error.kind === 'script' ? `${error.name}: ` : ''}${error.message}`)
    if (calls.some(call => call.status === 'ok')) parts.push('Calls that finished before the failure were not undone.')
  }
  return parts.join('\n')
}

/** The tool name as the model sees it (re-exported for callers that only need this module). */
export { RUN_TOOL_SCRIPT_TOOL_NAME }
