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
 * - `--play agents`: the fixed reply, except that it plays the agents of the examples packages/adk/examples/returned-goods and
 *   packages/agent-runtime/examples/refund (`made-up-agents.ts`). `bun run agents:dev` starts it this way.
 *
 * The questions for the wiki of a repository (`made-up-wiki.ts`, model `nexgile-fake-wiki`) are always answered from the files in them, and the one about a pull
 * request (`made-up-explainer.ts`, model `nexgile-fake-explainer`) from its changed lines. So are the questions of people about one (`made-up-answerer.ts`, model
 * `nexgile-fake-answerer`), the question which subjects a message is about (`made-up-subjects.ts`, model `nexgile-fake-subjects`), the one what a column
 * of a source is called now (`made-up-namer.ts`, model `nexgile-fake-repair`), and
 * the one whether a sentence holds for an event (`made-up-checker.ts`, model `nexgile-fake-checker`). A thread that looks into a made-up incident (`fake-incidents.ts`) is played by `made-up-investigator.ts`, with every model. `made-up-environment.ts` describes a repository for "Write it for me" (MCH-4) from the files that it is shown.
 *
 * Usage: bun infra/dev/fake-llm.ts [--port 4120] [--host 127.0.0.1] [--reply <text>] [--model fake-model] [--scripted <file>] [--play agents]
 *
 * In front of either one sits `fake-llm-front.ts` (WEB-11 step 3): `GET|DELETE /_dev/requests`, the
 * request log the web suite reads, and `POST /_dev/upstreams` with `DELETE /_dev/upstreams/<model>`,
 * which forward requests for a test's `scripted-<8 hex>` model to the test's own model server.
 *
 * Every request is logged on stdout (method, path, model), so `infra/.data/logs/fake-llm.log`
 * is the fake model's request log. Development and test only.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { startFakeLlmServer, type FakeResponder } from '../../apps/electron/e2e/support/fake-llm-server.ts'
import { startScriptedLlmServer, type ScriptedToolCall } from '../../apps/electron/e2e/support/scripted-llm-server.ts'
import { startFakeLlmFront, type FakeLlmFront } from './fake-llm-front.ts'
import { refuseOutsideDevelopment } from './guard.ts'
import { FAKE_LLM_MODEL, FAKE_LLM_REPLY } from './fake-llm-config.ts'
import { playMadeUpAgents } from './made-up-agents.ts'
import { playMadeUpAnswerer } from './made-up-answerer.ts'
import { playMadeUpChecker } from './made-up-checker.ts'
import { playMadeUpEnvironment } from './made-up-environment.ts'
import { playMadeUpExplainer } from './made-up-explainer.ts'
import { playMadeUpInvestigator } from './made-up-investigator.ts'
import { playMadeUpToolTexts } from './made-up-tool-texts.ts'
import { playMadeUpNamer } from './made-up-namer.ts'
import { playMadeUpSubjects } from './made-up-subjects.ts'
import { playMadeUpWiki } from './made-up-wiki.ts'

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

interface Args { port: number; host: string; reply: string; model: string; scripted?: string; play?: FakeResponder }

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
      case '--play':
        if (value !== 'agents') throw new Error(`--play ${value}: only "agents" can be played`)
        args.play = playMadeUpAgents
        i++
        break
      default: throw new Error(`unknown option ${argv[i]}`)
    }
  }
  if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535) throw new Error(`--port ${args.port} is not a port number`)
  return args
}

export interface StackFakeLlmOptions {
  port?: number
  host?: string
  reply?: string
  model?: string
  /** A parsed script file (`--scripted`): the scripted server answers instead of the fixed reply. */
  scripted?: ReturnType<typeof parseScript>
  /** Answers what it knows. What it does not know gets the fixed reply. */
  play?: FakeResponder
  log?: (line: string) => void
}

export interface StackFakeLlm extends FakeLlmFront {
  /** Chat requests the model server behind the front answered. */
  answered: () => number
}

/** The stack's fake model: the model server on a free loopback port, and the front on `port`. */
export async function startStackFakeLlm(options: StackFakeLlmOptions = {}): Promise<StackFakeLlm> {
  const model = options.model ?? FAKE_LLM_MODEL
  const reply = options.reply ?? FAKE_LLM_REPLY
  let backend: { baseUrl: string; close(): Promise<void> }
  let answered: () => number
  if (options.scripted) {
    const server = await startScriptedLlmServer({ model: options.scripted.model ?? model, script: options.scripted.script, finalReply: options.scripted.finalReply ?? reply, port: 0, host: '127.0.0.1' })
    backend = server
    answered = () => server.chatRequests.length
  } else {
    const server = await startFakeLlmServer({ reply, model, port: 0, host: '127.0.0.1', respond: (body) => playMadeUpWiki(body) ?? playMadeUpEnvironment(body) ?? playMadeUpExplainer(body) ?? playMadeUpAnswerer(body) ?? playMadeUpToolTexts(body) ?? playMadeUpSubjects(body) ?? playMadeUpNamer(body) ?? playMadeUpChecker(body) ?? playMadeUpInvestigator(body) ?? options.play?.(body) })
    backend = server
    answered = () => server.requests.length
  }
  try {
    const front = await startFakeLlmFront({ backendOrigin: new URL(backend.baseUrl).origin, port: options.port, host: options.host, log: options.log })
    return {
      ...front,
      answered,
      close: async () => {
        await front.close()
        await backend.close()
      },
    }
  } catch (error) {
    await backend.close()
    throw error
  }
}

async function main(): Promise<void> {
  refuseOutsideDevelopment('fake-llm')
  const args = parseArgs(process.argv.slice(2))
  const scripted = args.scripted ? parseScript(JSON.parse(readFileSync(resolve(args.scripted), 'utf8'))) : undefined
  const server = await startStackFakeLlm({ port: args.port, host: args.host, reply: args.reply, model: args.model, scripted, play: args.play, log: line => console.log(line) })
  if (scripted) console.log(`[fake-llm] scripted: ${scripted.script.length} steps from ${args.scripted}`)
  console.log(`[fake-llm] listening on ${server.baseUrl} (model ${args.model}); OpenAI-compatible, no key needed; request log ${server.origin}/_dev/requests`)
  const stop = async () => {
    console.log(`[fake-llm] stopping after ${server.requests.length > 0 ? server.requests[server.requests.length - 1]!.seq : 0} requests`)
    await server.close()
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
