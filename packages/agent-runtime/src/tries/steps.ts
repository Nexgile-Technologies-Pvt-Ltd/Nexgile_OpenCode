/**
 * How far a try is, step by step, for the person who watches it: made of the rows of its steps and of the events of its record. A helper of an
 * agent has no row. All that is known of it stands in the record, under a key below that of the step: `assess/clerk/1`.
 */
import { namedWay } from '@nexgile/agent-ontology/questions'
import type { AgentPackage, ObjectData, ScriptLanguage, Step } from '@nexgile/agent-spec/schema'
import { agentOfStep, walkSteps } from '@nexgile/agent-spec/schema'
import { CHAT_STEP } from '@nexgile/agent-spec/chats'
import { askLinesOf, linesOf } from '@nexgile/agent-spec/claims'
import { startOf, startOfMaybe } from '@nexgile/agent-spec/cut'
import { stateOfJob, ToldPlan, type ToldVersion, workerIn } from '@nexgile/agent-spec/plans'
import { shownBefore, type ShownBeforeView } from '@nexgile/agent-spec/shown-before'
import { MOST_ROWS_SAID, placeOfKey, TRY_LIMITS as L, TRY_TOLD, trySheetKey, type TryAnswer, type TryAsk, type TryCode, type TryComputer, type TryFit, type TryLists, type TryPlan, type TryProposed, type TrySentences, type TryStep, type TryTool, type TryValue, type TryWorkbench } from '@nexgile/agent-spec/studio-link'
import { errorIn } from '../code/index.ts'
import { fileIdsIn } from '../files/index.ts'
import type { Approval, ApprovalState, AskShare, Clock, Decimal, DeedShare, Json, JsonObject, KeptEvent, Question, RunEvent } from '../contracts/index.ts'
import { fieldOfComputer } from '../computers/index.ts'
import { personIn, roleOfPlayed, whoOf } from '../people/index.ts'
import { sum } from '../models/decimal.ts'
import { allTexts, type RuntimeKeys, sourcesAsked, type StoredRunRecord } from '../record/index.ts'
import { innerRunId } from '../runs/index.ts'
import { type AreaTx, costOfOthers, getFile, getQuestionFile, getRun, type Kept, listComputers, listSteps, listWorkbenches, stateOfComputer, stateOfWorkbench, type RunRow, type StepRow, type Store } from '../store/index.ts'
import { type AnswerLook, AnswerOfTry } from './answer.ts'

export interface StepsOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  record: Pick<StoredRunRecord, 'each'>
  approvals: { get(areaId: string, id: string): Promise<Approval | null> }
  questions: { get(areaId: string, id: string): Promise<Question | null> }
}

type Asked = Extract<RunEvent, { type: 'database.asked' }>

/** Between two steps of one try, as in `pay>check`. */
const INSIDE = '>'

const FIELD_OF_COMPUTER = fieldOfComputer('')

/** What a step waits for, and which run and which key it has in the record. */
export interface StepPlace {
  runId: string
  key: string
  step: Step | null
}

/** What the events say about one step. */
interface Told {
  rules: TryStep['rules']
  memory: NonNullable<TryStep['memory']>
  answers: TryAnswer[]
  plan: ToldPlan | null
  computer: ToldComputer | null
  workbench: ToldWorkbench | null
  proposed: TryProposed | null
  sentences: TrySentences | null
  fit: TryFit | null
  lists: TryLists | null
  models: TryStep['models']
  tools: Map<string, TryTool>
  asks: Map<string, TryAsk>
  code: Map<string, TryCode>
  /** By the name of the file: another version of it takes its place. */
  written: Map<string, NonNullable<TryStep['written']>[number]>
  leftOut: number
  /** Whether it has begun here, or only stands in the record as done. */
  hasBegun: boolean
}
const nothingTold = (): Told => ({ rules: [], memory: [], answers: [], plan: null, computer: null, workbench: null, proposed: null, sentences: null, fit: null, lists: null, models: [], tools: new Map(), asks: new Map(), code: new Map(), written: new Map(), leftOut: 0, hasBegun: false })

/** What the events say of the computer of a step. How long it has worked and whether it waits stands in its row. */
type ToldComputer = Pick<TryComputer, 'acts' | 'page' | 'act'> & { files: Map<string, string> }
type RowOfComputer = Pick<TryComputer, 'state' | 'workedMs' | 'since'>
/** And of its workbench. */
type ToldWorkbench = Pick<TryWorkbench, 'acts'> & { files: Map<string, string> }
type RowOfWorkbench = Omit<TryWorkbench, 'acts' | 'files'>

