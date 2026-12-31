/**
 * The process that runs beside the stack while somebody tests (`bun run oss:harness up` starts it):
 *
 * - DeepSeek behind the stack's fake model. A runner may only reach the fake model's port, so its requests for the two
 *   models below come here, and this adds the key from DEEPSEEK_API_KEY. The key is in this process and nowhere else.
 *   It counts what is spent, and answers 402 when the budget is used up.
 * - The coverage: the new lines of platform-api's log and of the runner containers' logs.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { countLine, emptyCoverage, readJson, writeJson, type Coverage } from './coverage.ts'
import { exec } from '../cloud-dev/exec.ts'
import { purse, type Pay } from './meter.ts'

const DEEPSEEK_URL = 'https://api.deepseek.com/v1'

/**
 * The names an AI connection uses (the stack's fake model passes only `scripted-<8 hex>` on), and US dollars for a million
 * tokens: api-docs.deepseek.com/quick_start/pricing on 24 December 2026, at peak hours. Other hours cost half.
 */
/** Prices are US dollars for a million tokens; `limits` is what the model may read and write (`max_tokens`), below what DeepSeek allows. */
export const MODELS = [
  { id: 'scripted-0dee5eef', upstream: 'deepseek-flash', prices: { input: 0.3, cached: 0.006, output: 1.2 }, limits: { context: 1_000_000, output: 64_000, images: true } },
  { id: 'scripted-0dee5eff', upstream: 'deepseek-v4-pro', prices: { input: 1.32, cached: 0.044, output: 3.96 }, limits: { context: 1_000_000, output: 64_000, images: false } },
] as const

export interface Spent {
  requests: number
  failed: number
  input: number
  cached: number
  output: number
  usd: number
}

export interface RecorderState {
  /** Where platform-api's log was read to */
  logBytes: number
  /** The time of the newest line read from each runner container */
  containers: Record<string, string>
  coverage: Coverage
  spent: Record<string, Spent>
}

export const stateFile = (dataDir: string): string => join(dataDir, 'oss-harness', 'state.json')
export const readState = (dataDir: string): RecorderState => readJson<RecorderState>(stateFile(dataDir), { logBytes: 0, containers: {}, coverage: emptyCoverage(), spent: {} })
export const spentUsd = (state: Pick<RecorderState, 'spent'>): number => Object.values(state.spent).reduce((sum, s) => sum + s.usd, 0)

export interface Usage {
  prompt_tokens?: number
  prompt_cache_hit_tokens?: number
  completion_tokens?: number
}

/** The `usage` of an answer: of the last chunk that has one when it is a stream, else of the JSON body. */
export function usageIn(body: string): Usage | null {
  const at = body.lastIndexOf('"usage":{')
  if (at < 0) return null
  let depth = 0
  for (let i = at + 8; i < body.length; i++) {
    if (body[i] === '{') depth++
    else if (body[i] === '}' && --depth === 0) {
      try {
        return JSON.parse(body.slice(at + 8, i + 1)) as Usage
      } catch {
        return null
      }
    }
  }
  return null
}

export function addUsage(spent: Spent, usage: Usage | null, prices: { input: number; cached: number; output: number }): void {
  const input = usage?.prompt_tokens ?? 0
  const cached = usage?.prompt_cache_hit_tokens ?? 0
  const output = usage?.completion_tokens ?? 0
  spent.input += input
  spent.cached += cached
  spent.output += output
  spent.usd += ((input - cached) * prices.input + cached * prices.cached + output * prices.output) / 1_000_000
}

/**
 * How the questions begin of the jobs that ask for no thinking (`thinking: 'off'`: `specs/recovery/reading-kind.ts`, `specs/depth/check-kind.ts`, `specs/rule-reasons/kind.ts`). To a connection of DeepSeek
 * itself the product says that; the stack's connection is one to a server of one's own, which has no field for it, and there the model thinks for
 * minutes and three times the money. So it is said here, and what is measured is what a customer gets.
 */
