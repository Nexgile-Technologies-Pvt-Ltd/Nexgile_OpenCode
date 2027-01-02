/**
 * Operators hear that a business system is another one than on the day when the package was made (#2215, docs/agents/changed-systems.md): a field that
 * always came stays empty, or no run gets an answer any more that the package can use. Each run for itself sees only its own answer, and the first of the
 * two fails nowhere.
 */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Clock, Json } from '../contracts/index.ts'
import { addTrouble, type AnswersOf, type AreaTx, deleteOldAnswersSeen, deleteTrouble, endOtherShapes, lockAnswersSeen, putAnswersSeen, sha256, type Store } from '../store/index.ts'
import { cameIn, type Count, counted, isGone, isOver, together } from './came.ts'
import type { AnswerAbout, GatewayLog, NoAnswer, SeenAnswers } from './parts.ts'

/** Each program writes what it has counted once in this time, however many answers there were. */
const WRITE_AFTER_MS = 30_000
/** So many runs in a row without an answer that fits. A system that says no may mean what it was asked, so there it takes more. */
const LEAST_OTHER = 3
const LEAST_REFUSED = 5
/** A shape that nobody has asked with for so long belongs to a version of before. */
const OTHER_SHAPE_MS = 60 * 60_000
/** What nobody has used for so long is forgotten, and looked for this often. */
const KEEP_MS = 180 * 24 * 60 * 60_000
const CLEAN_EVERY_MS = 24 * 60 * 60_000
const MOST_RUNS = 1_000
const MOST_NAMED = 10

/** The answer is there and nobody can use it. */
const OTHER: ReadonlySet<string> = new Set(['bad_answer', 'wrong_shape'])
/** The system does not know what it is asked for. Everything else says nothing about its shape: it is away, or this account may not. */
const REFUSED: ReadonlySet<string> = new Set(['server_refused', 'redirected', 'not_found', 'not_there', 'gone', 'no_table', 'no_column', 'bad_query'])

const TROUBLES = { read: 'connection.changed', action: 'connection.changed', start: 'start.changed' } as const
const ANSWER = ''

interface News {
  areaId: string
  of: AnswersOf
  isList: boolean
  fields: Map<string, Count>
  works: Count | null
  last: NoAnswer | null
}

export class StoredAnswers implements SeenAnswers {
  private news = new Map<string, News>()
  /** The runs that had no answer since the last good one. A run that asks again and again is one. */
  private readonly missed = new Map<string, Set<string>>()
  private readonly cleanedAt = new Map<string, number>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly parts: { store: Pick<Store, 'inArea'>; clock: Pick<Clock, 'now'>; log: GatewayLog; writeAfterMs?: number }) {}

  fits(about: AnswerAbout, schema: DataSchema, value: Json): void {
    const news = this.newsOf(about, schema)
    const at = this.parts.clock.now()
    for (const [field, came] of cameIn(schema, value)) news.fields.set(field, counted(news.fields.get(field), came, at))
    // an event that does not fit is refused by itself, and the operators hear of each one
    if (about.kind === 'start') return
    news.works = counted(news.works ?? undefined, true, at)
    news.last = null
    this.missed.delete(keyOf(about.areaId, news.of))
  }

  other(about: AnswerAbout, schema: DataSchema, { code, words, runId }: NoAnswer): void {
    if (!OTHER.has(code) && !REFUSED.has(code)) return
    const news = this.newsOf(about, schema)
    const key = keyOf(about.areaId, news.of)
    const runs = this.missed.get(key) ?? new Set()
    if (runs.has(runId) || runs.size >= MOST_RUNS) return
    this.missed.set(key, runs.add(runId))
    news.works = counted(news.works ?? undefined, false, this.parts.clock.now())
    news.last = { code, words, runId }
  }

  /** Writes what was counted. It never rejects. */
  write(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const all = [...this.news.values()]
    this.news = new Map()
    this.writing = this.writing.then(async () => {
      for (const news of all) {
        try {
          await this.parts.store.inArea(news.areaId, (tx) => this.writeOne(tx, news), 'gateway.answers_seen')
        } catch (error) {
          // a few counts less do no harm
          this.parts.log.warn('answers_not_counted', { connection: news.of.connection, tool: toolOf(news.of), why: error instanceof Error ? error.name : 'unknown error' })
        }
      }
    })
    return this.writing
  }

  private newsOf({ areaId, connection, package: name, kind, tool }: AnswerAbout, schema: DataSchema): News {
    const of: AnswersOf = { connection, package: name, kind, tool, shape: shapeOf(schema) }
    const key = keyOf(areaId, of)
    const known = this.news.get(key)
    if (known) return known
    const news: News = { areaId, of, isList: schema.type === 'array', fields: new Map(), works: null, last: null }
    this.news.set(key, news)
    this.timer ??= setTimeout(() => void this.write(), this.parts.writeAfterMs ?? WRITE_AFTER_MS)
    this.timer.unref()
    return news
  }

  private async writeOne(tx: AreaTx, { areaId, of, isList, fields: seen, works: worked, last }: News): Promise<void> {
    const at = this.parts.clock.now()
    const before = await lockAnswersSeen<Count>(tx, of, at)
    const fields = { ...before.fields, ...Object.fromEntries([...seen].map(([field, news]) => [field, together(before.fields[field], news, at)])) }
    const works = worked ? together(before.works ?? undefined, worked, at) : before.works
    const code = TROUBLES[of.kind]
    const about = aboutOf(of)
    const isOther = last !== null && OTHER.has(last.code)
    const gone = Object.entries(fields).filter(([field, count]) => isGone(count, at, isList && field === ANSWER))
    let told: string | null = null
    let message = ''
    if (works && last && isOver(works, isOther ? LEAST_OTHER : LEAST_REFUSED)) [told, message] = ['works', wordsOfNone(of, works, last, isOther)]
    // it was told by a program that saw the last run, and no run has had an answer since then
    else if (before.told === 'works' && works !== null && works.missed > 0) told = 'works'
    else if (gone.length > 0) [told, message] = [`fields ${JSON.stringify(gone.map(([field]) => field).sort())}`, wordsOfGone(of, gone)]
    await putAnswersSeen(tx, of, { fields, works, told }, at)
    if (told !== null && told !== before.told) {
      await addTrouble(tx, { code, about, message, at })
      this.parts.log.warn('system_changed', { ...about, what: told === 'works' ? 'no answer fits' : 'a field stays empty' })
    }
    if (told === null) {
      const wasBefore = await endOtherShapes(tx, of, new Date(at.getTime() - OTHER_SHAPE_MS))
      if (wasBefore || before.told !== null) await deleteTrouble(tx, { code, about })
    }
    if (at.getTime() - (this.cleanedAt.get(areaId) ?? 0) < CLEAN_EVERY_MS) return
    this.cleanedAt.set(areaId, at.getTime())
    await deleteOldAnswersSeen(tx, new Date(at.getTime() - KEEP_MS))
  }
}