/** An agent that another one asked, or that works on one job of a plan. */
type Helper = Pick<TryStep, 'id' | 'input' | 'startedAt' | 'costUsd'> & { end: Pick<TryStep, 'state' | 'endedAt' | 'output' | 'problem'> | null }

/** An agent that begins anew after an error writes under a key of its own, `assess/attempt-2`, and its helper under `assess/attempt-2/clerk/1`. */
const withoutAttempt = (key: string): string => key.replace(/\/attempt-\d+$/, '')
/** What an agent does with its plan itself, `offer/plan-2` and `offer/together-1`, is a part of its step. */
const placeIn = (key: string): string => withoutAttempt(key).replace(/\/(plan|together)-\d+$/, '')
/** The step whose agent asked this helper, or whose plan this worker works on. */
const askedAt = (helper: string): string => withoutAttempt(helper.split('/').slice(0, -2).join('/'))

export class TrySteps {
  private after = 0
  private readonly told = new Map<string, Told>()
  /** By the step whose agent asked them, in the order in which it did. */
  private readonly helpers = new Map<string, Map<string, Helper>>()
  /** The step of each request to the gateway. */
  private readonly stepOf = new Map<string, string>()
  /** Of each question over several sources, what they were asked. */
  private readonly askedParts = new Map<string, Asked[]>()
  private readonly open = new Map<string, { kind: 'approval' | 'question'; step: string; /** The one of the package: the request went to the testers. */ role: string }>()
  /** What was given last, and the sign of the rows that it was made of. */
  private readonly given = new Map<string, string>()
  private readonly inner = new Map<string, TrySteps>()
  private readonly computers = new Map<string, RowOfComputer>()
  private readonly workbenches = new Map<string, RowOfWorkbench>()
  /** The names of files, by their number. Null: it is none. */
  private readonly files = new Map<string, string | null>()
  private readonly defined: ReadonlyMap<string, Step>
  /** Of a chat: its one step answers a message. */
  private readonly answer: AnswerOfTry | null
  /** What had been seen of the answer when somebody looked last at what its model was given. */
  private toldAt = ''

  constructor(
    private readonly options: StepsOptions,
    private readonly pkg: AgentPackage,
    /** `pins`: the places of the steps whose answer is pinned, as in `TryStep.key`, and the reads. `talksIn`: the case of a chat. */
    private readonly of: { areaId: string; runId: string; workflow: string; prefix?: string; pins?: { steps: ReadonlySet<string>; reads: ReadonlySet<string> }; talksIn?: string },
  ) {
    const { areaId, runId, talksIn: caseId } = of
    this.answer = caseId === undefined ? null : new AnswerOfTry(options, { areaId, runId, caseId })
    const found = new Map<string, Step>()
    walkSteps(pkg.workflows[of.workflow] ?? { steps: [] }, (step) => void found.set(step.id, step))
    this.defined = found
  }

  /** The run, what it cost with all runs that its steps have started, and the steps that are not any more as they were given last, in the order in which they began. */
  async news(): Promise<{ run: RunRow; costUsd: Decimal; steps: TryStep[] }> {
    const { store, record } = this.options
    const { areaId, runId, prefix = '', pins } = this.of
    // the rows first: what the record says after them comes again with the next look
    const { run, rows, others } = await store.inArea(areaId, async (tx: AreaTx) => ({ run: (await getRun(tx, runId))!, rows: await listSteps(tx, runId), others: await costOfOthers(tx, runId) }), 'tries.steps')
    const touched = new Set<string>()
    for await (const event of record.each({ areaId, runId, after: this.after })) {
      this.take(event, touched)
      this.after = event.number
    }
    await this.lookAtAsks(touched)
    await this.lookAtComputers(touched)
    await this.lookAtWorkbenches(touched)

    const last = new Map<string, StepRow>()
    for (const row of rows) if ((last.get(row.key)?.attempt ?? 0) < row.attempt) last.set(row.key, row)
    const steps: TryStep[] = []
    const costs = [run.costUsd, others]
    const look = last.has(CHAT_STEP) ? await this.answer?.look() : null
    if (look) steps.push(...(await this.newlyTold(look, run.endedAt !== null)), ...(await this.newSheets(look)))
    for (const row of last.values()) {
      const sign = JSON.stringify([row.attempt, row.state, row.output, row.error, row.costUsd, row.endedAt, ...(look ? [look.talk, [...look.ms]] : [])])
      if (touched.has(row.key) || this.given.get(row.key) !== sign) {
        this.given.set(row.key, sign)
        steps.push(await this.view(row, `${prefix}${row.key}`, look))
      }
      for (const [key, helper] of this.helpers.get(row.key) ?? []) {
        // nobody writes the end of a helper when its step ends without it, as in a try that a person ended
        const end = helper.end ?? (row.endedAt && { state: 'canceled' as const, endedAt: row.endedAt.toISOString(), output: null, problem: null })
        const sign = JSON.stringify(end)
        if (!touched.has(key) && this.given.get(key) === sign) continue
        this.given.set(key, sign)
        const { id, input, startedAt, costUsd } = helper
        steps.push({ key: `${prefix}${key}`, id, kind: 'agent', input, startedAt, costUsd, waits: null, ...(end ?? { state: 'running', endedAt: null, output: null, problem: null }), ...toldOf(this.told.get(key)) })
      }
      if (row.kind !== 'workflow') continue
      const step = this.defined.get(row.step)
      const innerId = innerRunId(runId, row.key)
      // what goes on inside of another package is for those who may see its runs
      if (step?.kind !== 'workflow' || step.package !== undefined || (!this.inner.has(row.key) && !(await store.inArea(areaId, (tx) => getRun(tx, innerId), 'tries.inner')))) continue
      let one = this.inner.get(row.key)
      if (!one) this.inner.set(row.key, (one = new TrySteps(this.options, this.pkg, { areaId, runId: innerId, workflow: step.workflow, prefix: `${prefix}${row.key}${INSIDE}`, ...(pins && { pins }) })))
      const inside = await one.news()
      steps.push(...inside.steps)
      costs.push(inside.costUsd)
    }
    return { run, costUsd: sum(costs), steps }
  }

