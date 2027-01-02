/**
 * The end of an agent that searches for a decision (`use: decide`, KDL-5). Its answer counts only when the approved sources say it: a model
 * reads each source alone, and code compares what they say about each field that can be compared, and holds the answer to it. Two sources
 * that disagree go to their owners. When no source says it, the end is "I do not know", and never a guess.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { createHash } from 'node:crypto'
import { askedAbout, ownerWords, wordsOfField } from '@nexgile/agent-spec/own-questions'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { type Actor, type DurableContext, type Json, type JsonObject, type ModelMessage, type Question, type QuestionRequest, type Questions, questionSignal, type RunEvent, type RunRecord, type SourceDocument } from '../contracts/index.ts'
import type { AnswerPlace, KeptAnswer, SaidOfSource, SourceAnswers } from '../knowledge/answers.ts'
import { compareField, comparedFields, type ComparedField, type FieldResult, isSame, type Source, type Statement, valueAt } from '../knowledge/compare.ts'
import { leftOut } from '../knowledge/found.ts'
import { instructionsFor, messageFor, type Reading, readStatements } from '../knowledge/statements.ts'
import { markAsData } from './data-text.ts'
import type { RuleStanding, RulesInUse } from './own-tools.ts'
import type { KnowledgeEntry } from './prompt.ts'
import { RECORD_OPTIONS } from './steps.ts'
import type { AgentStepFailure, AgentStepRequest } from './types.ts'

/** Each one is read by a model. Who finds more has to search with more exact words. */
const MOST_SOURCES = 12
/** How often a model may repair what it says about one source. */
const MOST_REPAIRS = 2
/** How often the agent is told to search, or that the sources say something else. */
const MOST_REMINDERS = 2
/** How often the owners are asked in one step, each time about two sources. */
const MOST_ROUNDS = 10
/** So long the owners have, and after it their stand-in the same time again. */
const ANSWER_MS = 2 * 86_400_000
/** When both sources have one owner, and that one does not answer. */
const STAND_IN = 'administrator'
/** The choice that none of two sources is right. */
const NONE = 'none'

export interface DecisionDeps {
  ctx: DurableContext
  questions: Questions
  record: RunRecord
  answers: SourceAnswers
  rules: RulesInUse
  request: AgentStepRequest
  output: ObjectData
  actor: Actor
  /** Asks the model, with the limits and the checks of the step. Null: the step is over. */
  ask(key: string, instructions: string, messages: ModelMessage[]): Promise<{ text: string; isCut: boolean } | null>
}

export type Settled =
  | { kind: 'decided' }
  /** What the agent has to do before its answer can count. */
  | { kind: 'again'; message: string }
  | { kind: 'failed'; code: AgentStepFailure; message: string }
  /** The step is over for another reason, which stands there already. */
  | { kind: 'over' }

export class Decision {
  private readonly fields: ComparedField[]
  /** The rules of the map that the agent knows. */
  private readonly rules: ReadonlyArray<{ source: Source; standing: RuleStanding | null }>
  /** The newest look at each document, by its key. */
  private readonly documents = new Map<string, SourceDocument & { key: string }>()
  /** The searches of this step, by the numbers of their observations. */
  private readonly searches: string[] = []
  /** What the other tools said about the case. */
  private readonly facts: string[] = []
  /** What each source says about the case, by the digest of both. */
  private readonly read = new Map<string, Map<string, Statement>>()
  /** Why a search may look into no document for this case. Only a person can change it, and the agent cannot. */
  private closed: string | null = null
  private reminders = 0
  private readings = 0
  private rounds = 0
  private settled = 0
  /** Who has said last which source is right. */
  private person: string | null = null

  constructor(private readonly deps: DecisionDeps) {
    this.fields = comparedFields(deps.output)
    this.rules = deps.request.knowledge.filter(({ kind }) => kind === 'rule').map((rule) => ({ source: ruleAsSource(rule), standing: rule.standing ?? null }))
  }

  /** A search for the decision has an answer. */
  found(connection: string, observationId: string, documents: readonly SourceDocument[]): void {
    this.searches.push(observationId)
    for (const document of documents) {
      const key = `${connection}:${document.page}`
      const before = this.documents.get(key)
      // another search gives other parts of the same text. When something is wrong with it now, what was seen before does not count either
      const isSame = before?.version === document.version && (document.why === null || document.why === 'no_room')
      const parts = isSame ? [...before.parts, ...document.parts.filter((part) => !before.parts.some(({ place, text }) => place === part.place && text === part.text))] : document.parts
      this.documents.set(key, { ...document, key, parts })
    }
  }

