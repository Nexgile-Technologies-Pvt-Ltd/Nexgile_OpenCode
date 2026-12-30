/** TIM-4: answers of Studio's assistant that find all workspaces busy (../in-line.ts), against PostgreSQL and the real services of the runners. Run by `bun run test:platform studio/assistant/__tests__/in-line`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { checkSpecAgentChatRequest, type SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import type { Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { askWorld, ENGINE_WS, overRunners, type AskWorld } from '../../../modules/runners/line/__tests__/ask-world.ts'
import { lineWorld, type LineWorld, type Server } from '../../../modules/runners/line/__tests__/line-world.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { registerStudioAssistantJobs } from '../jobs.ts'
import { assistantEnvOf } from '../routes.ts'
import { STUDIO_WATCHDOG_JOB } from '../service.ts'
import { assistantTurnsIdle } from '../turns.ts'

setDefaultTimeout(40_000)

let l: LineWorld
let ask: AskWorld
let app: WorldApp
let server: Server
let acme: { orgId: string; owner: Person }
let shop = ''
const studio: string[] = []
/** What reached the runner of the assistant, in order. */
const turns: Array<{ req: SpecAgentChatRequest; workspaceId: string }> = []

const url = (project: string, rest = '') => `/api/v1/orgs/${acme.orgId}/studio/projects/${project}/assistant${rest}`
const answer = async (id: string) => ((await l.w.t.admin`select status, error_code as error, text from studio_chat_messages where id = ${id}`)[0]) as { status: string; error: string | null; text: string }
const line = async () => ((await l.w.t.admin`select kind, state from workspace_line where kind = 'studio' order by asked_at, id`) as Array<{ kind: string; state: string }>).map((r) => `${r.kind} ${r.state}`)
const waits = async (n: number) => ((await l.w.t.admin`select count(*)::int as n from workspace_line where state = 'waiting'`)[0] as { n: number }).n === n
const until = (ok: () => Promise<boolean> | boolean) => server.run(ok, 15_000)
async function write(project: string, text: string): Promise<{ chatId: string; id: string }> {
  const sent = await app.call(acme.owner, 'POST', url(project, '/chats'), { text })
  if (sent.status !== 201) throw new Error(`answered ${sent.status} ${sent.text}`)
  return { chatId: sent.body.chat.id, id: sent.body.answer.id }
}
/** A question in a project of Specs has the only workspace. */
async function busy() {
  ask.script.atOnce = false
  const q = await ask.ask(acme.owner, shop, 'How long does the export take?')
  await until(() => ask.turns.some((t) => t.req.messageId === q.messageId))
  return ask.turns[0]!
}

beforeAll(async () => {
  l = await lineWorld()
  acme = await l.org('Studio')
  ask = await askWorld(l, acme)
  shop = await l.project(acme, 'Shop')
  // the assistant's runner is the same one: its answers are told from those of Specs by their tools
  ask.runner.onCall('specs:agentChatSend', ((specs) => (args, at) => {
    const req = checkSpecAgentChatRequest(args[1])
    if (!req.reads || req.reads.places.length > 0) return specs(args, at)
    turns.push({ req, workspaceId: at.target.workspaceId })
    setTimeout(() => {
      ask.runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, seq: 1, kind: 'done', text: 'Understood.', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.01, model: 'scripted', toolCalls: 0 }, toolsUnreachable: false }])
      setTimeout(() => void l.saysIdle(acme.orgId, at.target.workspaceId).catch(() => undefined), 200)
    }, 5)
    return { sessionId: `s-${turns.length}`, continued: false, toolsReachable: true }
  })(ask.sends))
  app = l.w.app({ deps: { runners: ask.runners, runnerCalls: { ...overRunners(ask.runner, ask.runners), openConnections: () => 0, close: () => {} } } as never })
  for (const title of ['Refunds', 'Orders']) {
    const made = await app.call(acme.owner, 'POST', `/api/v1/orgs/${acme.orgId}/studio/projects`, { title, files: REFUND })
    if (made.status !== 201) throw new Error(`answered ${made.status} ${made.text}`)
    studio.push(made.body.id)
  }
  const env = assistantEnvOf(app.deps)
  registerStudioAssistantJobs(ask.registry, 180, () => env)
  server = l.server({ registry: ask.registry, runners: ask.runners, passMs: 200 })
}, 60_000)
afterAll(async () => {
  await assistantTurnsIdle()
  await ask?.close()
  await l?.close()
})
beforeEach(async () => {
  for (const t of ask.turns.splice(0)) await t.answers().catch(() => undefined)
  await l.w.t.admin`update studio_chat_messages set status = 'failed', error_code = 'lost', finished_at = now() where status = 'streaming'`
  await assistantTurnsIdle()
  turns.length = 0
  await l.w.t.admin`delete from workspace_line`
  await l.w.t.admin`delete from jobs`
  await l.w.t.admin`update runner_instances set stopped_at = now(), stop_reason = 'test' where stopped_at is null`
  await l.w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped', last_active_at = null, provider_ref = null where desired_state <> 'deleted'`
  l.provider.runners.clear()
  l.flag.on = true
  l.w.clock.now = Date.now()
  ask.script.atOnce = true
})

describe("an answer of Studio's assistant while all workspaces are busy", () => {
  test('waits, longer than an answer may take, and is written by itself', async () => {
    const question = await busy()
    const a = await write(studio[0]!, 'Refunds over 500 need a second person.')
    const b = await write(studio[1]!, 'Orders are kept for ten years.')
    await until(() => waits(2))
    expect([await answer(a.id), await answer(b.id)]).toMatchObject([{ status: 'streaming', error: null }, { status: 'streaming', error: null }])
    l.w.clock.now += 60 * 60_000
    await l.saysIdle(acme.orgId, question.workspaceId, true)
    await l.w.t.admin`update jobs set run_at = now() where status = 'queued' and kind = ${STUDIO_WATCHDOG_JOB}`
    await until(async () => ((await l.w.t.admin`select 1 from jobs where kind = ${STUDIO_WATCHDOG_JOB} and status in ('queued', 'running') and run_at <= now()`) as unknown[]).length === 0)
    expect((await answer(a.id)).status).toBe('streaming')
    l.w.clock.now += 1_000
    await question.answers()
    await until(async () => (await answer(a.id)).status !== 'streaming' && (await answer(b.id)).status !== 'streaming')
    expect([await answer(a.id), await answer(b.id)]).toMatchObject([{ status: 'done', text: 'Understood.' }, { status: 'done', text: 'Understood.' }])
    expect(turns).toHaveLength(2)
    expect(await line()).toEqual(['studio ended', 'studio ended'])
  })

  test('stopped while it waits, it leaves the line, and the assistant never hears of it', async () => {
    const question = await busy()
    const a = await write(studio[0]!, 'Never mind')
    await until(() => waits(1))
    const stopped = await app.call(acme.owner, 'POST', url(studio[0]!, `/chats/${a.chatId}/stop`), {})
    expect([stopped.status, (await answer(a.id)).status]).toEqual([200, 'canceled'])
    expect(await line()).toEqual(['studio ended'])
    await question.answers()
    expect(turns).toHaveLength(0)
  })

  test('with the switch off it fails at once, as before', async () => {
    await busy()
    l.flag.on = false
    const a = await write(studio[0]!, 'No line')
    await until(async () => (await answer(a.id)).status !== 'streaming')
    expect(await answer(a.id)).toMatchObject({ status: 'failed', error: 'running_limit' })
    expect(await line()).toEqual([])
  })
})
