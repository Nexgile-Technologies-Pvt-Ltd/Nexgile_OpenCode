/** Runs whose events a test writes, and as many programs as it wants. Who is called stands in ../testing. */
import type { RunEvent, RunScope } from '../../contracts/index.ts'
import type { InsideRules } from '../../http/inside.ts'
import { type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { SecretUnreadable } from '../../secrets/unreadable.ts'
import { putPerson, setRunNews } from '../../store/index.ts'
import { RunNews, WebhookCalls, type WebhookCallsDeps, WebhookDesk } from '../index.ts'

export const OTTO = { kind: 'person', id: 'otto' } as const
export const BY = { reason: 'the ERP wants to know', actor: OTTO }
export const HOUR = 3_600_000

export interface Program {
  news: RunNews
  calls: WebhookCalls
  desk: WebhookDesk
  log: Array<{ event: string; details: Record<string, unknown> }>
}

export interface ProgramsWorld extends RecordWorld {
  /** What lies in the key service, by its place. */
  vault: Map<string, string>
  inside: InsideRules
  program(options?: Partial<Pick<WebhookCallsDeps, 'outputOf' | 'taskCallOf'>> & { withinMs?: number }): Program
  /** Writes an event into a run. */
  tell(scope: RunScope, event: RunEvent): Promise<void>
  ends(scope: RunScope, how?: Partial<Pick<Extract<RunEvent, { type: 'run.finished' }>, 'result' | 'output'>>): Promise<void>
  /** Numbers everything, and sends what is due now until nothing is. */
  settle(program: Program): Promise<void>
  later(ms: number): void
}

const outputOfAll: WebhookCallsDeps['outputOf'] = async (_place, { event }) => (event.type === 'run.finished' ? { output: event.output } : null)

export async function programsWorld(): Promise<ProgramsWorld> {
  const w = await recordWorld()
  const vault = new Map<string, string>()
  const inside: InsideRules = { insideHosts: ['127.0.0.1', '.moves.test'], isOverProxy: () => false }
  const { store } = w.t
  const clock = { now: w.clock.now, waitUntil: () => Bun.sleep(5) }
  await store.asAdministrator(async (tx) => {
    await putPerson(tx, { id: OTTO.id, issuer: 'https://id.example.com', subject: 'o', email: 'otto@acme.test', name: 'Otto', at: w.clock.now() })
    await setRunNews(tx, ['finance'], { series: 'first', at: w.clock.now() })
  })
  const tell = async (scope: RunScope, event: RunEvent): Promise<void> => void (await w.record.append({ scope, eventKey: `${event.type}:${crypto.randomUUID()}`, actor: { kind: 'system' }, event }))
  return {
    ...w,
    vault,
    inside,
    tell,
    program({ outputOf = outputOfAll, taskCallOf = async () => null, withinMs = 1_000 } = {}) {
      const log: Program['log'] = []
      const base = { store, clock, log: { warn: (event: string, details: Record<string, unknown>) => void log.push({ event, details }) } }
      const sending = { fetch, inside, withinMs }
      const secrets = { readPlace: async (_area: string, name: string, { reference }: { reference: string }) => vault.get(reference) ?? Promise.reject(new SecretUnreadable('not_there', `There is nothing for "${name}".`)) }
      const desk = new WebhookDesk({ ...base, keys: w.keys, secrets, sending, plain: true })
      const calls = new WebhookCalls({ ...base, areas: ['finance'], desk, sending, record: w.record, address: 'https://agents.acme.test/', outputOf, taskCallOf })
      return { log, desk, calls, news: new RunNews({ ...base, areas: ['finance'], calling: ['finance'], onCalls: () => calls.wake() }) }
    },
    ends: (scope, { result = 'done', output = null } = {}) =>
      tell(scope, { type: 'run.finished', v: 1, result, output, problem: result === 'done' ? null : { code: 'model.gone', message: 'The model said something about Ada Example.' }, costUsd: '0.10' }),
    async settle({ news, calls }) {
      while (await news.round());
      do await calls.idle()
      while ((await calls.round()) > 0)
    },
    later: (ms) => void (w.clock.at += ms),
  }
}

export const asked: RunEvent = {
  type: 'approval.asked', v: 1, approvalId: 'approval-1', requestKey: 'pay/1', title: 'Pay back 300 EUR to Ada Example', digest: 'c'.repeat(64), role: 'finance-lead', deadline: '2027-01-05T09:00:00.000Z', askedBy: 'over-250',
}
export const decided: RunEvent = {
  type: 'approval.decided', v: 1, approvalId: 'approval-1', requestKey: 'pay/1', result: 'given', people: ['otto'], reason: 'Ada Example is right', askedBy: 'over-250', decisions: [], saw: 'Pay back 300 EUR to Ada Example',
}