  /** The case does not say in which documents a search may look (KBS-4). */
  notForCase(why: string): void {
    this.closed = why
  }

  /** Another tool has told something about the case. */
  heard(text: string): void {
    this.facts.push(text)
  }

  async settle(answer: Json): Promise<Settled> {
    if (this.searches.length === 0 && this.closed !== null) return this.notKnown(this.closed, [])
    if (this.searches.length === 0) return this.remind('You have to decide by what the approved documents of the company say, and you have not searched for them yet. Search first, and then answer again.', () => this.notKnown('The agent did not search for the approved documents.', []))
    const approved = [...this.documents.values()].filter(({ why, approval }) => approval !== null && (why === null || why === 'no_room'))
    const rules = await this.rulesNow()
    if (approved.some(({ parts }) => parts.length === 0) || approved.length + rules.length > MOST_SOURCES) {
      return this.remind(`Your searches found more approved documents than can be read. Search once more with words that are more exact, and then answer again.`, () => this.notKnown('More approved documents were found than can be read, so nobody knows whether they agree.', []))
    }
    const sources = new Map([...approved.map(documentAsSource), ...rules].map((source) => [source.key, source]))
    if (sources.size === 0) return this.notKnown('No approved document says anything about it.', [])
    if (this.fields.length === 0) {
      // nobody can say whether two free texts agree, so an action that rests on this answer waits for a person
      await this.write('not_compared', [], sources)
      return { kind: 'decided' }
    }
    const statements = await this.readAll([...sources.values()])
    if (!(statements instanceof Map)) return statements
    const results = await this.compare(statements, sources)
    if (!Array.isArray(results)) return results

    const unsaid = results.filter(({ field, kind }) => kind === 'nobody' && this.fields.find(({ path }) => path === field)!.isNeeded).map(({ field }) => field)
    if (unsaid.length > 0) return this.notKnown(`No approved source says anything about ${named(unsaid)}.`, results, sources)
    const nothing = results.every(({ kind }) => kind === 'nobody')
    if (nothing) return this.notKnown('No approved source says anything about it.', results, sources)
    const none = results.filter(({ kind }) => kind === 'none_is_right').map(({ field }) => field)
    if (none.length > 0) return this.notKnown(`The approved sources disagree about ${named(none)}, and a person has said that none of them is right.`, results, sources)

    const wrong = this.differences(answer, results, sources)
    if (wrong !== null) return this.remind(wrong, () => ({ kind: 'failed', code: 'answer_invalid', message: `The agent did not give what the approved sources say in ${MOST_REMINDERS + 1} tries.` }))
    const { ctx, answers, request: { key, scope } } = this.deps
    await ctx.step(
      `${key}/decided`,
      async () => {
        await answers.decided(scope, key, this.searches)
        return null
      },
      RECORD_OPTIONS,
    )
    await this.write('decided', results, sources)
    return { kind: 'decided' }
  }

  /** Those that may still decide: a run can wait over the last day of a rule. */
  private async rulesNow(): Promise<Source[]> {
    if (this.rules.length === 0) return []
    const { ctx, rules, request: { key, scope } } = this.deps
    const isUsable = await ctx.step(`${key}/rules-${++this.settled}`, () => Promise.all(this.rules.map(async ({ standing }) => standing === null || (await rules.whyNot(scope, standing)) === null)), RECORD_OPTIONS)
    return this.rules.filter((_, index) => isUsable[index]).map(({ source }) => source)
  }

  // --- What each source says -------------------------------------------------------------------------------------------------

  private async readAll(sources: readonly Source[]): Promise<Map<string, Statement[]> | Settled> {
    const byField = new Map<string, Statement[]>(this.fields.map(({ path }) => [path, []]))
    for (const source of sources) {
      const digest = createHash('sha256').update(JSON.stringify([source.key, source.version, source.parts, this.facts])).digest('hex')
      let said = this.read.get(digest)
      if (!said) {
        const read = await this.readOne(source)
        if (!(read instanceof Map)) return read
        this.read.set(digest, (said = read))
      }
      for (const [path, statement] of said) byField.get(path)!.push(statement)
    }
    return byField
  }

