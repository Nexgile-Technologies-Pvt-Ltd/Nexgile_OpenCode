import type { PlanTalk, SaidByPerson } from '../plans/talk.ts'
import type { RunScope } from '../contracts/index.ts'
import { known, type MemoryRecord } from './memory-record.ts'

/** What people say to an agent that plans its work, from the record in memory. `tell` and `stop` are what a page does. */
export class MemoryPlanTalk implements PlanTalk {
  constructor(private readonly record: MemoryRecord) {}

  async heard({ areaId, runId }: RunScope, step: string, after: number): Promise<{ said: SaidByPerson[]; last: number }> {
    const events = this.record.events.filter((one) => one.areaId === areaId && one.runId === runId && one.number > after)
    const said = events.flatMap(({ number, event: any }): SaidByPerson[] => {
      const event = known(any)
      if (event.type === 'plan.told' && event.step === step) return [{ number, kind: 'told', words: event.words }]
      return event.type === 'job.stopped' && event.step.startsWith(`${step}/`) ? [{ number, kind: 'stopped', worker: event.step }] : []
    })
    return { said, last: events.at(-1)?.number ?? after }
  }

  async end(scope: RunScope, { agent, after, event }: Parameters<PlanTalk['end']>[1]): Promise<boolean> {
    const eventKey = `plan.ended:${event.step}`
    if (!this.record.events.some((one) => one.runId === scope.runId && one.eventKey === eventKey) && (await this.heard(scope, event.step, after)).said.some(({ kind }) => kind === 'told')) return false
    await this.record.append({ scope, eventKey, actor: { kind: 'agent', id: agent }, event })
    return true
  }

  async tell(scope: RunScope, step: string, words: string): Promise<void> {
    await this.record.append({ scope, eventKey: `plan.told:${step}:${words}`, actor: { kind: 'person', id: 'mia' }, event: { type: 'plan.told', v: 1, step, person: 'mia', words } })
  }
  async stop(scope: RunScope, worker: string): Promise<void> {
    await this.record.append({ scope, eventKey: `job.stopped:${worker}`, actor: { kind: 'person', id: 'mia' }, event: { type: 'job.stopped', v: 1, step: worker, person: 'mia' } })
  }
}
