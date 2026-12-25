/**
 * The decision record (CNS-5): what a run decided about a person, for which reasons, with which data, and how the person asks for a review.
 * It is made from the record of the run, for the workflows that say that they decide about a person (`decides_about`), and nothing in it
 * was written by a model for this purpose.
 */
import { checkExpression, checkValue, type ExprReference } from '@nexgile/agent-spec/expr'
import { type AgentPackage, type DataSchema, type ObjectData, type Step, type StepKind, walkSteps, type Workflow } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, KeptEvent } from '../contracts/index.ts'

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
  /** `role`: a person with this role decided by the rule. Null: the rule alone. */
  | { kind: 'rule'; title: string; description: string | null; role: string | null; note: string | null; said: Said[] }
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
const own = <T>(all: Readonly<Record<string, T>> | undefined, name: string): T | undefined => (all !== undefined && Object.hasOwn(all, name) ? all[name] : undefined)
const nameOf = (name: string, schema: DataSchema | ObjectData | undefined): string => (schema?.type === 'object' ? own(schema.properties, name)?.title : undefined) ?? inWords(name)
const allSaid = (values: Json, schema: ObjectData | undefined): Said[] =>
  values === null || typeof values !== 'object' || Array.isArray(values) ? [] : Object.entries(values).map(([name, value]) => ({ name: nameOf(name, schema), value: said(value, own(schema?.properties, name), values) }))

/** Reads the events of one run, in their order, and holds only what the document needs. */
export class DecisionReader {
  private readonly steps = new Map<string, Step>()
  private readonly reasons: Reason[] = []
  private reasonCount = 0
  private readonly data = new Map<string, Said & { from: Source[] }>()
  private dataCount = 0
  private readonly ai = new Map<string, DecisionRecord['ai'][number]>()
  private readonly models = new Map<string, Set<string>>()
  private readonly asked = new Map<string, { title: string; role: string }>()
  private readonly tools = new Map<string, string>()
  private readonly people = new Set<string>()
  private aPersonTookPart = false
  private decision: DecisionRecord['decision'] = null
  private last = { events: 0, lastDigest: '' }

  constructor(
    private readonly pkg: AgentPackage,
    private readonly workflow: Workflow,
  ) {
    walkSteps(workflow, (step) => this.steps.set(step.id, step))
  }