  /** A model sees this one source and the case, and nothing of the others. */
  private async readOne(source: Source): Promise<Map<string, Statement> | Settled> {
    const { request, ask } = this.deps
    const { agent, about, input, key } = request
    const reading: Reading = { task: agent, input, facts: [...(about && request.calledBy !== undefined ? [markAsData('case', JSON.stringify(about, null, 2))] : []), ...this.facts], fields: this.fields }
    const messages: ModelMessage[] = [{ role: 'user', text: messageFor(reading, source) }]
    const instructions = instructionsFor(reading)
    const number = ++this.readings
    for (let attempt = 1; ; attempt++) {
      const said = await ask(`${key}/source-${number}${attempt === 1 ? '' : `-${attempt}`}`, instructions, messages)
      if (said === null) return { kind: 'over' }
      const read = said.isCut ? { ok: false as const, message: 'The answer was cut off. Answer again, with shorter quotes.' } : readStatements(said.text, this.fields, source)
      if (read.ok) return read.statements
      if (attempt > MOST_REPAIRS) return { kind: 'failed', code: 'answer_invalid', message: `Nobody could say in ${attempt} tries what one of the approved sources says. The last problem: ${read.message}` }
      messages.push({ role: 'assistant', text: said.text, toolCalls: [], vendor: null }, { role: 'user', text: read.message })
    }
  }

  // --- Holding them against each other ------------------------------------------------------------------------------------------

  private async compare(statements: ReadonlyMap<string, readonly Statement[]>, sources: ReadonlyMap<string, Source>): Promise<FieldResult[] | Settled> {
    for (;;) {
      const round = ++this.rounds
      const { request: { key, scope }, ctx, answers } = this.deps
      const known = await ctx.step(`${key}/answers-${round}`, async () => (await answers.about(scope.areaId, this.place, [...sources.values()])) as unknown as Json, RECORD_OPTIONS)
      const results = this.fields.map((field) => compareField(field, statements.get(field.path)!, sources, known as unknown as Awaited<ReturnType<SourceAnswers['about']>>))
      const conflict = results.find((one) => one.kind === 'conflict')
      if (!conflict) return results
      if (round > MOST_ROUNDS) return this.notKnown('Too many approved sources disagree about it.', results, sources)
      const said = await this.askOwners(conflict, results, sources, round)
      if (said) return said
    }
  }

  /** One question for all fields about which these two disagree. Null: it was answered, and the answer is kept. */
  private async askOwners({ between: [first, second] }: Extract<FieldResult, { kind: 'conflict' }>, results: readonly FieldResult[], sources: ReadonlyMap<string, Source>, round: number): Promise<Settled | null> {
    const { ctx, questions, request, answers } = this.deps
    const { key, scope, until = null } = request
    // in an order that does not depend on the search, so that the same question has the same words in every run
    const [a, b] = [first.source, second.source].sort().map((one) => sources.get(one)!) as [Source, Source]
    const fields = results.flatMap((one) => {
      if (one.kind !== 'conflict') return []
      const [ofA, ofB] = [a, b].map((source) => one.sides.find((side) => side.source === source.key))
      const field = this.fields.find(({ path }) => path === one.field)!
      return ofA && ofB && !isSame(ofA.value, ofB.value, field.schema) ? [{ field, ofA, ofB }] : []
    })
    const requestKey = `${key}/sources-${round}`
    const askedAt = ctx.now().getTime()
    await this.write('conflict', results, sources)
    const questionId = (await ctx.step(requestKey, async () => (await questions.ask({ scope, requestKey, ...questionAbout(this.place, a, b, fields), people: peopleFor(a, b, askedAt) })).questionId, RECORD_OPTIONS)) as string
    const signal = await ctx.waitFor(questionSignal(questionId), until ? { until } : {})
    if (signal.kind === 'deadline') return { kind: 'failed', code: 'overdue', message: 'The time of the run was over before somebody said which of two approved sources is right.' }
    const { state, answer, answeredBy } = signal.value as unknown as Pick<Question, 'state' | 'answer' | 'answeredBy'>
    if (state !== 'answered') return this.notKnown(`Two approved sources disagree about ${named(fields.map(({ field }) => field.path))}, and nobody said in time which one is right.`, results, sources)
    const { right, note = null } = answer as { right: string; note?: string | null }
    this.person = answeredBy
    const saidOf = (source: Source, { quote, value }: Statement): SaidOfSource => ({ title: source.title, address: source.address, owner: source.owner, quote, value, holdsFor: source.holdsFor })
    const kept = fields.map(({ field, ofA, ofB }): KeptAnswer => ({
      field: field.path, between: [a, b].map(({ key: source, version }) => ({ key: source, version })) as KeptAnswer['between'], right: right === NONE ? null : right === 'a' ? a.key : b.key,
      person: answeredBy!, note, said: [saidOf(a, ofA), saidOf(b, ofB)], runId: scope.runId,
    }))
    await ctx.step(
      `${requestKey}/kept`,
      async () => {
        for (const one of kept) await answers.keep(scope.areaId, this.place, one)
        return null
      },
      RECORD_OPTIONS,
    )
    return null
  }

