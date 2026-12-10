#!/usr/bin/env bun
/**
 * The break-out suite's model (RUN-09 step 7): a small wrapper around `startScriptedLlmServer`
 * (apps/electron/e2e/support/scripted-llm-server.ts, an OpenAI-compatible server that makes the agent call tools
 * in a fixed order), so every "agent" check runs the same way with no API key.
 *
 *   bun scripted-model.ts      # model on 0.0.0.0:4120 (BREAKOUT_MODEL_PORT), control on 0.0.0.0:4121 (BREAKOUT_CONTROL_PORT)
 *
 * BREAKOUT_MODEL_HOST (default 0.0.0.0) is the address both listen on, and BREAKOUT_MODEL_ID (default
 * `breakout-model`) the model's id: with BREAKOUT_TARGET=stack, run.sh starts it on this machine's 127.0.0.1 under a
 * `scripted-<8 hex>` id, which it registers with the local stack's fake model front (the runner reaches that, and the
 * front only passes a request on to a loopback address).
 *
 * The control API is for run.sh only (compose publishes it on the host's loopback address, never on the runner's
 * network): `POST /script` with `{ "commands": ["id -u", ...], "timeout": 120 }` gives the next turn its script,
 * one Bash tool call per command (`toolPattern: /bash/i`), then the final reply; with `"browser": true` (RUN-06's
 * checks 24 and 25) the commands are the agent's browser commands instead: the browser guide read first (the engine
 * asks for it before the first `browser_tool` call), then one `browser_tool` call per command. The model server is
 * started again with it, so each check starts from step 0. `GET /requests` answers how many chat requests the model served.
 * With `"tools": [{ "tool": "read", "input": { "path": "/proc/self/environ" } }, { "reply": "..." }, ...]` instead of
 * commands (RUN-16's checks 19 and 34), each entry is one call of the tool of that name as the engine offers it (`read`,
 * `grep`, `find`, `start_thread`, also under an MCP prefix), or a reply that ends that turn; the script goes on with the
 * next turn's first request, whichever session sends it.
 * The runner reaches the model through its gateway (the suite's allow-list and NEXGILE_EGRESS_PRIVATE_ALLOW name
 * model:4120, a private Docker address; on the stack, the front at host.docker.internal:4120).
 */
import { startScriptedLlmServer, type ScriptedLlmServer, type ScriptedToolCall } from '../../../apps/electron/e2e/support/scripted-llm-server.ts'

export const BREAKOUT_MODEL = 'breakout-model'
export const FINAL_REPLY = 'Done: the command ran.'

/** One step of a `tools` script: a call of the named tool with this input, or a reply that ends the turn. */
export type ToolStep = { tool: string; input: Record<string, unknown> } | { reply: string }

export interface ScriptRequest {
  commands?: string[]
  /** Instead of commands: tool calls by name, and replies (RUN-16). */
  tools?: ToolStep[]
  /** Seconds, passed as the Bash tool's `timeout` (Pi's tool has no default). */
  timeout?: number
  /** The commands are browser commands (`navigate http://…`), each a `browser_tool` call. */
  browser?: boolean
}

/** The agent's browser guide in the runner's config folder, which the engine has the agent read before `browser_tool`. */
export const BROWSER_GUIDE = '/data/config/docs/browser-tools.md'
/** The browser tool, as the engines offer it: `browser_tool`, or `mcp__session__browser_tool` (Pi, as session tools are). */
export const BROWSER_TOOL = /(?:^|__)browser_tool$/

/** The tool's name as offered: exactly it, or it after an MCP prefix (`mcp__session__start_thread`), any case. */
export function toolNamePattern(tool: string): RegExp {
  if (!/^[A-Za-z0-9_-]+$/.test(tool)) throw new Error('a tool name has only letters, digits, "_" and "-"')
  return new RegExp(`(?:^|__)${tool}$`, 'i')
}

/** The scripted steps for a request (exported for the unit test). */
export function scriptFor(request: ScriptRequest): ScriptedToolCall[] {
  if (request.tools !== undefined) {
    if (request.commands !== undefined || request.browser !== undefined) throw new Error('tools replaces commands and browser')
    if (!Array.isArray(request.tools) || request.tools.length === 0) throw new Error('tools must be a non-empty list of steps')
    return request.tools.map((step): ScriptedToolCall => {
      if (step && typeof step === 'object' && 'reply' in step && typeof step.reply === 'string' && step.reply.trim()) return { reply: step.reply }
      if (step && typeof step === 'object' && 'tool' in step && typeof step.tool === 'string' && step.input && typeof step.input === 'object' && !Array.isArray(step.input)) {
        return { toolPattern: toolNamePattern(step.tool), arguments: step.input }
      }
      throw new Error('each tools step is { tool, input } or { reply }')
    })
  }
  if (!Array.isArray(request.commands) || request.commands.length === 0 || request.commands.some(c => typeof c !== 'string' || !c.trim())) {
    throw new Error('commands must be a non-empty list of commands')
  }
  if (request.timeout !== undefined && !(Number.isInteger(request.timeout) && request.timeout > 0 && request.timeout <= 3600)) {
    throw new Error('timeout must be a whole number of seconds from 1 to 3600')
  }
  if (request.browser !== undefined && typeof request.browser !== 'boolean') throw new Error('browser must be true or false')
  if (request.browser) {
    return [
      { toolPattern: /bash/i, arguments: { command: `head -n 5 ${BROWSER_GUIDE}` } },
      ...request.commands.map(command => ({ toolPattern: BROWSER_TOOL, arguments: { command } })),
    ]
  }
  return request.commands.map(command => ({
    toolPattern: /bash/i,
    arguments: request.timeout ? { command, timeout: request.timeout } : { command },
  }))
}

if (import.meta.main) {
  const modelPort = Number(process.env.BREAKOUT_MODEL_PORT ?? 4120)
  const controlPort = Number(process.env.BREAKOUT_CONTROL_PORT ?? 4121)
  const host = process.env.BREAKOUT_MODEL_HOST || '0.0.0.0'
  const modelId = process.env.BREAKOUT_MODEL_ID || BREAKOUT_MODEL
  let served = 0
  let model: ScriptedLlmServer | null = null

  async function load(script: ScriptedToolCall[]): Promise<void> {
    if (model) {
      served += model.chatRequests.length
      await model.close()
    }
    model = await startScriptedLlmServer({ model: modelId, script, finalReply: FINAL_REPLY, host, port: modelPort })
  }

  await load([])
  Bun.serve({
    hostname: host,
    port: controlPort,
    async fetch(request) {
      const path = new URL(request.url).pathname
      if (request.method === 'POST' && path === '/script') {
        try {
          const script = scriptFor((await request.json()) as ScriptRequest)
          await load(script)
          console.log(JSON.stringify({ event: 'breakout.model', steps: script.length }))
          return Response.json({ ok: true, steps: script.length })
        } catch (error) {
          return Response.json({ ok: false, error: (error as Error).message }, { status: 400 })
        }
      }
      if (request.method === 'GET' && path === '/requests') return Response.json({ served: served + (model?.chatRequests.length ?? 0) })
      return new Response('not found', { status: 404 })
    },
  })
  console.log(JSON.stringify({ event: 'breakout.model', listening: { model: modelPort, control: controlPort } }))
}
