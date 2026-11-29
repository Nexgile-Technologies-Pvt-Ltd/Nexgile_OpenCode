#!/usr/bin/env bun
/**
 * The fake AI model of the local cloud stack (OPS-01 step 3, service `fake-llm`, port 4120).
 *
 * It wraps the two fake model servers of the desktop end-to-end tests, so the stack, the web
 * suite and the desktop tests share one implementation:
 * - default: `startFakeLlmServer` (apps/electron/e2e/support/fake-llm-server.ts), an
 *   OpenAI-compatible server that answers every chat with one fixed reply;
 * - `--scripted <file>`: `startScriptedLlmServer` (support/scripted-llm-server.ts) with JSON
 *   steps, each `{ "toolPattern": "<regular expression>", "arguments": { ... } }` or
 *   `{ "reply": "<text>" }`, plus optional `"model"` and `"finalReply"`. A step's `before`
 *   callback stays test-only.
 *
 * Usage: bun infra/dev/fake-llm.ts [--port 4120] [--host 127.0.0.1] [--reply <text>] [--model fake-model] [--scripted <file>]
 *
 * Every request is logged on stdout (method, path, model), so `infra/.data/logs/fake-llm.log`
 * is the fake model's request log. Development and test only.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { startFakeLlmServer } from '../../apps/electron/e2e/support/fake-llm-server.ts'
import { startScriptedLlmServer, type ScriptedToolCall } from '../../apps/electron/e2e/support/scripted-llm-server.ts'
import { refuseOutsideDevelopment } from './guard.ts'
import { FAKE_LLM_MODEL, FAKE_LLM_REPLY } from './fake-llm-config.ts'

export { FAKE_LLM_MODEL, FAKE_LLM_REPLY }

export interface ScriptFile {
  model?: string
  finalReply?: string
  steps: Array<{ toolPattern: string; arguments?: Record<string, unknown> } | { reply: string }>
}

/** Turns the JSON steps into the scripted server's steps (`toolPattern` strings become RegExps). */
export function parseScript(json: unknown): { model?: string; finalReply?: string; script: ScriptedToolCall[] } {
  const file = json as ScriptFile
  if (!file || typeof file !== 'object' || !Array.isArray(file.steps)) throw new Error('a script file is { "steps": [...] } with optional "model" and "finalReply"')
  const script = file.steps.map((step, index): ScriptedToolCall => {
    if (step && typeof step === 'object' && 'reply' in step && typeof step.reply === 'string') return { reply: step.reply }
    if (step && typeof step === 'object' && 'toolPattern' in step && typeof step.toolPattern === 'string') {
      let pattern: RegExp
      try {
        pattern = new RegExp(step.toolPattern)
      } catch (error) {
        throw new Error(`step ${index + 1}: toolPattern is not a regular expression: ${error instanceof Error ? error.message : String(error)}`)
      }
      return { toolPattern: pattern, arguments: step.arguments ?? {} }
    }
    throw new Error(`step ${index + 1} must be { "toolPattern": string, "arguments": object } or { "reply": string }`)
  })
  return { model: file.model, finalReply: file.finalReply, script }
}

interface Args { port: number; host: string; reply: string; model: string; scripted?: string }

function parseArgs(argv: string[]): Args {
  const args: Args = { port: Number(process.env.NEXGILE_DEV_LLM_PORT ?? 4120), host: '127.0.0.1', reply: FAKE_LLM_REPLY, model: FAKE_LLM_MODEL }
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i + 1]
    switch (argv[i]) {
      case '--port': args.port = Number(value); i++; break
      case '--host': args.host = String(value); i++; break
      case '--reply': args.reply = String(value); i++; break
      case '--model': args.model = String(value); i++; break
      case '--scripted': args.scripted = String(value); i++; break
      default: throw new Error(`unknown option ${argv[i]}`)
    }
  }
  if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535) throw new Error(`--port ${args.port} is not a port number`)
  return args
}

async function main(): Promise<void> {
  refuseOutsideDevelopment('fake-llm')
  const args = parseArgs(process.argv.slice(2))
  let baseUrl: string
  let close: () => Promise<void>
  let count = () => 0
  if (args.scripted) {
    const parsed = parseScript(JSON.parse(readFileSync(resolve(args.scripted), 'utf8')))
    const server = await startScriptedLlmServer({ model: parsed.model ?? args.model, script: parsed.script, finalReply: parsed.finalReply ?? args.reply, port: args.port, host: args.host })
    baseUrl = server.baseUrl
    close = server.close
    count = () => server.chatRequests.length
    console.log(`[fake-llm] scripted: ${parsed.script.length} steps from ${args.scripted}`)
  } else {
    const server = await startFakeLlmServer({ reply: args.reply, model: args.model, port: args.port, host: args.host })
    baseUrl = server.baseUrl
    close = server.close
    // The request log: one line per request (the bodies stay in memory, never in the log).
    let logged = 0
    const timer = setInterval(() => {
      for (; logged < server.requests.length; logged++) {
        const r = server.requests[logged]!
        console.log(`[fake-llm] request ${logged + 1}: ${r.method} ${r.url}${r.body?.model ? ` model=${r.body.model}` : ''}${r.body?.stream ? ' stream' : ''}`)
      }
    }, 100)
    timer.unref()
    count = () => server.requests.length
  }
  console.log(`[fake-llm] listening on ${baseUrl} (model ${args.model}); OpenAI-compatible, no key needed`)
  const stop = async () => {
    console.log(`[fake-llm] stopping after ${count()} requests`)
    await close()
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`[fake-llm] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