  /** What of the answer is not what the sources say, in words for the agent. Null: nothing. */
  private differences(answer: Json, results: readonly FieldResult[], sources: ReadonlyMap<string, Source>): string | null {
    const lines = results.flatMap((result) => {
      const { path, schema } = this.fields.find((field) => field.path === result.field)!
      const given = valueAt(answer, path) ?? null
      if (result.kind !== 'decided') return given === null ? [] : [`- ${path}: no approved source says anything about it. Leave it out, or give null.`]
      if (given !== null && isSame(given, result.value, schema)) return []
      const [first] = result.by
      return [`- ${path}: ${JSON.stringify(result.value)}, because "${sources.get(first!.source)!.title}" says: ${JSON.stringify(first!.quote)}`]
    })
    return lines.length === 0 ? null : `Your answer is not what the approved sources say for this case. This is what they say:\n${markAsData('approved sources', lines.join('\n'))}\nAnswer again with these values, and let the rest of your answer fit them.`
  }

  // --- How it ends ----------------------------------------------------------------------------------------------------------------

  private get place(): AnswerPlace {
    const { packageName, agent } = this.deps.request
    return { package: packageName, agent: agent.id }
  }

  private async remind(message: string, orElse: () => Settled | Promise<Settled>): Promise<Settled> {
    return this.reminders++ < MOST_REMINDERS ? { kind: 'again', message } : orElse()
  }

  /** "I do not know", with what was found and may not be used. The titles stand in the record only, where they are encrypted. */
  private async notKnown(why: string, results: readonly FieldResult[], sources: ReadonlyMap<string, Source> = new Map()): Promise<Settled> {
    await this.write('not_known', results, sources)
    const left = leftOut([...this.documents.values()])
    const more = left === null ? '' : ` ${left.total === 1 ? 'One document was' : `${left.total} documents were`} found that may not be used: ${left.words}.`
    const closed = this.closed === null || this.closed === why ? '' : ` ${this.closed}`
    return { kind: 'failed', code: 'not_known', message: `I do not know. ${why}${closed}${more}` }
  }

  /** The sources of the answer with their owners and dates, what each of them says, and what was found and not used. */
  private async write(result: Extract<RunEvent, { type: 'sources.compared' }>['result'], results: readonly FieldResult[], sources: ReadonlyMap<string, Source>): Promise<void> {
    const { ctx, record, request: { key, scope }, actor } = this.deps
    const statement = ({ source, value, quote }: Statement, stands: 'holds' | 'wider' | 'other_is_right' | 'open') => ({ source, value, quote, stands })
    const event: RunEvent = {
      type: 'sources.compared', v: 1, step: key, result, person: this.person,
      sources: [...sources.values()].map(({ parts: _, ...source }) => source),
      fields: results.map((one) => ({
        field: one.field,
        value: one.kind === 'decided' ? one.value : null,
        said: [...(one.kind === 'decided' ? one.by.map((side) => statement(side, 'holds')) : one.kind === 'nobody' ? [] : one.sides.map((side) => statement(side, 'open'))), ...one.passedOver.map((side) => statement(side, side.why))],
      })),
      notUsed: [...this.documents.values()].filter(({ why }) => why !== null && why !== 'no_room').map(({ title, address, version, changedAt, why }) => ({ title, address, version, changedAt, why: why! })),
    }
    const eventKey = `${key}/sources-${this.rounds}/${result}-${this.reminders}`
    await ctx.step(
      `${eventKey}/event`,
      async () => {
        await record.append({ scope, eventKey, actor, event })
        return null
      },
      RECORD_OPTIONS,
    )
  }
}

