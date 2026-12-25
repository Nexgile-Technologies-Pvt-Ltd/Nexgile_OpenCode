/** How far a try is, step by step, for the person who watches it: made of the rows of its steps and of the events of its record. */
import type { AgentPackage, ObjectData, Step } from '@nexgile/agent-spec/schema'
import { walkSteps } from '@nexgile/agent-spec/schema'
import { TRY_LIMITS as L, type TryAsk, type TryStep, type TryTool, type TryValue } from '@nexgile/agent-spec/studio-link'
import type { Approval, ApprovalState, Decimal, Json, KeptEvent, Question } from '../contracts/index.ts'
import { whoOf } from '../people/index.ts'
import { sum } from '../models/decimal.ts'
import type { StoredRunRecord } from '../record/index.ts'
import { innerRunId } from '../runs/index.ts'
import { type AreaTx, getRun, type Kept, listSteps, type RunRow, type StepRow, type Store } from '../store/index.ts'

export interface StepsOptions {
  store: Store
  record: Pick<StoredRunRecord, 'read'>
  approvals: { get(areaId: string, id: string): Promise<Approval | null> }
  questions: { get(areaId: string, id: string): Promise<Question | null> }
}

/** Between two steps of one try, as in `pay>check`. */
const INSIDE = '>'
const EVENTS_AT_ONCE = 500

/** What a step waits for, and which run and which key it has in the record. */
export interface StepPlace {
  runId: string
  key: string
  step: Step | null
}

/** What the events say about one step. */
interface Told {
  rules: TryStep['rules']
  models: TryStep['models']
  tools: Map<string, TryTool>
  asks: Map<string, TryAsk>
  leftOut: number
  /** Whether it has begun here, or only stands in the record as done. */
  hasBegun: boolean
}
const nothingTold = (): Told => ({ rules: [], models: [], tools: new Map(), asks: new Map(), leftOut: 0, hasBegun: false })

export class TrySteps {
  private after = 0
  private readonly told = new Map<string, Told>()
  /** The step of each request to the gateway. */
  private readonly stepOf = new Map<string, string>()
  private readonly open = new Map<string, { kind: 'approval' | 'question'; step: string; /** The one of the package: the request went to the testers. */ role: string }>()
  /** What was given last, and the sign of the rows that it was made of. */
  private readonly given = new Map<string, string>()
  private readonly inner = new Map<string, TrySteps>()
  private readonly defined: ReadonlyMap<string, Step>

  constructor(
    private readonly options: StepsOptions,
    private readonly pkg: AgentPackage,
    private readonly of: { areaId: string; runId: string; workflow: string; prefix?: string },
  ) {
    const found = new Map<string, Step>()
    walkSteps(pkg.workflows[of.workflow] ?? { steps: [] }, (step) => void found.set(step.id, step))
    this.defined = found
  }

  /** The run, what it cost with all runs that its steps have started, and the steps that are not any more as they were given last, in the order in which they began. */
  async news(): Promise<{ run: RunRow; costUsd: Decimal; steps: TryStep[] }> {
    const { store, record } = this.options
    const { areaId, runId, prefix = '' } = this.of
    // the rows first: what the record says after them comes again with the next look
    const { run, rows } = await store.inArea(areaId, async (tx: AreaTx) => ({ run: (await getRun(tx, runId))!, rows: await listSteps(tx, runId) }), 'tries.steps')
    const touched = new Set<string>()
    for (;;) {
      const events = await record.read({ areaId, runId, after: this.after, limit: EVENTS_AT_ONCE })
      for (const event of events) this.take(event, touched)
      this.after = events.at(-1)?.number ?? this.after
      if (events.length < EVENTS_AT_ONCE) break
    }
    await this.lookAtAsks(touched)

    const last = new Map<string, StepRow>()
    for (const row of rows) if ((last.get(row.key)?.attempt ?? 0) < row.attempt) last.set(row.key, row)
    const steps: TryStep[] = []
    const costs = [run.costUsd]
    for (const row of last.values()) {
      const sign = JSON.stringify([row.attempt, row.state, row.output, row.error, row.costUsd, row.endedAt])
      if (touched.has(row.key) || this.given.get(row.key) !== sign) {
        this.given.set(row.key, sign)
        steps.push(await this.view(row, `${prefix}${row.key}`))
      }
      if (row.kind !== 'workflow') continue
      const step = this.defined.get(row.step)
      const innerId = innerRunId(runId, row.key)
      if (step?.kind !== 'workflow' || (!this.inner.has(row.key) && !(await store.inArea(areaId, (tx) => getRun(tx, innerId), 'tries.inner')))) continue
      let one = this.inner.get(row.key)
      if (!one) this.inner.set(row.key, (one = new TrySteps(this.options, this.pkg, { areaId, runId: innerId, workflow: step.workflow, prefix: `${prefix}${row.key}${INSIDE}` })))
      const inside = await one.news()
      steps.push(...inside.steps)
      costs.push(inside.costUsd)
    }
    return { run, costUsd: sum(costs), steps }
  }

