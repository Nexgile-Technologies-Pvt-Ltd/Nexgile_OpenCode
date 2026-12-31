/**
 * The decision record (CNS-5): what a run decided about a person, for which reasons, with which data, and how the person asks for a review.
 * It is made from the record of the run, for the workflows that say that they decide about a person (`decides_about`), and nothing in it
 * was written by a model for this purpose.
 */
import { partsOfResult } from '@nexgile/agent-spec/data-step'
import { checkExpression, checkValue, type ExprReference } from '@nexgile/agent-spec/expr'
import { type AgentPackage, agentOfStep, BY_MODEL, type DataSchema, listsInside, type ObjectData, type Rule, type Step, type StepKind, walkSteps, type Workflow } from '@nexgile/agent-spec/schema'
import { tableOf } from '@nexgile/agent-spec/tables'
import type { Json, JsonObject, KeptEvent, RunEvent } from '../contracts/index.ts'

export interface Said {
  /** The title of the field, or its name in words. */
  name: string
  value: string
}

/** Where a value came from. `start`: it was there when the case began. `fixed`: it stands in the workflow. */
export interface Source {
  kind: 'start' | 'fixed' | StepKind
  title: string | null
}

export type Reason = { at: string } & (
  /**
   * `role`: a person with this role decided by the rule. Null: the rule alone. `variant`: what the variant of its table is called that decided. Left
   * out: the table has none, or the basis of them decided.
   */
  | { kind: 'rule'; title: string; description: string | null; variant?: string; role: string | null; note: string | null; said: Said[] }
  | { kind: 'approval'; title: string; result: 'given' | 'refused' | 'over' | 'withdrawn'; role: string | null; words: string | null }
  /**
   * The way that the workflow took without a rule. Null: none of `ways` was right. `fromAi`: it followed something that an AI had written
   * down.
   */
  | { kind: 'way'; title: string; way: string | null; ways: string[]; fromAi: boolean }
  | { kind: 'action'; title: string; result: 'refused' | 'failed' | 'unknown' }
)

export interface DecisionRecord {
  format: 'nexgile.decision-record/v1'
  areaId: string
  runId: string
  caseKey: string
  isTest: boolean
  package: { name: string; version: string; digest: string }
  workflow: { id: string; title: string; timeZone: string }
  /** About whom, in the words of the package. */
  person: string
  startedAt: string
  endedAt: string
  /** Null: the run ended before anything was decided. */
  decision: { result: string; words: string | null; at: string } | null
  /** What came last: a person, a rule, or the steps of the workflow alone. */
  decidedBy: 'person' | 'rule' | 'steps'
  /** Whether any person looked at the case in this run. */
  aPersonTookPart: boolean
  /** In the order in which they came. The last ones, when there are many. */
  reasons: Reason[]
  moreReasons: number
  data: Array<Said & { from: Source[] }>
  moreData: number
  /** What an AI did in the run. */
  ai: Array<{ title: string; wrote: string[]; models: string[]; times: number }>
  review: { role: string; how: string }
  /** For who works with the record: who decided, by their ids, and the end of the record from which this was made. */
  people: string[]
  record: { events: number; lastDigest: string }
}

export interface DecisionInput {
  areaId: string
  runId: string
  caseKey: string
  isTest: boolean
  package: { name: string; version: string; digest: string }
  startedAt: Date
  endedAt: Date
}

const MOST_REASONS = 20
const MOST_DATA = 100
const MOST_LETTERS = 2000

/** The step in the file: a round of a loop has its number behind it. */
const idOf = (step: string): string => step.split('/')[0]!
/** The step with its places in the loops: the same each time that it is done, and for everything inside an agent. */
const placeOf = (step: string): string => /^[^/]+(?:\/\d+)*/.exec(step)?.[0] ?? step
/** Its places in the loops alone, such as `/2/1`. */
const loopsOf = (step: string): string => placeOf(step).slice(idOf(step).length)
const isAgain = (step: string): boolean => /\/back-\d+$/.test(step)

