/**
 * "We come tomorrow" was written on Monday, somebody says yes on Wednesday, and the customer waits at home on Thursday (#2215, docs/agents/days-that-move.md).
 * An action can go out on another day than its text was written: after a yes, in the morning, when somebody has repaired the connection, or at the end of a
 * long workflow. An agent hears that first and writes the day itself. What no step writes anew, a person decides, with what the words meant and what
 * whoever reads them now takes them for.
 */
import { type DayInField, movingWordsIn } from '@nexgile/agent-spec/claims'
import { looksBack, type MovingWord, type ReadAt, readsOn } from '@nexgile/agent-spec/moved-days'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { textsOfInput } from '@nexgile/agent-spec/unfinished'
import type { ActionRequest, Json, JsonObject, Refusal, RunScope } from '../contracts/index.ts'
import { openRow, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { listEventsOfFamily, type Store } from '../store/index.ts'
import type { PreparedAction } from './release.ts'
import { dayIn } from './taken.ts'

export const DAYS_MOVED: Refusal = 'days_moved'

/** The days and the moments that stand in fields of their own. */
function daysInFields(schema: DataSchema, value: Json | undefined, path = ''): DayInField[] {
  if (value === undefined || value === null) return []
  if (schema.type === 'array') return Array.isArray(value) ? value.flatMap((one, at) => daysInFields(schema.items, one, `${path}/${at}`)) : []
  if (schema.type === 'object') return typeof value !== 'object' || Array.isArray(value) ? [] : Object.entries(schema.properties).flatMap(([name, field]) => (Object.hasOwn(value, name) ? daysInFields(field, value[name], `${path}/${name}`) : []))
  if (schema.type !== 'string' || typeof value !== 'string' || Number.isNaN(Date.parse(value))) return []
  return schema.format === 'date' ? [{ path, kind: 'day', value }] : schema.format === 'date-time' ? [{ path, kind: 'moment', value }] : []
}

/** What in this input holds only for some days. `now`: for what nobody says when it was written. */
export function movingIn(tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>, input: JsonObject, written: ActionRequest['written'], timeZone: string, now: Date): MovingWord[] {
  const { texts } = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input)
  return movingWordsIn({
    // a template is for each day on which somebody uses it
    texts: texts.filter(({ isTemplate }) => !isTemplate), fields: daysInFields(tool.input, input),
    writtenAt: (path, words) => {
      const moment = (words !== null && written?.earlier?.find((one) => one.path === path && one.words === words.words)?.at) || written?.at || now.toISOString()
      return { day: dayIn(moment, timeZone), moment }
    },
  })
}

/** What an agent was told of it, as the record keeps it. */
export const detailsOfMoved = (moved: readonly MovingWord[]): JsonObject => ({ words: [...new Set(moved.map(nameOf))] })
const nameOf = ({ written, path }: MovingWord): string => written?.toLowerCase() ?? path

export class DaysThatMove {
  constructor(private readonly parts: { store: Store; keys: RuntimeKeys }) {}

  /** Whether this run was told of each of these words before. Who sends them once more means them so, and a person decides. */
  async isHeard(scope: RunScope, requestKey: string, moved: readonly MovingWord[]): Promise<boolean> {
    const { store, keys } = this.parts
    const { areaId, runId } = scope
    const { key, events } = await store.inArea(areaId, async (tx) => ({ key: await readCaseKey(keys, tx, scope), events: (await listEventsOfFamily(tx, runId, ['action.refused'])).events }), 'gateway.moved-heard')
    const heard = new Set<string>()
    for (const row of events) {
      const { event } = await openRow(store, { areaId, caseId: row.caseId, runId: row.runId }, row, key)
      // the same request comes again after a restart, and hears the same again
      if (event.type !== 'action.refused' || event.problem.code !== DAYS_MOVED || (row.runId === runId && event.requestKey === requestKey)) continue
      const { details } = event.problem
      const words = typeof details === 'object' && details !== null && !Array.isArray(details) ? details.words : null
      if (Array.isArray(words)) for (const word of words) if (typeof word === 'string') heard.add(word)
    }
    return moved.every((word) => looksBack(word) || heard.has(nameOf(word)))
  }
}

const LONG = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const dayWords = (day: string): string => LONG.format(new Date(`${day.slice(0, 10)}T00:00:00Z`))

function says(word: MovingWord, at: ReadAt): string {
  const { path, written, says: kind, meant, writtenOn } = word
  const field = `"${path.slice(1).replaceAll('/', '.')}"`
  if (written === null) return `${field} is ${kind === 'moment' ? meant : dayWords(meant)}, and that is over by then.`
  if (kind === 'date') return `${field} says “${written}”, and that day is over by then.`
  const reads = readsOn(word, at.day)
  const named = (day: string): string => (kind === 'week' ? `the week from ${dayWords(day)}` : kind === 'month' ? `the month from ${dayWords(day)}` : dayWords(day))
  const meaning = `${field} says “${written}”. When it was written, on ${dayWords(writtenOn)}, that was ${named(meant)}.`
  return `${meaning} Whoever reads it when it goes out ${reads === null ? 'can take it for another one' : `takes it for ${named(reads)}`}.`
}

/** What an agent hears before a person is asked. `goesOut`: when that is and why, in a sentence. */
export const tellMoved = (moved: readonly MovingWord[], at: ReadAt, goesOut: string): string =>
  [
    goesOut,
    ...moved.map((word) => `- ${says(word, at)}`),
    'Look whether what you say is still right on that day, with your tools where you are not sure. Then write each day with its date, such as “on Friday, 8 January”, and send it again.',
  ].join('\n')
/** When it goes out, where nothing but a yes or a repaired connection has held it back. */
export const goesOutNow = (at: ReadAt): string => `This goes out today, on ${dayWords(at.day)}, and it was written before.`