  /** The run and the step behind a key as `news` gives it. Null: it is none of this try. */
  find(key: string): StepPlace | null {
    if (this.given.has(key)) return { runId: this.of.runId, key, step: this.defined.get(key.split('/')[0]!) ?? null }
    for (const [outer, inside] of this.inner) if (key.startsWith(`${outer}${INSIDE}`)) return inside.find(key.slice(outer.length + INSIDE.length))
    return null
  }

  /** Whether something that this try asked has this id. */
  hasAsked(id: string): boolean {
    return [...this.told.values()].some(({ asks }) => asks.has(id)) || [...this.inner.values()].some((one) => one.hasAsked(id))
  }

  // --- Events -----------------------------------------------------------------------------------------------------------------------------

  private take({ event }: KeptEvent, touched: Set<string>): void {
    const about = (step: string): Told => {
      touched.add(step)
      let told = this.told.get(step)
      if (!told) this.told.set(step, (told = nothingTold()))
      return told
    }
    const toolOf = (requestKey: string): { told: Told; tool: TryTool } | null => {
      const step = this.stepOf.get(requestKey)
      const tool = step === undefined ? undefined : this.told.get(step)?.tools.get(requestKey)
      return tool ? { told: about(step!), tool } : null
    }
    switch (event.type) {
      case 'step.started':
        about(event.step).hasBegun = true
        return
      case 'step.retried':
      case 'step.finished':
        about(event.step)
        return
      case 'rule.decided':
        return add(about(event.step), 'rules', { rule: event.rule, by: event.by, row: event.row?.slice(0, 300) ?? null, output: shown(event.output, L.toolValueBytes) })
      case 'model.called':
        return add(about(event.step), 'models', {
          role: event.role, model: event.model && event.model.model, costUsd: event.costUsd, failure: event.failure,
          inputTokens: event.usage ? event.usage.input + event.usage.cacheRead + event.usage.cacheWrite : 0, outputTokens: event.usage?.output ?? 0,
        })
      case 'action.asked': {
        const told = about(event.step)
        this.stepOf.set(event.requestKey, event.step)
        told.tools.set(event.requestKey, { key: event.requestKey, kind: event.tool.kind, id: event.tool.id, input: shown(event.input, L.toolValueBytes), state: 'asked', output: null, problem: null })
        keepNewest(told, told.tools)
        return
      }
      case 'action.done': {
        const found = toolOf(event.requestKey)
        if (found) Object.assign(found.tool, { state: 'done', output: shown(event.output, L.toolValueBytes), problem: null } satisfies Partial<TryTool>)
        return
      }
      case 'action.refused':
      case 'action.failed':
      case 'action.unknown': {
        const found = toolOf(event.requestKey)
        if (found) Object.assign(found.tool, { state: event.type.slice('action.'.length) as TryTool['state'], problem: said(event.problem) } satisfies Partial<TryTool>)
        return
      }
      case 'approval.asked':
        this.open.set(event.approvalId, { kind: 'approval', step: this.stepBehind(event.requestKey), role: whoOf(event.role) })
        return
      case 'approval.decided':
        about(this.stepBehind(event.requestKey))
        return
      case 'question.asked':
        this.open.set(event.questionId, { kind: 'question', step: this.stepBehind(event.step), role: whoOf(event.role) })
        return
    }
  }

  /** The step that a request belongs to: its key begins with that of the step. */
  private stepBehind(requestKey: string): string {
    const parts = requestKey.split('/')
    for (let size = parts.length; size > 0; size--) {
      const key = parts.slice(0, size).join('/')
      if (this.told.has(key)) return key
    }
    return this.stepOf.get(requestKey) ?? parts[0]!
  }

