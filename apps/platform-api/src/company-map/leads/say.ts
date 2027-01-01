/**
 * ONE-5 (#2445): what stands below an answer over many records, such as a sum: of how many of them the systems do not say the same of a field that is in it, out of the numbers of the last count. No
 * source is asked for it. Whoever may not read one of these systems as a whole hears no number, and not that there is one.
 */
import type { AskableTable, CheckedQuestion } from '@nexgile/agent-spec/asked'
import { sayCounted, type Telling, type UsedField, usedFields } from '@nexgile/data-across/differ'
import type { OrgTx } from '@nexgile/db'
import type { DataEnv } from '../../data-connections/env.ts'
import { EVERYTHING } from '../access.ts'
import { readTexts } from '../store.ts'
import { isBeside } from './count.ts'
import { type FieldCount, fieldCounts } from './store.ts'
import { type Looker, type Readable, readableIn, readsField, shapeOf } from './thing.ts'

export interface ToSay {
  question: CheckedQuestion
  tables: readonly AskableTable[]
  /** Both values of single records are said already. */
  isSaid: boolean
  isForOthers: boolean
  /** A question about what counted once says nothing about today. */
  isOfToday: boolean
  telling: (things: readonly string[]) => Promise<Telling>
}
export async function sayFields(env: Pick<DataEnv, 'db' | 'isOn' | 'now'>, tx: OrgTx, who: Looker, { question, tables, isSaid, isForOthers, isOfToday, telling }: ToSay): Promise<{ said: string[]; open: UsedField[] }> {
  const used = usedFields(question, tables, isSaid)
  if (used.length === 0) return { said: [], open: [] }
  const things = [...new Map(used.map(({ table }) => [table.id, table])).values()]
  const known = new Map<string, { count: FieldCount; here: Readable }>()
  if (isOfToday) for (const [id, count] of await fieldCounts(tx, things.map(({ id }) => id))) if (await isOfNow(tx, id, count)) known.set(id, { count, here: await readableIn(env, tx, who, things.find((one) => one.id === id)!, { isForOthers }) })
  const tells = await telling(things.map(({ id }) => id))
  return {
    said: used.flatMap((one) => {
      const { count, here } = known.get(one.table.id) ?? {}
      const { parts, things: all = 0, part = null } = { parts: null, ...count?.numbers, ...(count?.numbers && { parts: count.numbers.fields.find(({ field }) => field === one.field) ?? null }) }
      const isOpen = Object.hasOwn(one.table.thing!.open, one.field)
      const isTheirs = parts !== null && here !== undefined && isBeside(parts, isOpen ? null : one.table.thing!.from[one.field]!.part) && readsField(one.table, here, one.field, Object.keys(parts.parts))
      return sayCounted({ used: one, numbers: isTheirs ? parts : null, things: all, isPart: part !== null, on: count?.countedAt?.toISOString().slice(0, 10) ?? '' }, tells)
    }),
    open: used.filter(({ table, field }) => Object.hasOwn(table.thing!.open, field)),
  }
}
/** Whether numbers are about the systems, the key and the tables that the map has now. */
export async function isOfNow(tx: OrgTx, id: string, { numbers }: FieldCount): Promise<boolean> {
  if (numbers === null) return false
  const [text] = await readTexts(tx, EVERYTHING, { keys: [{ kind: 'thing', id }] })
  return text !== undefined && numbers.shape === (await shapeOf(tx, text))
}