export const WITHOUT_THINKING = [
  'A company wants the documents of its whole product.',
  'Below is the tree of all features of a product, made from what several readers found',
  'Several readers each read a part of the documents of a product, or a part of its code.',
  '# Specs agent job: is each requirement complete?',
  '# Specs agent job: do these claims hold?',
  '# Specs agent job: does the page fit its sources?',
  '# Specs agent job: what do these sources leave open?',
  '# Specs agent job: do these sources say the same?',
  '# Specs agent job: where does each note belong?',
  '# Specs agent job: which page settles each note?',
  '# Specs agent job: close the gaps of a page of requirements',
  '# Specs agent job: which ticket is the reason of a rule?',
] as const
/** Jobs that think in their answer instead (`specs/meetings`, and the old rules of `specs/value-changes`): the words with which their questions say so. These have the tools of Specs. */
const THINKS_IN_ANSWER = ['`talked` is where you think before you decide', '`relies` and `looked` are where you think before you decide', '`looked` is where you think before you decide'] as const
const isWithoutThinking = (raw: string, body: Record<string, unknown>): boolean =>
  (!(Array.isArray(body.tools) && body.tools.length > 0) && WITHOUT_THINKING.some(begins => raw.includes(begins))) || THINKS_IN_ANSWER.some(words => raw.includes(words))

/** The request as DeepSeek takes it: its own model name, the limit of the answer under the name it reads, and that a job does not want it to think. */
export function upstreamBody(raw: string, model: string): string {
  const body = JSON.parse(raw) as Record<string, unknown>
  const { max_completion_tokens: limit, ...rest } = body
  return JSON.stringify({ ...rest, model, ...(limit !== undefined && rest.max_tokens === undefined ? { max_tokens: limit } : {}), ...(isWithoutThinking(raw, body) ? { thinking: { type: 'disabled' } } : {}) })
}

/** Newest text kept to read the usage from, which comes last. */
const TAIL = 64 * 1024
/** Characters of a request for one token, at the least: prose has about four, code and other languages fewer. */
const CHARS_PER_TOKEN = 2.5
/** After so many seconds without a word of an answer, whoever gave up waiting met a model that says nothing. */
const SILENT_SECONDS = 60

/** The most that a request can cost, in US dollars: all of it read anew, and the longest answer that it asks for. */
export function mostUsd(body: string, model: Pick<(typeof MODELS)[number], 'prices' | 'limits'>): number {
  const asked = Number(/"max_(?:completion_)?tokens":\s*(\d+)/.exec(body)?.[1] ?? model.limits.output)
  return ((body.length / CHARS_PER_TOKEN) * model.prices.input + asked * model.prices.output) / 1_000_000
}

const LIMIT_REACHED = { error: { message: 'The limit of this run is reached: the next request could cost more than what is left of it (--budget).', code: 'insufficient_balance' } }
/** The events of a stream, of which each holds about one token of the answer. */
const eventsIn = (text: string): number => text.split('\ndata: ').length - 1

export function modelServer(o: {
  apiKey: string
  model: (typeof MODELS)[number]
  spent: Spent
  overBudget: () => boolean
  /** The money of a run with a limit, and where trouble with the model is told (`meter.ts`) */
  money?: Pick<ReturnType<typeof purse>, 'take' | 'trouble'>
  url?: string
}): { port: number; stop(): void } {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname.replace(/^\/v1/, '')
      if (request.method !== 'POST' || path !== '/chat/completions') return Response.json({ object: 'list', data: [{ id: o.model.id, object: 'model' }] })
      if (o.overBudget()) return Response.json({ error: { message: 'The budget of this test run is used up (NEXGILE_OSS_BUDGET_USD).', code: 'insufficient_balance' } }, { status: 402 })
      const sent = await request.text()
      const pay: Pay | null = o.money ? o.money.take(mostUsd(sent, o.model)) : () => {}
      if (!pay) return Response.json(LIMIT_REACHED, { status: 402 })
      o.spent.requests++
      const started = performance.now()
      const failed = (status: number): void => {
        o.spent.failed++
        o.money?.trouble({ model: o.model.upstream, status, seconds: Math.round((performance.now() - started) / 1_000) })
      }
      let events = 0
      let isPaid = false
      /** Without a word of the provider, which says it at the end only, what was read and written until now is worked out. */
      const settle = (usage: Usage | null): void => {
        if (isPaid) return
        isPaid = true
        addUsage(o.spent, usage ?? { prompt_tokens: Math.ceil(sent.length / CHARS_PER_TOKEN), completion_tokens: events }, o.model.prices)
        pay()
      }
      const free = (): void => {
        isPaid = true
        pay()
      }
      /** Whoever asked does not wait any longer. */
      const left = (): void => {
        if (!isPaid && events === 0 && performance.now() - started > SILENT_SECONDS * 1_000) failed(0)
        settle(null)
      }
      let answer: Response
      try {
        answer = await fetch(`${o.url ?? DEEPSEEK_URL}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${o.apiKey}` },
          body: upstreamBody(sent, o.model.upstream),
          signal: request.signal,
        })
      } catch (error) {
        if (request.signal.aborted) left()
        else {
          failed(0)
          free()
        }
        return Response.json({ error: { message: `DeepSeek did not answer: ${String(error)}` } }, { status: 502 })
      }
      const head = { status: answer.status, headers: { 'content-type': answer.headers.get('content-type') ?? 'application/json' } }
      if (!answer.ok) failed(answer.status)
      if (!answer.ok || !answer.body) {
        free()
        return new Response(answer.body, head)
      }
      let tail = ''
      const text = new TextDecoder()
      const reader = answer.body.getReader()
      // read by hand: a TransformStream is not told when whoever reads it goes away, and the provider wants its money all the same
      return new Response(new ReadableStream<Uint8Array>({
        async pull(out) {
          try {
            const { done, value } = await reader.read()
            if (done) {
              settle(usageIn(tail))
              return out.close()
            }
            const more = text.decode(value, { stream: true })
            events += eventsIn(`\n${more}`)
            tail = (tail + more).slice(-TAIL)
            out.enqueue(value)
          } catch (error) {
            left()
            out.error(error)
          }
        },
        cancel(reason) {
          left()
          return reader.cancel(reason)
        },
      }), head)
    },
  })
  return { port: server.port!, stop: () => void server.stop(true) }
}

