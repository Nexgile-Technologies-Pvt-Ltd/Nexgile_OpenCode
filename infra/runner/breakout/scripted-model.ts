#!/usr/bin/env bun
/**
 * The break-out suite's model (RUN-09 step 7): a small wrapper around `startScriptedLlmServer`
 * (apps/electron/e2e/support/scripted-llm-server.ts, an OpenAI-compatible server that makes the agent call tools
 * in a fixed order), so every "agent" check runs the same way with no API key.
 *
 *   bun scripted-model.ts      # model on 0.0.0.0:4120 (BREAKOUT_MODEL_PORT), control on 0.0.0.0:4121 (BREAKOUT_CONTROL_PORT)
 *
 * The control API is for run.sh only (compose publishes it on the host's loopback address, never on the runner's
 * network): `POST /script` with `{ "commands": ["id -u", ...], "timeout": 120 }` gives the next turn its script,
 * one Bash tool call per command (`toolPattern: /bash/i`), then the final reply; with `"browser": true` (RUN-06's
 * checks 24 and 25) the commands are the agent's browser commands instead: the browser guide read first (the engine
 * asks for it before the first `browser_tool` call), then one `browser_tool` call per command. The model server is
 * started again with it, so each check starts from step 0. `GET /requests` answers how many chat requests the model served.
 * The runner reaches the model through its gateway (the suite's allow-list and NEXGILE_EGRESS_PRIVATE_ALLOW name
 * model:4120, a private Docker address).
 */
import { startScriptedLlmServer, type ScriptedLlmServer, type ScriptedToolCall } from '../../../apps/electron/e2e/support/scripted-llm-server.ts'

export const BREAKOUT_MODEL = 'breakout-model'
export const FINAL_REPLY = 'Done: the command ran.'

export interface ScriptRequest {
  commands: string[]
  /** Seconds, passed as the Bash tool's `timeout` (Pi's tool has no default). */
  timeout?: number
  /** The commands are browser commands (`navigate http://…`), each a `browser_tool` call. */
  browser?: boolean
}

/** The agent's browser guide in the runner's config folder, which the engine has the agent read before `browser_tool`. */
export const BROWSER_GUIDE = '/data/config/docs/browser-tools.md'
/** The browser tool, as the engines offer it: `browser_tool`, or `mcp__session__browser_tool` (Pi, as session tools are). */
export const BROWSER_TOOL = /(?:^|__)browser_tool$/

/** The scripted steps for a request (exported for the unit test). */
export function scriptFor(request: ScriptRequest): ScriptedToolCall[] {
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
  let served = 0
  let model: ScriptedLlmServer | null = null

  async function load(script: ScriptedToolCall[]): Promise<void> {
    if (model) {
      served += model.chatRequests.length
      await model.close()
    }
    model = await startScriptedLlmServer({ model: BREAKOUT_MODEL, script, finalReply: FINAL_REPLY, host: '0.0.0.0', port: modelPort })
  }

  await load([])
  Bun.serve({
    hostname: '0.0.0.0',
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
