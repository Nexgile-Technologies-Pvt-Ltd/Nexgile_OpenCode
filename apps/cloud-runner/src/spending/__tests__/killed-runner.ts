/**
 * A runner's money as it is wired in `src/index.ts`, without its engine: chats that ask a model and report their turns, for `kill.test.ts`, which kills it at
 * any moment and starts it again. `finish`: no new turns, everything is reported and every purse is closed.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LlmConnection } from '@nexgile/shared/config'
import { configureEventsOutbox, enqueueRunnerEvents, flushRunnerEvents, readOutbox } from '../../events-outbox.ts'
import type { PlatformApi } from '../../platform-api.ts'
import { UsageMeter, type SessionTotals } from '../../telemetry/usage.ts'
import { NO_TOKENS } from '../book.ts'
import { createSpending } from '../spending.ts'

const [dir, url, mode] = process.argv.slice(2) as [string, string, string]
const CHATS = ['chat-a', 'chat-b', 'chat-c']
const connection = { slug: 'org-models', name: 'Models', providerType: 'pi_compat', authType: 'none', createdAt: 1, models: ['m', 'n'], modelPrices: { m: { input: 1, output: 10, cacheRead: 0, cacheWrite: 0 }, n: { input: 1, output: 3, cacheRead: 0, cacheWrite: 0 } } } as unknown as LlmConnection

const post = async (path: string, body: unknown): Promise<unknown> => {
  const answer = await fetch(`${url}/${path}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`${path}: ${answer.status}`)
  return answer.json()
}
const api = { call: ({ route, body, schema }: { route: string; body: unknown; schema?: { parse: (data: unknown) => unknown } }) => post(route, body).then((said) => (schema ? schema.parse(said) : said)) } as unknown as PlatformApi

configureEventsOutbox(dir)
let spending: ReturnType<typeof createSpending> | null = null
const meter = new UsageMeter({
  configDir: dir,
  enqueue: enqueueRunnerEvents,
  outboxIds: () => new Set(readOutbox().map(({ id }) => id)),
  spending: {
    fieldsOf: (use) => spending?.metered.fieldsOf(use) ?? null,
    turnIsOver: (agent, note) => spending?.metered.turnIsOver(agent, note),
    reportedEarly: (agent, cost, note) => spending?.metered.reportedEarly(agent, cost, note) ?? null,
    reported: (...one) => spending?.metered.reported(...one) ?? false,
  },
})
meter.start()
await Bun.sleep(Math.random() * 20)
const working = new Set<string>()
spending = createSpending({
  configDir: dir, api, token: () => 'token', connection: () => connection, connections: () => [connection], hostedConnection: 'none',
  report: (side) => meter.onSideUsage(side), waiting: readOutbox, stopMs: 5, lookMs: 25,
})
meter.takeSpent()

const sessionsFile = join(dir, 'sessions.json')
const sessions: Record<string, SessionTotals> = existsSync(sessionsFile) ? JSON.parse(readFileSync(sessionsFile, 'utf8')) : {}
const save = (id: string, totals: SessionTotals) => {
  sessions[id] = totals
  writeFileSync(`${sessionsFile}.tmp`, JSON.stringify(sessions))
  renameSync(`${sessionsFile}.tmp`, sessionsFile)
}
spending.setEngine({
  sessionIds: () => CHATS, has: (id) => CHATS.includes(id), connectionOf: () => 'org-models', modelOf: () => 'm', newChatConnection: () => undefined,
  spendingOf: (id) => ({ payer: `run:00000000-0000-4000-8000-00000000000${CHATS.indexOf(id) % 2}`, work: 'thread' }),
  isWorking: (id) => working.has(id), hasRoom: async () => true, stopAtBudget: () => {}, budgetsChanged: () => {}, look: () => {},
})
const heartbeat = () => spending!.onHeartbeat({ budgets: true, version: 1 })
heartbeat()
meter.settle((id) => sessions[id])
spending.settled()
setInterval(heartbeat, 50)

let flushing = Promise.resolve()
const flush = () => (flushing = flushing.then(() => flushRunnerEvents(api, 'token')).then(() => undefined, () => undefined))
const flusher = setInterval(flush, 30)

/** One request to a model. Returns what it cost, in millionths of a dollar. */
async function ask(agent: string, model: 'm' | 'n'): Promise<number> {
  const body = new TextEncoder().encode(JSON.stringify({ model, max_tokens: 9_000, messages: [{ role: 'user', content: 'x' }] })).buffer
  const pass = await spending!.pass({ sessionId: agent, connectionSlug: 'org-models', method: 'POST', path: '/v1/messages', body, encoding: null }, new AbortController().signal)
  if (pass?.state !== 'go') throw new Error(`refused: ${JSON.stringify(pass)}`)
  const output = 100 + Math.floor(Math.random() * 1_000)
  const cost = 5 + output * (model === 'm' ? 10 : 3)
  const id = crypto.randomUUID()
  await post('model', { id, cost, certain: pass.inputTokens ?? 0 })
  if (Math.random() < 0.3) await Bun.sleep(Math.random() * 4)
  pass.done({ ...NO_TOKENS, input: 5, output })
  void post('counted', { id }).catch(() => undefined)
  return cost
}

async function chat(id: string): Promise<void> {
  for (;;) {
    const end = await spending!.before(id)
    if (end) throw new Error('ended')
    working.add(id)
    let [cost, calls] = [0, 0]
    try {
      for (let n = 1 + Math.floor(Math.random() * 4); n > 0; n--) (cost += await ask(id, Math.random() < 0.8 ? 'm' : 'n'), calls++)
      // One of five is stopped by a person: its engine never says what it used
      if (Math.random() > 0.2) {
        const before = sessions[id] ?? { outputTokens: 0, costUsd: 0 }
        const totals = { outputTokens: before.outputTokens + calls, costUsd: before.costUsd + cost / 1e6 }
        const count = meter.onTurnUsage({ sessionId: id, model: 'm', usage: { inputTokens: calls, outputTokens: calls }, outputTokens: calls, costUsd: cost / 1e6, totals })
        save(id, totals)
        count()
      } else await post('broken', { id }).catch(() => undefined)
    } finally {
      working.delete(id)
    }
    if (Math.random() < 0.3) {
      const used = await ask(`title-${id}`, 'n')
      meter.onSideUsage({ sessionId: id, agent: `title-${id}`, model: 'n', connectionSlug: 'org-models', connectionKind: 'byok', tokens: { input: 5, output: 1, cacheRead: 0, cacheWrite: 0 }, costUsd: used / 1e6 })
    }
  }
}

if (mode === 'finish') {
  clearInterval(flusher)
  await spending.stop()
  while (readOutbox().length > 0) await flush()
  await post('finished', { purses: JSON.parse(readFileSync(join(dir, 'cloud-spending.json'), 'utf8')) })
  process.exit(0)
}
process.stdout.write('ready\n')
await Promise.all(CHATS.map(chat))