/** `invoiceId` and `invoice_id` are "Invoice id". */
export function inWords(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** A value as a person reads it. `beside`: the other fields, one of which can hold the currency. */
export function said(value: Json | undefined, schema?: DataSchema, beside: JsonObject = {}): string {
  if (value === null || value === undefined || value === '') return '–'
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (Array.isArray(value)) return value.length === 0 ? '–' : cut(value.map((one) => said(one, schema?.type === 'array' ? schema.items : undefined)).join('; '))
  if (typeof value === 'object') return cut(Object.entries(value).map(([name, one]) => `${nameOf(name, schema)}: ${said(one, schema?.type === 'object' ? own(schema.properties, name) : undefined, value)}`).join(', ')) || '–'
  const money = schema?.type === 'string' ? (schema.currency ?? (schema.currency_field === undefined ? undefined : beside[schema.currency_field])) : undefined
  return cut(typeof money === 'string' ? `${value} ${money}` : String(value))
}
const cut = (text: string): string => (text.length <= MOST_LETTERS ? text : `${text.slice(0, MOST_LETTERS).toWellFormed()}…`)
type RuleDecided = Extract<RunEvent, { type: 'rule.decided' }>
const variantOf = (rule: Rule | undefined, event: RuleDecided) => (event.v === 3 && event.variant !== null ? rule?.table?.variants?.of.find(({ id }) => id === event.variant) : undefined)
/** What the business map says about the row that decided, or about those that did it together. */
function noteOf(rule: Rule | undefined, event: RuleDecided): string | null {
  const rows = event.row === null && event.v !== 1 ? new Set(event.rows) : new Set([event.row])
  const table = rule?.table && tableOf({ ...rule, table: rule.table }, variantOf(rule, event) ?? null)
  const notes = (table?.rows ?? []).flatMap(({ id, note }) => (note !== undefined && rows.has(id) ? [note] : []))
  return notes.length === 0 ? null : notes.join(' ')
}
const own = <T>(all: Readonly<Record<string, T>> | undefined, name: string): T | undefined => (all !== undefined && Object.hasOwn(all, name) ? all[name] : undefined)
const nameOf = (name: string, schema: DataSchema | ObjectData | undefined): string => (schema?.type === 'object' ? own(schema.properties, name)?.title : undefined) ?? inWords(name)
const allSaid = (values: Json, schema: ObjectData | undefined): Said[] =>
  values === null || typeof values !== 'object' || Array.isArray(values) ? [] : Object.entries(values).map(([name, value]) => ({ name: nameOf(name, schema), value: said(value, own(schema?.properties, name), values) }))

/** Reads the events of one run, in their order, and holds only what the document needs. */
export class DecisionReader {
  private readonly steps = new Map<string, Step>()
  /** For each step, what the workflow does when it or one around it fails, with the number of loops around that. */
  private readonly afterFailure = new Map<string, Array<{ steps: readonly Step[]; loops: number }>>()
  /** With the place of the step that each comes from, and what an approval was asked for. */
  private readonly reasons: Array<{ place: string; reason: Reason; requestKey?: string }> = []
  private reasonCount = 0
  /** With the places of the steps that used it. */
  private readonly data = new Map<string, { said: Said & { from: Source[] }; places: Set<string> }>()
  private dataCount = 0
  private readonly ai = new Map<string, DecisionRecord['ai'][number]>()
  private readonly models = new Map<string, Set<string>>()
  private readonly asked = new Map<string, { title: string; role: string }>()
  /** By the key of the request. */
  private readonly tools = new Map<string, { title: string; place: string }>()
  private readonly people = new Set<string>()
  private aPersonTookPart = false
  private decision: DecisionRecord['decision'] = null
  private decidedAt = ''
  private last = { events: 0, lastDigest: '' }

  constructor(
    private readonly pkg: AgentPackage,
    private readonly workflow: Workflow,
  ) {
    walkSteps(workflow, (step) => this.steps.set(step.id, step))
    const walk = (steps: readonly Step[], around: Array<{ steps: readonly Step[]; loops: number }>, loops: number): void => {
      for (const step of steps) {
        const failure = step.kind !== 'end' && typeof step.on_failure === 'object' ? step.on_failure.steps : null
        const own = failure ? [...around, { steps: failure, loops }] : around
        this.afterFailure.set(step.id, own)
        // a step of an `on_failure` does not take back what stands beside it when it goes again
        for (const inside of listsInside(step)) {
          if (inside.steps === failure) walk(failure, around, loops)
          else walk(inside.steps, own, step.kind === 'each' || step.kind === 'repeat' ? loops + 1 : loops)
        }
      }
    }
    walk(workflow.steps, workflow.on_failure ? [{ steps: workflow.on_failure.steps, loops: 0 }] : [], 0)
    if (workflow.on_failure) walk(workflow.on_failure.steps, [], 0)
  }

  add({ number, at, digest, event }: Pick<KeptEvent, 'number' | 'at' | 'digest' | 'event'>): void {
    this.last = { events: number, lastDigest: digest }
    switch (event.type) {
      case 'run.started':
        for (const one of allSaid(event.input, this.workflow.input)) this.used(one, [{ kind: 'start', title: null }], '')
        return
      case 'step.started':
        if (isAgain(event.step)) this.forget(place => place === placeOf(event.step))
        return
      case 'step.retried':
        this.goesAgain(event.step.split('@')[0]!)
        return
      case 'step.finished':
        if (event.result === 'canceled' && event.problem?.code === 'data_changed') this.wentBack(event.step, event.problem.details)
        else this.finished(event.step, event.result, event.output, at)
        return
      case 'model.called':
        if (event.model) this.models.set(idOf(event.step), (this.models.get(idOf(event.step)) ?? new Set()).add(event.model.model))
        return
      case 'rule.decided': {
        const rule = own(this.pkg.rules, event.rule)
        const step = this.steps.get(idOf(event.step))
        if (event.person !== null) this.took(event.person)
        this.because(placeOf(event.step), {
          kind: 'rule', at, title: rule?.title ?? inWords(event.rule), description: rule?.description ?? null,
          ...(event.v === 3 && event.variant !== null && { variant: variantOf(rule, event)?.title ?? inWords(event.variant) }), role: event.by === 'person' ? (rule?.decided_by ?? null) : null,
          note: noteOf(rule, event), said: allSaid(event.output, rule?.output),
        })
        for (const [name, value] of Object.entries(event.input)) {
          const from = this.sourcesOf(step?.kind === 'rule' ? own(step.with, name) : undefined)
          // It is there already, as it was at the start
          if (from.length === 1 && from[0]!.kind === 'start') continue
          this.used({ name: nameOf(name, rule?.input), value: said(value, own(rule?.input.properties, name), event.input) }, from, placeOf(event.step))
        }
        return
      }
      case 'action.asked':
        if (event.tool.kind === 'action') this.tools.set(event.requestKey, { title: own(this.pkg.actions, event.tool.id)?.title ?? inWords(event.tool.id), place: placeOf(event.step) })
        return
      case 'action.refused':
      case 'action.failed':
      case 'action.unknown': {
        const tool = this.tools.get(event.requestKey)
        const last = this.reasons.at(-1)?.reason
        // Why stands in the record. For the person it only matters that it did not happen, and after a no they know it
        if (tool && !(last?.kind === 'approval' && last.result !== 'given')) this.because(tool.place, { kind: 'action', at, title: tool.title, result: event.type === 'action.refused' ? 'refused' : event.type === 'action.failed' ? 'failed' : 'unknown' })
        return
      }
      case 'approval.asked':
        this.asked.set(event.approvalId, { title: event.title, role: event.role })
        return
      case 'approval.decided': {
        const asked = this.asked.get(event.approvalId)
        for (const { person } of event.decisions) this.took(person)
        // when people were asked more than once about the same, the last word counts
        this.drop(({ requestKey }) => requestKey === event.requestKey)
        this.because(placeOf(event.requestKey), { kind: 'approval', at, title: asked?.title ?? '', result: event.result, role: asked?.role ?? null, words: event.reason }, event.requestKey)
        return
      }
      case 'question.answered':
        if (event.person !== null) this.took(event.person)
        return
      default:
    }
  }

  result(input: DecisionInput): DecisionRecord {
    const { workflow } = this
    const { person, review } = workflow.decides_about!
    const { startedAt, endedAt, ...rest } = input
    const last = this.reasons.at(-1)?.reason
    const decidedBy = last === undefined || last.kind === 'way' ? 'steps' : last.kind === 'rule' && last.role === null ? 'rule' : last.kind === 'action' ? this.beforeActions() : 'person'
    return {
      format: 'nexgile.decision-record/v1', ...rest,
      workflow: { id: workflow.id, title: workflow.title, timeZone: workflow.time_zone },
      person, startedAt: startedAt.toISOString(), endedAt: endedAt.toISOString(),
      decision: this.decision, decidedBy, aPersonTookPart: this.aPersonTookPart,
      reasons: this.reasons.map(({ reason }) => reason), moreReasons: this.reasonCount - this.reasons.length,
      data: [...this.data.values()].map(({ said: one }) => one), moreData: this.dataCount - this.data.size,
      ai: [...this.ai].map(([step, one]) => ({ ...one, models: [...(this.models.get(step) ?? [])].sort() })),
      review: { role: review.by, how: review.how },
      people: [...this.people].sort(),
      record: this.last,
    }
  }

  /** An action that did not happen decides nothing: what counts is why it was tried. */
  private beforeActions(): DecisionRecord['decidedBy'] {
    const last = this.reasons.findLast(({ reason: { kind } }) => kind !== 'action')?.reason
    return last === undefined || last.kind === 'way' ? 'steps' : last.kind === 'rule' && last.role === null ? 'rule' : 'person'
  }

  private finished(name: string, result: string, output: Json, at: string): void {
    const step = this.steps.get(idOf(name))
    // It was needed the last time and is not any more
    if (step && result === 'skipped' && isAgain(name)) this.forget(this.isIn([[step]], loopsOf(name)))
    if (!step || result !== 'done') return
    // It had failed before, a person let it go again, and now it has happened
    if (step.kind === 'action') this.drop(({ place, reason }) => place === placeOf(name) && reason.kind === 'action')
    const fields = output !== null && typeof output === 'object' && !Array.isArray(output) ? output : {}
    if (step.kind === 'end') {
      this.decision = { result: step.result, words: typeof fields.message === 'string' ? fields.message : null, at }
      this.decidedAt = placeOf(name)
    } else if (BY_MODEL.has(step.kind)) {
      const known = this.ai.get(step.id)
      if (known) known.times++
      else this.ai.set(step.id, { title: step.title, wrote: this.wroteIn(step, fields), models: [], times: 1 })
    } else if (step.kind === 'choose') {
      if (isAgain(name)) this.forget(this.isIn([...step.branches.filter(({ id }) => id !== fields.branch), ...(step.otherwise && fields.branch !== 'otherwise' ? [step.otherwise] : [])].map(({ steps }) => steps), loopsOf(name)))
      const references = step.branches.flatMap(({ when }) => checkExpression(when, { steps: {} }, { result: ['boolean'] }).references)
      // The rule before it is a reason already, and this only follows from it
      if (this.kindsOf(references).includes('rule')) return
      const way = step.branches.find(({ id }) => id === fields.branch)?.title ?? step.otherwise?.title ?? null
      // Nothing was the case, and nothing came of it
      if (way === null && (step.otherwise?.steps.length ?? 0) === 0) return
      this.because(placeOf(name), { kind: 'way', at, title: step.title, way, ways: step.branches.map(({ title }) => title), fromAi: this.kindsOf(references).some((kind) => kind !== null && BY_MODEL.has(kind as StepKind)) })
    }
  }

  /** The names of what an AI has written down in this step. The answers that were not used, and the numbers of the entries, say nothing to the person. */
  private wroteIn(step: Step, fields: JsonObject): string[] {
    const agent = agentOfStep(step)
    if (agent === null) return Object.keys(fields).filter((field) => field !== 'scores' && field !== 'said').map((field) => inWords(field))
    const written = step.kind === 'improve' ? fields.best : step.kind === 'plan' || step.kind === 'computer' || step.kind === 'workbench' ? fields.result : fields
    const answer = written !== null && typeof written === 'object' && !Array.isArray(written) ? written : {}
    return Object.keys(answer).map((field) => nameOf(field, own(this.pkg.agents, agent)?.output))
  }

  /**
   * The run went back from this action, because the data had changed since it was read. What was decided with the old data decides nothing any
   * more: a step that is done again tells that itself, and what comes after it may never be reached.
   */
  private wentBack(name: string, details: Json | undefined): void {
    const again = details !== null && typeof details === 'object' && !Array.isArray(details) && Array.isArray(details.readAgain) ? details.readAgain : []
    const loops = loopsOf(name)
    this.forget(place => place === placeOf(name) || again.some(id => place === `${String(id)}${loops}`))
    if (`${loopsOf(this.decidedAt)}/`.startsWith(`${loops}/`)) this.decision = null
  }

  /** A person let a failed step go again: what was decided because it had failed decides nothing any more. */
  private goesAgain(name: string): void {
    for (const { steps, loops } of this.afterFailure.get(idOf(name)) ?? []) {
      const isThere = this.isIn([steps], loopsOf(name).split('/').slice(0, loops + 1).join('/'))
      this.forget(isThere)
      if (isThere(this.decidedAt)) this.decision = null
    }
    // It asks for everything anew
    if (['agent', 'improve', 'plan', 'computer', 'workbench'].includes(this.steps.get(idOf(name))?.kind ?? '')) {
      this.drop(({ place, reason }) => place === placeOf(name) && ((reason.kind === 'action' && reason.result !== 'unknown') || (reason.kind === 'approval' && reason.result !== 'given')))
    }
  }

  /** Whether a place is one of the steps in these lists, in the same item or round: `loops` are the places in the loops around the lists. */
  private isIn(lists: ReadonlyArray<readonly Step[]>, loops: string): (place: string) => boolean {
    const ids = new Set<string>()
    const walk = (steps: readonly Step[]): void => {
      for (const step of steps) {
        ids.add(step.id)
        for (const inside of listsInside(step)) walk(inside.steps)
      }
    }
    for (const list of lists) walk(list)
    return place => ids.has(idOf(place)) && `${loopsOf(place)}/`.startsWith(`${loops}/`)
  }

  private drop(isIt: (one: (typeof this.reasons)[number]) => boolean): void {
    const left = this.reasons.filter(one => !isIt(one))
    this.reasonCount -= this.reasons.length - left.length
    this.reasons.splice(0, this.reasons.length, ...left)
  }

  private forget(isIt: (place: string) => boolean): void {
    this.drop(({ place }) => isIt(place))
    for (const [key, { places }] of this.data) {
      for (const place of places) if (isIt(place)) places.delete(place)
      if (places.size > 0) continue
      this.data.delete(key)
      this.dataCount--
    }
  }

  private because(place: string, reason: Reason, requestKey?: string): void {
    this.reasonCount++
    this.reasons.push({ place, reason, ...(requestKey !== undefined && { requestKey }) })
    if (this.reasons.length > MOST_REASONS) this.reasons.shift()
  }

  private used(one: Said, from: Source[], place: string): void {
    const key = JSON.stringify([one, from])
    const known = this.data.get(key)
    if (known) return void known.places.add(place)
    this.dataCount++
    if (this.data.size < MOST_DATA) this.data.set(key, { said: { ...one, from }, places: new Set([place]) })
  }

  private took(person: string): void {
    this.aPersonTookPart = true
    this.people.add(person)
  }

  private kindsOf(references: readonly ExprReference[]): Array<StepKind | undefined> {
    return this.behind(references).map(({ reference }) => (reference.root === 'steps' ? this.steps.get(reference.step)?.kind : undefined))
  }

  /** These, and what stands behind them: a step `data` or a script only calculates with what others gave, and a file is written from it, so what an AI wrote down is still from an AI. */
  private behind(references: readonly ExprReference[], seen: Set<string> = new Set()): ExprReference[] {
    return references.flatMap((one) => {
      const { reference } = one
      const step = reference.root === 'steps' ? this.steps.get(reference.step) : undefined
      if (step?.kind === 'script' && !seen.has(step.id)) {
        seen.add(step.id)
        return [one, ...this.behind(checkValue((step.with ?? {}) as Json, { steps: {} }).references, seen)]
      }
      if (step?.kind === 'write-file' && !seen.has(step.id)) {
        seen.add(step.id)
        return [one, ...this.behind(checkValue([step.with ?? {}, step.rows ?? null, step.value ?? null] as Json, { steps: {} }).references, seen)]
      }
      // whatever it does with a key, it is about this value
      if (step?.kind === 'protect' && !seen.has(step.id)) {
        seen.add(step.id)
        return [one, ...this.behind(checkValue(step.value as Json, { steps: {} }).references, seen)]
      }
      // what stands there now is what this step has taken from others
      if (step?.kind === 'remember' && !seen.has(step.id)) {
        seen.add(step.id)
        return [one, ...this.behind(checkValue(step.set ?? step.put ?? step.add ?? null, { steps: {} }).references, seen)]
      }
      // the key of a document is made of what this step has taken from others. The rest says the base
      if (step?.kind === 'keep-in-knowledge' && !seen.has(step.id)) {
        seen.add(step.id)
        return [one, ...this.behind(checkValue([step.items ?? null, step.key] as Json, { steps: {} }).references.filter(({ reference: { root } }) => root === 'steps' || root === 'input'), seen)]
      }
      if (step?.kind !== 'data' || reference.root !== 'steps') return [one]
      const all = Object.keys(step.results)
      const names = all.filter((name) => name === reference.path[0])
      const parts = (names.length > 0 ? names : all).filter((name) => !seen.has(`${step.id}.${name}`)).flatMap((name) => {
        seen.add(`${step.id}.${name}`)
        return partsOfResult(name, step.results[name]!)
      })
      // an item inside of it is one of a list that is named beside it
      const inside = parts.flatMap(({ text }) => checkExpression(text, { steps: {} }).references).filter(({ reference: { root } }) => root === 'steps' || root === 'input')
      return [one, ...this.behind(inside, seen)]
    })
  }

  private sourcesOf(value: Json | undefined): Source[] {
    if (value === undefined) return [{ kind: 'fixed', title: null }]
    const { references } = checkValue(value, { steps: {} })
    const sources = this.behind(references).map(({ reference }): Source => {
      const step = reference.root === 'steps' ? this.steps.get(reference.step) : undefined
      if (reference.root === 'kept') return { kind: 'remember', title: this.workflow.kept?.[reference.name]?.description ?? inWords(reference.name) }
      return step ? { kind: step.kind, title: step.title } : { kind: 'start', title: null }
    })
    return sources.length === 0 ? [{ kind: 'fixed', title: null }] : [...new Map(sources.map((source) => [JSON.stringify(source), source])).values()]
  }
}