/** The whole new lines of a file, and where the next read starts. A file that became shorter is read from its start. */
export async function newLines(file: string, from: number): Promise<{ lines: string[]; next: number }> {
  if (!existsSync(file)) return { lines: [], next: 0 }
  const { size } = statSync(file)
  const start = size < from ? 0 : from
  if (size === start) return { lines: [], next: start }
  const handle = await open(file, 'r')
  try {
    const buffer = Buffer.alloc(size - start)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
    const end = buffer.subarray(0, bytesRead).lastIndexOf(10) + 1
    return { lines: buffer.subarray(0, end).toString('utf8').split('\n').filter(Boolean), next: start + end }
  } finally {
    await handle.close()
  }
}

async function readContainers(state: RecorderState): Promise<void> {
  const running = await exec(['docker', 'ps', '--all', '--filter', 'name=nexgile-runner-', '--format', '{{.Names}}'], { timeoutMs: 10_000 })
  if (running.code !== 0) return
  for (const name of running.stdout.split('\n').filter(Boolean)) {
    const since = state.containers[name]
    const logs = await exec(['docker', 'logs', '--timestamps', ...(since ? ['--since', since] : []), name], { timeoutMs: 20_000 })
    if (logs.code !== 0) continue
    for (const line of logs.stdout.split('\n')) {
      const at = line.slice(0, line.indexOf(' '))
      // `--since` includes the line it names; the times have the same length, so they compare as text
      if (!at || (since && at <= since)) continue
      countLine(state.coverage, line)
      state.containers[name] = at
    }
  }
}

export async function record(o: { dataDir: string; fakeModel: string; apiKey: string; budgetUsd: number }): Promise<never> {
  const state = readState(o.dataDir)
  const log = join(o.dataDir, 'logs', 'platform-api.log')
  const money = purse({ dataDir: o.dataDir, spentUsd: () => spentUsd(state) })
  money.write()
  const servers = MODELS.map((model) => {
    const spent = (state.spent[model.upstream] ??= { requests: 0, failed: 0, input: 0, cached: 0, output: 0, usd: 0 })
    return { model, server: modelServer({ apiKey: o.apiKey, model, spent, overBudget: () => spentUsd(state) >= o.budgetUsd, money }) }
  })
  for (;;) {
    try {
      // Again each time: a fake model that started anew has forgotten them
      for (const { model, server } of servers) {
        await fetch(`${o.fakeModel}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: model.id, baseUrl: `http://127.0.0.1:${server.port}/v1` }), signal: AbortSignal.timeout(5_000) }).catch(() => {})
      }
      const { lines, next } = await newLines(log, state.logBytes)
      for (const line of lines) countLine(state.coverage, line)
      state.logBytes = next
      await readContainers(state)
      writeJson(stateFile(o.dataDir), state)
    } catch (error) {
      console.error(`[oss-harness] ${error instanceof Error ? error.message : String(error)}`)
    }
    await Bun.sleep(5_000)
  }
}

export const readPid = (file: string): number | null => (existsSync(file) ? Number(readFileSync(file, 'utf8').trim()) || null : null)
