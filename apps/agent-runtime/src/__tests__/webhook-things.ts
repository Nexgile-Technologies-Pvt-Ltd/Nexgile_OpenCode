/** Addresses that the Runtime calls (OPN-2), and what was sent there, for the tests of the routes. */
import { addWebhookCalls, endWebhookCall, getWebhook, type WebhookRow } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { recordedRun } from './recorded-run.ts'

export const HOOK = { events: ['run.done' as const], workflows: ['refunds.nothing'], withOutput: false }
const added = new WeakMap<Program, Promise<string>>()

/** One of the area `finance`, the same for each call until it is removed. It hears of a workflow that nobody has, so nothing goes there by itself. */
export async function hookIn(program: Program): Promise<WebhookRow> {
  const { programs, store } = program.runtime
  const add = async (): Promise<string> => {
    const actor = { kind: 'person' as const, id: (await addPerson(program, 'keeper')).id }
    const result = await programs.webhooks.add('finance', { address: `https://${crypto.randomUUID()}.test/agents`, ...HOOK, secret: null, reason: 'The ERP books it.', actor })
    if (result.kind !== 'done') throw new Error(result.message)
    return result.id
  }
  const there = async (): Promise<WebhookRow | null> => {
    const id = await (added.get(program) ?? added.set(program, add()).get(program)!)
    return await store.inArea('finance', (tx) => getWebhook(tx, { id }))
  }
  const found = await there()
  if (found) return found
  added.delete(program)
  return (await there())!
}

/** A call that arrived. */
export async function sentCall(program: Program): Promise<string> {
  const { store, clock } = program.runtime
  const [webhook, runId] = [await hookIn(program), await recordedRun(program)]
  const id = `call_${crypto.randomUUID().replaceAll('-', '')}`
  await store.inArea('finance', async (tx) => {
    await addWebhookCalls(tx, [{ id, webhookId: webhook.id, runId, number: 11, event: 'run.done', at: clock.now() }])
    await endWebhookCall(tx, { id, webhookId: webhook.id }, { status: 200, code: null, tookMs: 41 }, clock.now())
  })
  return id
}