  add({ number, at, digest, event }: Pick<KeptEvent, 'number' | 'at' | 'digest' | 'event'>): void {
    this.last = { events: number, lastDigest: digest }
    switch (event.type) {
      case 'run.started':
        for (const one of allSaid(event.input, this.workflow.input)) this.used(one, [{ kind: 'start', title: null }])
        return
      case 'step.finished': return this.finished(event.step, event.result, event.output, at)
      case 'model.called':
        if (event.model) this.models.set(idOf(event.step), (this.models.get(idOf(event.step)) ?? new Set()).add(event.model.model))
        return
      case 'rule.decided': {
        const rule = own(this.pkg.rules, event.rule)
        const step = this.steps.get(idOf(event.step))
        if (event.person !== null) this.took(event.person)
        this.because({
          kind: 'rule', at, title: rule?.title ?? inWords(event.rule), description: rule?.description ?? null, role: event.by === 'person' ? (rule?.decided_by ?? null) : null,
          note: rule?.table?.rows.find(({ id }) => id === event.row)?.note ?? null, said: allSaid(event.output, rule?.output),
        })
        for (const [name, value] of Object.entries(event.input)) {
          const from = this.sourcesOf(step?.kind === 'rule' ? own(step.with, name) : undefined)
          // It is there already, as it was at the start
          if (from.length === 1 && from[0]!.kind === 'start') continue
          this.used({ name: nameOf(name, rule?.input), value: said(value, own(rule?.input.properties, name), event.input) }, from)
        }
        return
      }
      case 'action.asked':
        if (event.tool.kind === 'action') this.tools.set(event.requestKey, own(this.pkg.actions, event.tool.id)?.title ?? inWords(event.tool.id))
        return
      case 'action.refused':
      case 'action.failed':
      case 'action.unknown': {
        const title = this.tools.get(event.requestKey)
        const last = this.reasons.at(-1)
        // Why stands in the record. For the person it only matters that it did not happen, and after a no they know it
        if (title !== undefined && !(last?.kind === 'approval' && last.result !== 'given')) this.because({ kind: 'action', at, title, result: event.type === 'action.refused' ? 'refused' : event.type === 'action.failed' ? 'failed' : 'unknown' })
        return
      }
      case 'approval.asked':
        this.asked.set(event.approvalId, { title: event.title, role: event.role })
        return
      case 'approval.decided': {
        const asked = this.asked.get(event.approvalId)
        for (const { person } of event.decisions) this.took(person)
        this.because({ kind: 'approval', at, title: asked?.title ?? '', result: event.result, role: asked?.role ?? null, words: event.reason })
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
    const last = this.reasons.at(-1)
    const decidedBy = last === undefined || last.kind === 'way' ? 'steps' : last.kind === 'rule' && last.role === null ? 'rule' : last.kind === 'action' ? this.beforeActions() : 'person'
    return {
      format: 'nexgile.decision-record/v1', ...rest,
      workflow: { id: workflow.id, title: workflow.title, timeZone: workflow.time_zone },
      person, startedAt: startedAt.toISOString(), endedAt: endedAt.toISOString(),
      decision: this.decision, decidedBy, aPersonTookPart: this.aPersonTookPart,
      reasons: this.reasons, moreReasons: this.reasonCount - this.reasons.length,
      data: [...this.data.values()], moreData: this.dataCount - this.data.size,
      ai: [...this.ai].map(([step, one]) => ({ ...one, models: [...(this.models.get(step) ?? [])].sort() })),
      review: { role: review.by, how: review.how },
      people: [...this.people].sort(),
      record: this.last,
    }
  }

  /** An action that did not happen decides nothing: what counts is why it was tried. */
  private beforeActions(): DecisionRecord['decidedBy'] {
    const last = this.reasons.findLast(({ kind }) => kind !== 'action')
    return last === undefined || last.kind === 'way' ? 'steps' : last.kind === 'rule' && last.role === null ? 'rule' : 'person'
  }

  private finished(name: string, result: string, output: Json, at: string): void {
    const step = this.steps.get(idOf(name))
    if (!step || result !== 'done') return
    const fields = output !== null && typeof output === 'object' && !Array.isArray(output) ? output : {}
    if (step.kind === 'end') {
      this.decision = { result: step.result, words: typeof fields.message === 'string' ? fields.message : null, at }
    } else if (step.kind === 'agent') {
      const known = this.ai.get(step.id)
      const agent = own(this.pkg.agents, step.agent)
      if (known) known.times++
      else this.ai.set(step.id, { title: step.title, wrote: Object.keys(fields).map((field) => nameOf(field, agent?.output)), models: [], times: 1 })
    } else if (step.kind === 'choose') {
      const references = step.branches.flatMap(({ when }) => checkExpression(when, { steps: {} }, { result: ['boolean'] }).references)
      // The rule before it is a reason already, and this only follows from it
      if (this.kindsOf(references).includes('rule')) return
      const way = step.branches.find(({ id }) => id === fields.branch)?.title ?? step.otherwise?.title ?? null
      // Nothing was the case, and nothing came of it
      if (way === null && (step.otherwise?.steps.length ?? 0) === 0) return
      this.because({ kind: 'way', at, title: step.title, way, ways: step.branches.map(({ title }) => title), fromAi: this.kindsOf(references).includes('agent') })
    }
  }

  private because(reason: Reason): void {
    this.reasonCount++
    this.reasons.push(reason)
    if (this.reasons.length > MOST_REASONS) this.reasons.shift()
  }

  private used(one: Said, from: Source[]): void {
    const key = JSON.stringify([one, from])
    if (this.data.has(key)) return
    this.dataCount++
    if (this.data.size < MOST_DATA) this.data.set(key, { ...one, from })
  }

  private took(person: string): void {
    this.aPersonTookPart = true
    this.people.add(person)
  }

  private kindsOf(references: readonly ExprReference[]): Array<StepKind | undefined> {
    return references.map(({ reference }) => (reference.root === 'steps' ? this.steps.get(reference.step)?.kind : undefined))
  }

  private sourcesOf(value: Json | undefined): Source[] {
    if (value === undefined) return [{ kind: 'fixed', title: null }]
    const { references } = checkValue(value, { steps: {} })
    const sources = references.map(({ reference }): Source => {
      const step = reference.root === 'steps' ? this.steps.get(reference.step) : undefined
      return step ? { kind: step.kind, title: step.title } : { kind: 'start', title: null }
    })
    return sources.length === 0 ? [{ kind: 'fixed', title: null }] : [...new Map(sources.map((source) => [JSON.stringify(source), source])).values()]
  }
}