  /** What the model of a chat was given, when there is something newer: it is there when the model is asked, and stands beside the answer from then on. */
  private async newlyTold({ talk }: AnswerLook, isOver: boolean): Promise<TryStep[]> {
    const { models, leftOut } = this.told.get(CHAT_STEP) ?? nothingTold()
    const seen = JSON.stringify([models.length + leftOut, talk.firstWordMs === null, isOver])
    if (this.toldAt === seen) return []
    const told = await this.answer!.told()
    if (!told) return []
    this.toldAt = seen
    const input = shown(told as unknown as Json, L.toldBytes)
    const sign = JSON.stringify(input)
    if (this.given.get(TRY_TOLD) === sign) return []
    this.given.set(TRY_TOLD, sign)
    return [{ ...beside(TRY_TOLD, 'told'), input }]
  }

  /** What stands in each version of a sheet that this answer has brought. A version never changes, so it goes once. */
  private async newSheets({ talk: { sheets = [] } }: AnswerLook): Promise<TryStep[]> {
    const steps: TryStep[] = []
    for (const about of sheets) {
      const key = trySheetKey(about)
      if (this.given.has(key)) continue
      const sheet = await this.answer!.sheet(about)
      this.given.set(key, '')
      if (sheet) steps.push({ ...beside(key, 'sheet'), output: shown(sheet as unknown as Json, L.sheetBytes) })
    }
    return steps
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

  private take({ event, at }: KeptEvent, touched: Set<string>): void {
    const about = (written: string): Told => {
      const step = placeIn(written)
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
    const helperAt = (key: string): Helper | undefined => this.helpers.get(askedAt(key))?.get(key)
    switch (event.type) {
      case 'helper.asked': {
        about(event.step)
        const step = askedAt(event.step)
        const asked = this.helpers.get(step) ?? new Map<string, Helper>()
        this.helpers.set(step, asked.set(event.step, { id: event.helper, input: shown(event.input, L.valueBytes), startedAt: at, costUsd: '0', end: null }))
        return
      }
      case 'job.asked': {
        about(event.step)
        const { plan } = about(event.plan)
        plan?.take(event, at)
        const job = plan?.plan.jobs.find(({ id }) => id === event.job)
        const input = { job: job?.title ?? event.job, ...(event.part !== '' && { part: event.part }), ...(job?.what && { what: job.what }) }
        const step = this.defined.get(event.plan.split('/')[0]!)
        const agent = step ? agentOfStep(step) : null
        const asked = this.helpers.get(event.plan) ?? new Map<string, Helper>()
        this.helpers.set(event.plan, asked.set(event.step, { id: agent ?? event.job, input: shown(input, L.valueBytes), startedAt: at, costUsd: '0', end: null }))
        return
      }
      case 'plan.made': {
        const told = about(event.step)
        ;(told.plan ??= new ToldPlan(event.step)).take(event, at)
        return
      }
      case 'step.started': {
        about(event.step).hasBegun = true
        // a person let the step go again, and the helper with it
        const helper = helperAt(event.step)
        if (helper) helper.end = null
        return
      }
      case 'step.retried':
        about(event.step)
        return
      case 'computer.opened':
        about(event.step).computer ??= { acts: 0, page: null, act: null, files: new Map() }
        return
      case 'computer.acted': {
        const { computer } = about(event.step)
        if (computer) Object.assign(computer, actOf(event), { acts: computer.acts + 1, page: pageOf(event) ?? computer.page })
        return
      }
      case 'workbench.opened':
        about(event.step).workbench ??= { acts: [], files: new Map() }
        return
      case 'workbench.did': {
        const told = (about(event.step).workbench ??= { acts: [], files: new Map() })
        told.acts = [...told.acts, onBench(event)].slice(-MOST_ACTS)
        return
      }
      case 'file.came':
      case 'file.written':
      case 'file.made': {
        const step = event.type === 'file.came' ? stepOfField(event.field) : event.step
        if (step === null) return
        const { computer, workbench, written } = about(step)
        const name = startOf(event.name, 300)
        for (const its of [computer, workbench]) its?.files.set(event.file, name)
        if (event.type === 'file.written') {
          written.delete(name)
          written.set(name, { run: this.of.runId, file: event.file, name })
        }
        return
      }
      case 'step.finished': {
        about(event.step)
        const plan = workerIn(event.step)?.plan
        if (plan !== undefined) about(plan).plan?.take(event, at)
        const helper = helperAt(event.step)
        if (helper) helper.end = { state: event.result, endedAt: at, output: event.output === null ? null : shown(event.output, L.valueBytes), problem: event.problem && said(event.problem) }
        return
      }
      case 'rule.decided':
        return add(about(event.step), 'rules', { rule: event.rule, by: event.by, row: startOfMaybe(event.row, 300) ?? null, ...(event.v === 3 && { variant: event.variant }), ...(event.v !== 1 && event.rows && { rows: { first: event.rows.slice(0, MOST_ROWS_SAID).map((row) => startOf(row, 300)), count: event.rows.length } }), output: shown(event.output, L.toolValueBytes) })
      case 'answer.scored':
        return add(about(event.step), 'answers', { number: event.number, round: event.round, score: event.score, most: event.most, reason: startOf(event.reason, L.text), output: shown(event.answer, L.toolValueBytes) })
      case 'memory.used':
        return add(about(event.step), 'memory', { does: event.does, entries: event.entries.slice(0, L.perStep), refused: event.refused, input: shown(event.input, L.toolValueBytes), output: shown(event.output, L.toolValueBytes) })
      case 'memory.proposed': {
        const facts = Array.isArray(event.output.facts) ? (event.output.facts as JsonObject[]) : []
        const text = (at: number, name: string, most: number) => (typeof facts[at]?.[name] === 'string' ? startOf(facts[at][name] as string, most) : '')
        about(event.step).proposed = { without: event.without, facts: event.facts.map(({ as, why = null }, at) => ({ kind: text(at, 'kind', 300), text: text(at, 'text', L.text), sentence: text(at, 'sentence', L.text), as, why })) }
        return
      }
      case 'fit.checked': {
        const { became, sense, topics } = event
        about(event.step).fit = {
          became, sense: sense && { why: sense.why, sure: sense.sure },
          topics: topics && { is: topics.is, names: topics.names.slice(0, 40).map((name) => startOf(name, 300)), by: topics.by, sure: topics.sure, without: topics.without },
        }
        return
      }
      case 'lists.sent': {
        const { sent, saved, answers } = listsOf(about(event.step))
        const isPriced = saved.usd !== null && event.savedUsd !== null
        about(event.step).lists = {
          sent: [...sent, ...event.lists.map(({ source, setting, form, rows, tokens, asJson }) => ({ source: startOf(source, 300), setting, form, rows, tokens, asJson }))].slice(-L.perStep),
          saved: { calls: saved.calls + Number(event.tokens < event.asJson), tokens: saved.tokens + Math.max(0, event.asJson - event.tokens), usd: isPriced ? sum([saved.usd!, event.savedUsd!]) : null },
          answers,
        }
        return
      }
      case 'lists.read': {
        const lists = listsOf(about(event.step))
        about(event.step).lists = { ...lists, answers: [...lists.answers, { rows: event.lists.reduce((all, { rows }) => all + rows, 0), isRead: event.isRead }].slice(-L.perStep) }
        return
      }
      case 'sentences.checked': {
        // the text of an action: the action stands there as refused, and its text in it
        if ('action' in event && event.action) return
        const { answer, claims, held, percent, least, became, without } = event
        const { deeds, asks } = event as { deeds?: DeedShare; asks?: AskShare }
        const lines = linesOf(event.output)
        const short = (text: string): string => startOf(text, 300)
        about(event.step).sentences = {
          answer, claims, held, percent, least, became, without, ...(deeds !== undefined && { deeds }),
          ...(asks !== undefined && { asks, asked: askLinesOf(event.output).slice(0, L.perStep).map(({ quote, says, is, by }) => ({ quote: startOf(quote ?? '', L.text), says: short(says), is, by: by.slice(0, 8).map((one) => startOf(one, L.text)) })) }),
          more: Math.max(0, lines.length - L.perStep),
          lines: lines.slice(0, L.perStep).map(({ field, text, is, missing, says, deed, by }) => ({
            field: short(field), text: startOf(text, L.text), is, ...(deed && { deed }), missing: missing.slice(0, 20).map(short), says: startOf(says, L.text),
            by: by.slice(0, 8).map(({ kind, title, tool, place, quote, state }) => ({ kind, title: short(title), tool: tool && short(tool), place: short(place), quote: startOf(quote ?? '', L.text), ...(state && { state }) })),
          })),
        }
        return
      }
      case 'model.called': {
        const helper = helperAt(event.step)
        if (helper && event.costUsd !== null) helper.costUsd = sum([helper.costUsd, event.costUsd])
        return add(about(event.step), 'models', {
          role: event.role, model: event.model && event.model.model, costUsd: event.costUsd, failure: event.failure,
          inputTokens: event.usage ? event.usage.input + event.usage.cacheRead + event.usage.cacheWrite : 0, outputTokens: event.usage?.output ?? 0,
        })
      }
      case 'code.asked': {
        const told = about(event.step)
        told.code.set(event.requestKey, { key: event.requestKey, language: event.language, state: 'asked', limit: null, refusal: null, limits: null, times: null, output: NOTHING_PRINTED, errors: NOTHING_PRINTED, line: null, program: event.writtenBy === 'agent' ? printed(event.program, 'beginning') : null, files: [] })
        keepNewest(told, told.code)
        return
      }
      case 'code.ended': {
        const found = about(event.step).code.get(event.requestKey)
        const { result: state, limit, refusal, limits, times, output, errors, files } = event
        if (found) Object.assign(found, { state, limit, refusal, limits: limits && { seconds: limits.seconds, memoryBytes: limits.memory }, times, output: printed(output, 'beginning'), errors: printed(errors, 'end'), line: found.program ? errorIn(found.language as ScriptLanguage, errors, found.program.text).line : this.lineOf(event.step, errors), files: found.program ? files.slice(0, L.perStep).map(({ name, bytes }) => ({ name: startOf(name, 300), bytes })) : [] } satisfies Partial<TryCode>)
        return
      }
      case 'action.asked': {
        const told = about(event.step)
        this.stepOf.set(event.requestKey, withoutAttempt(event.step))
        told.tools.set(event.requestKey, { key: event.requestKey, kind: event.tool.kind, id: startOf(event.tool.id, 300), input: shown(event.input, L.toolValueBytes), state: 'asked', output: null, problem: null })
        keepNewest(told, told.tools)
        return
      }
      case 'database.asked': {
        const { system, sql, values, tables, numbers, today, limits, example, partly, brief, way } = event
        const found = toolOf(event.requestKey)
        const before = event.part === undefined ? [] : (this.askedParts.get(event.requestKey) ?? []).filter(({ part }) => part !== event.part)
        if (event.part !== undefined) this.askedParts.set(event.requestKey, [...before, event])
        /** What the parts of a question over several sources name, each of them once. */
        const all = (own: readonly string[], of: (one: Asked) => readonly string[] | undefined): string[] => [...new Set([...before.flatMap((one) => of(one) ?? []), ...own])].slice(0, L.perStep)
        if (found) found.tool.query = {
          system: startOf(system, 40), sql: startOf(sql, L.toolValueBytes), values: values.slice(0, L.perStep).map((value) => startOf(value, L.text)), tables: all(tables, (one) => one.tables), numbers: numbers.slice(0, L.perStep),
          ...(event.part !== undefined && this.ofSources(event.requestKey, null)),
          ...(example !== undefined && { example }), ...((partly || before.some((one) => one.partly)) && { partly: all(partly ?? [], (one) => one.partly) }), today, most: limits, ms: null, readBytes: null, statedBytes: null,
          ...(brief !== undefined && { brief: startOf(brief, L.toolValueBytes) }), ...(way && { way: namedWay(way, this.pkg.objects, values.map((value) => startOf(value, L.text))).slice(0, L.perStep) }),
          meanings: numbers.slice(0, L.perStep).flatMap((id) => {
            const { description, formula, where } = (Object.hasOwn(this.pkg.numbers, id) && this.pkg.numbers[id]) || {}
            return formula === undefined ? [] : [{ id, about: startOfMaybe(description, L.text) ?? null, formula: startOf(formula, L.text), where: startOfMaybe(where, L.text) ?? null }]
          }),
        }
        return
      }
      case 'database.put_together': {
        const query = toolOf(event.requestKey)?.tool.query
        if (query) Object.assign(query, this.ofSources(event.requestKey, event))
        return
      }
      case 'action.done': {
        const found = toolOf(event.requestKey)
        const query = found?.tool.query
        if (query) Object.assign(query, { at, ...('notes' in event && event.notes.length > 0 && { notes: event.notes.slice(0, L.perStep).map((note) => startOf(note, L.text)) }) })
        if (query && 'used' in event && event.used) Object.assign(query, { ms: event.used.ms, readBytes: event.used.readBytes, statedBytes: event.used.statedBytes, ...('documents' in event.used && event.used.documents !== undefined && { documents: event.used.documents }) })
        const isPinned = found?.tool.kind === 'read' && this.of.pins?.reads.has(found.tool.id)
        // the lines of a table are what the person wants to see
        if (found) Object.assign(found.tool, { state: 'done', output: shown(event.output, query ? L.valueBytes : L.toolValueBytes), problem: null, ...(isPinned && { pinned: true as const }) } satisfies Partial<TryTool>)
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

  /** What a question over several sources shows of each of them. */
  private ofSources(requestKey: string, together: Extract<RunEvent, { type: 'database.put_together' }> | null): Partial<NonNullable<TryTool['query']>> {
    const sources = sourcesAsked(this.pkg, this.askedParts.get(requestKey) ?? [], together).slice(0, L.perStep)
      .map((one) => ({ ...one, sql: startOfMaybe(one.sql, L.toolValueBytes) ?? null, values: one.values?.slice(0, L.perStep).map((value) => startOf(value, L.text)) ?? null }))
    const { sql, values } = allTexts(sources)
    return { sql: startOf(sql, L.toolValueBytes), values: values.slice(0, L.perStep), sources, together: together?.together ?? null }
  }

  /** Below the script of a package stand a few lines of ours, and an error in those has no line. */
  private lineOf(key: string, errors: string): number | null {
    const step = this.defined.get(key.split('/')[0]!)
    return step && 'script' in step ? errorIn(step.language, errors, this.pkg[step.language][step.script]!).line : null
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

  /** No event says how long it has worked, and that it waits. */
  private async lookAtComputers(touched: Set<string>): Promise<void> {
    if (![...this.told.values()].some(({ computer }) => computer !== null)) return
    const { areaId, runId } = this.of
    for (const row of await this.options.store.inArea(areaId, (tx) => listComputers(tx, runId), 'tries.computers')) {
      const now: RowOfComputer = { state: stateOfComputer(row), workedMs: Math.round(row.activeMs), since: row.workingSince?.toISOString() ?? null }
      if (Bun.deepEquals(this.computers.get(row.step), now)) continue
      this.computers.set(row.step, now)
      touched.add(row.step)
    }
  }

  private async lookAtWorkbenches(touched: Set<string>): Promise<void> {
    if (![...this.told.values()].some(({ workbench }) => workbench !== null)) return
    const { areaId, runId } = this.of
    for (const row of await this.options.store.inArea(areaId, (tx) => listWorkbenches(tx, runId), 'tries.workbenches')) {
      const now: RowOfWorkbench = { state: stateOfWorkbench(row), workedMs: Math.round(row.activeMs), since: row.workingSince?.toISOString() ?? null, commands: row.commands, most: row.mostCommands }
      if (Bun.deepEquals(this.workbenches.get(row.step), now)) continue
      this.workbenches.set(row.step, now)
      touched.add(row.step)
    }
  }

  // --- One step ---------------------------------------------------------------------------------------------------------------------------

  private async view(row: StepRow, key: string, answer: AnswerLook | null | undefined): Promise<TryStep> {
    const told = this.told.get(row.key)
    const step = this.defined.get(row.step)
    // what is done and has never begun is pinned, or was taken over: only a step that is skipped has no begin in a run of its own
    const state = row.state !== 'done' || told?.hasBegun ? row.state : this.of.pins?.steps.has(placeOfKey(key)) ? 'pinned' : 'taken_over'
    // in a chat the words stand in the conversation, and what the step hands on says only where
    const input = answer ? null : await this.value(row.input)
    const output = !answer && (row.state === 'done' || row.state === 'failed') ? await this.value(row.output) : null
    const heard = toldOf(told)
    const computer = told?.computer && this.computers.get(row.key)
    const workbench = told?.workbench && this.workbenches.get(row.key)
    const files = await this.namesIn([input, output, ...(told ? [...told.tools.values()].flatMap((tool) => [tool.input, tool.output]) : [])])
    return {
      key, id: row.step, kind: row.kind, state, startedAt: state === 'taken_over' || state === 'pinned' || state === 'skipped' ? null : row.startedAt.toISOString(), endedAt: row.endedAt?.toISOString() ?? null,
      input, output, ...(files && { files }),
      problem: row.error && said(row.error), costUsd: row.costUsd, ...heard,
      ...(computer && told?.computer && { computer: { ...computer, acts: told.computer.acts, page: told.computer.page, act: told.computer.act, files: [...told.computer.files.values()].slice(-L.perStep).map((name) => ({ name })) } }),
      ...(workbench && told?.workbench && { workbench: { ...workbench, acts: told.workbench.acts, files: [...told.workbench.files.values()].slice(-L.perStep).map((name) => ({ name })) } }),
      ...(answer && { talk: answer.talk, tools: heard.tools.map((tool) => ({ ...tool, ...(answer.ms.has(tool.key) && { ms: answer.ms.get(tool.key)! }), ...(answer.receipts.has(tool.key) && { receipt: answer.receipts.get(tool.key)! }) })) }),
      waits: row.state !== 'waiting' || step?.kind !== 'wait' ? null : step.event === undefined ? { for: 'time' } : { for: 'event', event: step.event, brings: (step.output ?? NOTHING) as unknown as Record<string, unknown> },
    }
  }

  /** The numbers of files say nothing to the person who tries the draft. Null: there are none. */
  private async namesIn(values: ReadonlyArray<TryValue | null>): Promise<Record<string, string> | null> {
    const ids = fileIdsIn(values)
    const unknown = ids.filter((id) => !this.files.has(id))
    if (unknown.length > 0) {
      await this.options.store.inArea(this.of.areaId, async (tx) => {
        for (const id of unknown) this.files.set(id, ((await getFile(tx, id)) ?? (await getQuestionFile(tx, id)))?.name ?? null)
      }, 'tries.file_names')
    }
    const named = ids.flatMap((id): Array<[string, string]> => (this.files.get(id) ? [[id, this.files.get(id)!]] : []))
    return named.length === 0 ? null : Object.fromEntries(named)
  }

  private async value(kept: Kept | undefined): Promise<TryValue | null> {
    return kept === undefined ? null : shown((await this.options.store.load(this.of.areaId, kept)) as Json, L.valueBytes)
  }
}

const NOTHING: ObjectData = { type: 'object', properties: {} }

/** An entry that is no step of the answer. */
const beside = (key: string, kind: 'told' | 'sheet'): TryStep => ({ key, id: CHAT_STEP, kind, state: 'done', startedAt: null, endedAt: null, input: null, output: null, problem: null, costUsd: '0', waits: null, ...toldOf(undefined) })
const listsOf = ({ lists }: Told): TryLists => lists ?? { sent: [], saved: { calls: 0, tokens: 0, usd: '0' }, answers: [] }

const toldOf = ({ rules, memory, answers, plan, proposed, sentences, fit, lists, models, tools, asks, code, written, leftOut }: Told = nothingTold()): Pick<TryStep, 'rules' | 'memory' | 'answers' | 'plan' | 'proposed' | 'sentences' | 'fit' | 'lists' | 'models' | 'tools' | 'asks' | 'code' | 'written' | 'leftOut'> =>
  ({ rules: [...rules], memory: [...memory], ...(answers.length > 0 && { answers: [...answers] }), ...(plan?.versions[0] && { plan: planOf(plan, plan.versions[0]) }), ...(proposed && { proposed }), ...(sentences && { sentences }), ...(fit && { fit }), ...(lists && { lists }), models: [...models], tools: [...tools.values()].map((one) => ({ ...one })), asks: [...asks.values()], code: [...code.values()].map((one) => ({ ...one })), ...(written.size > 0 && { written: [...written.values()].slice(-L.perStep) }), leftOut })

const planOf = ({ plan: { version, jobs }, versions, ended }: ToldPlan, first: ToldVersion): TryPlan => ({
  version, madeAt: first.at, changed: versions.slice(1).filter(({ enough }) => !enough).length, why: startOf(versions.at(-1)?.why ?? '', L.text), isOver: ended !== null, more: Math.max(0, jobs.length - L.perStep),
  jobs: jobs.slice(0, L.perStep).map((job) => ({ id: job.id, title: startOf(job.title, 300), state: stateOfJob(job), workers: job.workers })),
})

type Acted = Extract<RunEvent, { type: 'computer.acted' }>
const actOf = ({ act, on, why, end }: Acted): Pick<TryComputer, 'act'> => ({ act: { does: act, on: on && startOf(on, 300), why: why && startOf(why, L.text), end } })
/** The last lines of a page say most about where it is: a price list ends with what stands above "Next page". */
const MOST_LINES = 3
function pageOf({ page, on }: Acted): TryComputer['page'] {
  if (page === null) return null
  const lines = page.text.split('\n').map((line) => line.trim()).filter((line) => line !== '' && line !== on && line !== page.title)
  return { site: startOf(URL.parse(page.address)?.hostname ?? page.address, 300), address: startOf(page.address, L.text), title: startOf(page.title, 300), lines: lines.slice(-MOST_LINES).map((line) => startOf(line, 300)) }
}
/** A person who tries a draft looks at the last commands, and the record has all of them. */
const MOST_ACTS = 5
const onBench = ({ act, on, end, code, output }: Extract<RunEvent, { type: 'workbench.did' }>): TryWorkbench['acts'][number] => ({
  does: act, on: on && startOf(on, 300), end, code, lines: (output ?? '').split('\n').map((line) => line.trimEnd()).filter((line) => line !== '').slice(-MOST_LINES).map((line) => startOf(line, 300)),
})
/** The step on whose computer a site gave a file, `fieldOfComputer`. Null: it came in another way. */
const stepOfField = (field: string): string | null => (field.startsWith(FIELD_OF_COMPUTER) ? field.slice(FIELD_OF_COMPUTER.length) : null)

/** A value to look at: whole, or its beginning. */
export function shown(value: Json, most: number): TryValue {
  const text = JSON.stringify(value)
  const bytes = Buffer.byteLength(text)
  // a sign can have been cut in the middle at the end
  return bytes <= most ? { value } : { cut: new TextDecoder().decode(Buffer.from(text).subarray(0, most)).replace(/\uFFFD+$/, ''), bytes }
}

const NOTHING_PRINTED = { text: '', bytes: 0 }
/** What a program printed. The errors of Python and of JavaScript say at their end what happened. */
export function printed(text: string, which: 'beginning' | 'end'): TryCode['output'] {
  const whole = Buffer.from(text)
  const part = which === 'beginning' ? whole.subarray(0, L.toolValueBytes) : whole.subarray(-L.toolValueBytes)
  // a sign can have been cut in the middle
  return { text: whole.byteLength <= L.toolValueBytes ? text : new TextDecoder().decode(part).replace(/^\uFFFD+|\uFFFD+$/g, ''), bytes: whole.byteLength }
}

const said = ({ code, message }: { code: string; message: string }) => ({ code: startOf(code, 100), message: startOf(message, L.text) })

function add<K extends 'rules' | 'memory' | 'answers' | 'models'>(told: Told, what: K, entry: Told[K][number]): void {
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

/**
 * Who is asked, as the package names them. Somebody who is asked about their own request has a role there, and a test out of this try knows them by it;
 * the id of a made-up person says nothing to anybody.
 */
function askedOf(role: string, ofRole?: string): Pick<TryAsk, 'role' | 'own'> {
  const person = personIn(role)
  return person === null ? { role } : { role: ofRole !== undefined ? whoOf(ofRole) : (roleOfPlayed(person) ?? role), own: true }
}

/** A letter that is longer than the input of an action may be comes as its beginning too. */
const beginning = (text: string): string => (text.length > L.toolValueBytes ? `${startOf(text, L.toolValueBytes)}…` : text)
const beginningOf = (view: ShownBeforeView): ShownBeforeView => ({ ...view, parts: view.parts.map((part) => ({ ...part, text: part.text === null ? null : beginning(part.text), ...(part.before !== undefined && { before: beginning(part.before) }) })) })

export function approvalAsk({ approvalId, request, state, decisions }: Approval, role: string): TryAsk {
  return {
    id: approvalId, ...askedOf(role, request.people.ofRole), title: startOf(request.title, L.text), until: request.people.end, state: APPROVAL_STATES[state],
    about: {
      kind: 'approval', action: request.actionId, input: shown(request.input, L.toolValueBytes), ...(request.shows && { shows: beginningOf(shownBefore(request.shows, { mostParts: 5, mostSigns: L.toolValueBytes })) }), amount: request.amount, effect: request.effect, askedBy: request.askedBy, because: startOfMaybe(request.because, L.text) ?? null,
      given: decisions.filter(({ answer }) => answer === 'yes').length, needed: request.twoPeople ? 2 : 1,
    },
  }
}

const questionAsk = ({ questionId, request, state }: Question, role: string): TryAsk => ({
  id: questionId, ...askedOf(role), title: startOf(request.title, L.text), until: request.people.end, state,
  about: { kind: 'question', text: startOf(request.text, L.text), form: request.form, details: (request.details ?? {}) as Record<string, unknown> },
})