/** A release keeps its shapes, so each of them is worked out once. */
const shapes = new WeakMap<DataSchema, string>()
function shapeOf(schema: DataSchema): string {
  const known = shapes.get(schema) ?? sha256(JSON.stringify(schema)).slice(0, 32)
  shapes.set(schema, known)
  return known
}
const keyOf = (areaId: string, { connection, package: name, kind, tool, shape }: AnswersOf): string => JSON.stringify([areaId, connection, name, kind, tool, shape])
const toolOf = ({ kind, tool }: AnswersOf): string => `${kind}:${tool}`
const aboutOf = (of: AnswersOf): Record<string, string> => (of.kind === 'start' ? { trigger: of.tool } : { connection: of.connection, package: of.package, tool: toolOf(of) })

const whatOf = ({ kind, tool, package: name, connection }: AnswersOf): string =>
  kind === 'start' ? `the events of the start "${tool}"` : `the ${kind} "${tool}" of the package "${name}" over the connection "${connection}"`
const timeOf = (at: string): string => `${at.slice(0, 16).replace('T', ' ')} UTC`
const beforeThat = ({ answers, came }: Count, had: string): string => (answers === 0 ? '' : ` Before that, ${came} of ${answers} ${had}.`)

function wordsOfNone(of: AnswersOf, works: Count, { words, runId }: NoAnswer, isOther: boolean): string {
  const last = words === null ? `What is wrong with it stands in the run ${runId}.` : `It says: ${words}`
  return (
    `Since ${timeOf(works.since!)} no run gets an answer from ${whatOf(of)} that it can use, ${works.missed} in a row.${beforeThat(works, 'did')} ` +
    `${isOther ? 'The system answers, and its answer is another one than the package expects.' : 'The system refuses the call itself.'} ${last} ` +
    'Perhaps the system was changed. Compare what it does today with the file of the package, and make a new version of the package, or have the system put right.'
  )
}

function wordsOfGone(of: AnswersOf, gone: Array<[string, Count]>): string {
  const [[first, count]] = gone as [[string, Count]]
  const isAll = first === ANSWER
  const names = gone.slice(0, MOST_NAMED).map(([field]) => `"${field}"`).join(', ') + (gone.length > MOST_NAMED ? ` and ${gone.length - MOST_NAMED} more` : '')
  const what = isAll ? `Nothing comes any more from ${whatOf(of)}` : `In ${whatOf(of)} nothing stands in ${names} any more`
  const source = of.kind === 'start' ? 'the sender' : 'the system'
  return (
    `${what}: the last ${count.missed} ${of.kind === 'start' ? 'events' : 'answers'} since ${timeOf(count.since!)} were without ${isAll ? 'an entry' : gone.length === 1 ? 'it' : 'them'}.${beforeThat(count, `had ${isAll ? 'one' : gone.length === 1 ? 'it' : `"${first}"`}`)} ` +
    `No run fails because of this, and none says it: what is missing is left out. Perhaps ${source} ${isAll ? 'takes what it is asked in another way since an update' : `calls ${gone.length === 1 ? 'the field' : 'the fields'} otherwise since an update, or nobody fills ${gone.length === 1 ? 'it' : 'them'} any more`}. ` +
    `Look at what ${source} sends today, and make a new version of the package when it has to be another one.`
  )
}