const named = (fields: readonly string[]): string => fields.map((field) => `"${field}"`).join(', ')

function documentAsSource({ key, version, title, address, changedAt, approval, parts }: SourceDocument & { key: string }): Source {
  const { owner, until, holdsFor } = approval!
  return { key, version, title, address, changedAt, owner, until, holdsFor, parts: parts.map(({ place, text }) => (place === '' ? text : `Place: ${place}\n${text}`)) }
}

/** A rule of the map that the agent knows is an approved source too. Its content is its version. */
function ruleAsSource({ id, title, content, owner = STAND_IN, until = null }: KnowledgeEntry): Source {
  const text = JSON.stringify(content, null, 2)
  return { key: `rule:${id}`, version: createHash('sha256').update(text).digest('hex').slice(0, 16), title, address: null, changedAt: null, owner, until, holdsFor: {}, parts: [text] }
}

/** The owners of both are asked at the same moment, and the first answer counts. When both have one owner, a stand-in is asked after a while. */
function peopleFor(a: Source, b: Source, askedAt: number): QuestionRequest['people'] {
  const at = (ms: number) => new Date(askedAt + ms).toISOString()
  return a.owner === b.owner ? { role: a.owner, standInRole: a.owner === STAND_IN ? null : STAND_IN, deadline: at(ANSWER_MS), end: at(2 * ANSWER_MS), ours: true } : { role: a.owner, standInRole: b.owner, deadline: at(0), end: at(2 * ANSWER_MS), ours: true }
}

function questionAbout(place: AnswerPlace, a: Source, b: Source, fields: ReadonlyArray<{ field: ComparedField; ofA: Statement; ofB: Statement }>): Pick<QuestionRequest, 'title' | 'text' | 'form' | 'details' | 'same'> {
  const about = ({ title, owner, version, changedAt, until, holdsFor, address }: Source, letter: string, said: (one: (typeof fields)[number]) => Statement) =>
    [
      `${letter}: ${title}`,
      `Owner: ${ownerWords(owner)}. Version: ${version}${changedAt === null ? '' : `, changed on ${changedAt.slice(0, 10)}`}.${until === null ? '' : ` Approved until ${until}.`}${Object.keys(holdsFor).length === 0 ? '' : ` Holds for: ${wordsOf(holdsFor)}.`}`,
      ...(address === null ? [] : [address]),
      ...fields.map((one) => `${labelOf(one.field)}: ${wordOf(said(one).value)}\n"${said(one).quote}"`),
    ].join('\n')
  const [right, note] = [wordsOfField('sources', 'right'), wordsOfField('sources', 'note')]
  return {
    ...askedAbout('sources', { fields: shortened(fields.map(({ field }) => labelOf(field)).join(', '), 140), sources: [about(a, 'A', ({ ofA }) => ofA), about(b, 'B', ({ ofB }) => ofB)].join('\n\n') }),
    form: {
      type: 'object',
      properties: { right: { type: 'string', enum: ['a', 'b', NONE], title: right.title }, note: { type: 'string', title: note.title, maxLength: 2_000, nullable: true } },
      required: ['right'],
    },
    details: { right: { options: { a: startOf(`A: ${a.title}`, 200), b: startOf(`B: ${b.title}`, 200), [NONE]: right.options[NONE] } } },
    same: createHash('sha256').update(JSON.stringify([place, [a, b].map(({ key, version }) => [key, version]), fields.map(({ field }) => field.path)])).digest('hex'),
  }
}

const shortened = (text: string, most: number): string => (text.length <= most ? text : `${startOf(text, most - 1)}…`)
const labelOf = ({ path, schema }: ComparedField): string => schema.title ?? path
const wordOf = (value: Json): string => (typeof value === 'string' ? value : typeof value === 'boolean' ? (value ? 'yes' : 'no') : JSON.stringify(value))
const wordsOf = (holdsFor: Source['holdsFor']): string => Object.entries(holdsFor).map(([field, values]) => `${field} ${values.join(' or ')}`).join(', ')