  /** Reads again what is open: one of two people may have said yes, and no event says so. */
  private async lookAtAsks(touched: Set<string>): Promise<void> {
    const { approvals, questions } = this.options
    const { areaId } = this.of
    for (const [id, { kind, step, role }] of this.open) {
      const ask = kind === 'approval' ? await approvals.get(areaId, id).then((one) => one && approvalAsk(one, role)) : await questions.get(areaId, id).then((one) => one && questionAsk(one, role))
      if (!ask) continue
      let told = this.told.get(step)
      if (!told) this.told.set(step, (told = nothingTold()))
      if (!Bun.deepEquals(told.asks.get(id), ask)) {
        told.asks.set(id, ask)
        keepNewest(told, told.asks)
        touched.add(step)
      }
      if (ask.state !== 'open') this.open.delete(id)
    }
  }

  // --- One step ---------------------------------------------------------------------------------------------------------------------------

  private async view(row: StepRow, key: string): Promise<TryStep> {
    const told = this.told.get(row.key) ?? nothingTold()
    const { rules, models, tools, asks, leftOut, hasBegun } = told
    const step = this.defined.get(row.step)
    // what is done and has never begun was taken over: only a step that is skipped has no begin in a run of its own
    const state = row.state === 'done' && !hasBegun ? 'taken_over' : row.state
    return {
      key, id: row.step, kind: row.kind, state, startedAt: state === 'taken_over' || state === 'skipped' ? null : row.startedAt.toISOString(), endedAt: row.endedAt?.toISOString() ?? null,
      input: await this.value(row.input), output: row.state === 'done' || row.state === 'failed' ? await this.value(row.output) : null,
      problem: row.error && said(row.error), costUsd: row.costUsd, rules: [...rules], models: [...models], tools: [...tools.values()].map((one) => ({ ...one })), asks: [...asks.values()], leftOut,
      waits: row.state !== 'waiting' || step?.kind !== 'wait' ? null : step.event === undefined ? { for: 'time' } : { for: 'event', event: step.event, brings: (step.output ?? NOTHING) as unknown as Record<string, unknown> },
    }
  }

  private async value(kept: Kept | undefined): Promise<TryValue | null> {
    return kept === undefined ? null : shown((await this.options.store.load(this.of.areaId, kept)) as Json, L.valueBytes)
  }
}

const NOTHING: ObjectData = { type: 'object', properties: {} }

/** A value to look at: whole, or its beginning. */
export function shown(value: Json, most: number): TryValue {
  const text = JSON.stringify(value)
  const bytes = Buffer.byteLength(text)
  // a sign can have been cut in the middle at the end
  return bytes <= most ? { value } : { cut: new TextDecoder().decode(Buffer.from(text).subarray(0, most)).replace(/\uFFFD+$/, ''), bytes }
}

const said = ({ code, message }: { code: string; message: string }) => ({ code: code.slice(0, 100), message: message.slice(0, L.text) })

function add<K extends 'rules' | 'models'>(told: Told, what: K, entry: Told[K][number]): void {
  const all = told[what] as Array<Told[K][number]>
  all.push(entry)
  if (all.length > L.perStep) {
    all.shift()
    told.leftOut++
  }
}
function keepNewest(told: Told, all: Map<string, unknown>): void {
  if (all.size <= L.perStep) return
  all.delete(all.keys().next().value!)
  told.leftOut++
}

const APPROVAL_STATES: Record<ApprovalState, TryAsk['state']> = { open: 'open', given: 'given', used: 'given', refused: 'refused', over: 'over', withdrawn: 'withdrawn' }

function approvalAsk({ approvalId, request, state, decisions }: Approval, role: string): TryAsk {
  return {
    id: approvalId, role, title: request.title.slice(0, L.text), until: request.people.end, state: APPROVAL_STATES[state],
    about: {
      kind: 'approval', action: request.actionId, input: shown(request.input, L.toolValueBytes), amount: request.amount, effect: request.effect, askedBy: request.askedBy, because: request.because?.slice(0, L.text) ?? null,
      given: decisions.filter(({ answer }) => answer === 'yes').length, needed: request.twoPeople ? 2 : 1,
    },
  }
}

const questionAsk = ({ questionId, request, state }: Question, role: string): TryAsk => ({
  id: questionId, role, title: request.title.slice(0, L.text), until: request.people.end, state,
  about: { kind: 'question', text: request.text.slice(0, L.text), form: request.form, details: (request.details ?? {}) as Record<string, unknown> },
})
