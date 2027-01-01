/**
 * Do the parts of a thing find each other? For each part, the rule is tried on the keys that are really there: does it leave nothing of some, does it make
 * two customers the same, and are the keys found in the part that leads (CMP-2, #2434)?
 *
 * The keys of two sources are held against each other in memory. Nothing of them is kept, and a sentence shows a few at most.
 */
import type { KeyReading } from '@nexgile/agent-spec/key-rules'
import type { EntryContent } from '../entry/entry.ts'
import { heard, type NotHeard } from '../across/heard.ts'
import type { RawKey } from '../across/tried.ts'
import { WHY_NOT_HEARD } from '../across/say.ts'
import { columnOf, type TableDescription } from '../from-sql/describe.ts'
import { ROWS } from '../from-sql/limits.ts'
import { UNKNOWN_SORT } from '../from-sql/plain.ts'
import { canBeKey } from '../questions/key-sql.ts'
import { ASKED_AT_ONCE, makerAt, movesAt, type Move } from './common-keys.ts'
import { HOLDS } from './links.ts'
import { ruleAt } from './links-across.ts'
import { failed, fieldsAt, namesIn, notRun, passed, WHY_NOT, type Checked, type FieldAt, type Finding } from './look.ts'
import { noRows } from './objects.ts'
import { type Answer, EXAMPLES, type NoAnswer, type RowQuestions } from './rows.ts'
import { count, listed, percent, quote, shownValue } from './say.ts'

/** What was counted in one part. Null: nobody could look. */
export interface PartNumbers {
  /** Rows, and those in which the source itself has no key. */
  rows: number
  empty: number
  /** Different keys that were looked at, those of which the rule leaves nothing, and those that it makes the same as another one. */
  keys: number
  lost: number
  same: number
  /** Keys that were looked for in the leading part, and those that are there. Null for the leading part. */
  asked: number | null
  found: number | null
}
export interface ThingLook {
  results: Checked[]
  numbers: Record<string, PartNumbers | null>
}

/** One part: its object with the marks of what is personal, and its table. Without one, `why` says what is the matter. */
export interface PartEnd {
  name: string
  part: Record<string, unknown>
  object: EntryContent | null
  at: { table: TableDescription; rows: RowQuestions } | { why: string; isWrong?: true }
}


export const partsIn = (thing: EntryContent): [string, Record<string, unknown>][] =>
  Object.entries((typeof thing.in === 'object' && thing.in !== null ? thing.in : {}) as Record<string, unknown>).filter((one): one is [string, Record<string, unknown>] => typeof one[1] === 'object' && one[1] !== null)
/** The connections in which the parts of a thing lie. */
export const sourcesOfThing = (thing: EntryContent): string[] => [...new Set(partsIn(thing).map(([name, { source }]) => (typeof source === 'string' ? source : name)))]
/** The part that leads, also of a draft that does not say it yet. */
export const leadOf = (thing: EntryContent): string | undefined => (typeof thing.leading === 'string' ? thing.leading : partsIn(thing)[0]?.[0])
/** The fields of the key of a part. */
export const keyOfPart = ({ key }: Record<string, unknown>): string[] => (typeof key === 'string' ? [key] : namesIn(key))

interface Seen extends PartNumbers {
  name: string
  end: { table: TableDescription; rows: RowQuestions }
  fields: FieldAt[]
  reading: KeyReading
  /** The field with the new number of a row that got one. */
  moved?: FieldAt
  /** The keys under which its rows count: of a row that got a new number, that one. */
  common: Set<string>
  /** The common keys of this part are all in `common`. */
  all: boolean
  findings: Finding[]
  isWrong: boolean
}

export async function checkThing(thing: EntryContent, parts: readonly PartEnd[]): Promise<ThingLook> {
  const lead = leadOf(thing)
  const byMatch = parts.filter(({ part }) => typeof part.match === 'string')
  const looks = await Promise.all(parts.filter((part) => !byMatch.includes(part)).map(async (part): Promise<Seen | { name: string; why: string; isWrong?: true }> => {
    const look = 'why' in part.at ? part.at : await lookAtPart(part, part.at, part.name === lead)
    return 'why' in look ? { name: part.name, ...look } : look
  }))
  const seen = looks.filter((look): look is Seen => 'common' in look)
  const unseen = looks.filter((look) => 'why' in look)
  const wrong = unseen.filter(({ isWrong }) => isWrong)
  const sayAll = (all: readonly { name: string; why: string }[]): string => all.map(({ name, why }) => `${quote(name)}: ${why}`).join(' ')
  const findings = seen.flatMap((one) => one.findings)
  const notAll = seen.filter(({ all }) => !all)
  const more = [sayAll(unseen), ...byMatch.map(({ name, part }) => `The partners of ${quote(name)} are found by the match ${quote(String(part.match))}, which says itself how many that are.`), ...notAll.map(({ name, keys }) => `Of ${quote(name)}, only ${count(keys, 'key')} were looked at.`)].filter((text) => text !== '').join(' ') || undefined
  const keys = wrong.length > 0 || seen.some(({ isWrong }) => isWrong) ? failed('common key', findings, more) : unseen.length > 0 || parts.length === 0 ? notRun('common key', [...findings.map(({ text }) => text), more ?? 'It has no part yet.'].join(' ')) : passed('common key', findings, more)
  const results = [keys]
  if (parts.length - byMatch.length > 1) results.push(await partners(seen, unseen.map(({ name }) => name), lead))
  return { results, numbers: Object.fromEntries(parts.map(({ name }) => { const one = seen.find((look) => look.name === name); return [name, one ? { rows: one.rows, empty: one.empty, keys: one.keys, lost: one.lost, same: one.same, asked: one.asked, found: one.found } : null] })) }
}

/** Keys of a part, and whether they are all. */
interface Some { keys: RawKey[]; all: boolean }

/** `007 and 7`, or nothing when a part of the key is personal. */
const shownKey = (key: readonly (string | null)[]): string => (key.length === 1 ? shownValue(key[0]!) : `(${key.map(shownValue).join(', ')})`)

async function lookAtPart({ name, part, object }: PartEnd, end: { table: TableDescription; rows: RowQuestions }, leads: boolean): Promise<Seen | { why: string; isWrong?: true }> {
  const own = fieldsAt(object!)
  const fields = keyOfPart(part).map((field) => own.find((one) => one.field === field))
  if (fields.length === 0) return { why: 'It does not say which field is its key.', isWrong: true }
  if (fields.includes(undefined)) return { why: 'A field of its key is no field of its object any more.', isWrong: true }
  const all = fields as FieldAt[]
  const sorts = all.map(({ column }) => columnOf(end.table, column))
  const odd = all.find((_, index) => sorts[index] !== undefined && !canBeKey(sorts[index]!))
  if (odd) return { why: `${quote(odd.field)} holds a time, a yes or no, or a document. Each system writes that in its own way, so it is no part of a key.`, isWrong: true }
  const moved = part.moved_to === undefined ? undefined : own.find((one) => one.field === part.moved_to)
  if (part.moved_to !== undefined && !moved) return { why: 'The field for its new number is no field of its object any more.', isWrong: true }
  if (moved && !canBeKey(columnOf(end.table, moved.column) ?? UNKNOWN_SORT)) return { why: `${quote(moved.field)} holds a time, a yes or no, or a document, and that is no new number.`, isWrong: true }
  const { keys: ask } = end.rows
  if (!ask) return { why: 'Its keys cannot be looked at yet: it is not asked in SQL.' }
  const place = { table: end.table, columns: all.map(({ column }) => column) }
  // one source that is away is no reason to know nothing about the others
  const no = (why: keyof typeof WHY_NOT_HEARD) => ({ why: WHY_NOT_HEARD[why] })
  const counted = await heard(ask.count(place))
  if (!counted.ok) return no(counted.why)
  const { rows, empty, long, isKey, keys: different } = counted.value
  if (rows === 0) return { why: noRows(end.table) }
  // one more than these is asked for, and tells whether they are all
  const most = Math.max(1, Math.min(ROWS, (ask.most ?? Number.POSITIVE_INFINITY) - 1))
  // the first ones of very many are the oldest ones, and a source can write its new keys in another way
  const some = await heard(different > most ? ask.look(place, most).then((answer): Answer<Some> => (answer.ok ? { ok: true, value: { keys: answer.value, all: false } } : answer))
    : ask.keys(place, most).then((answer): Answer<Some> => (answer.ok ? { ok: true, value: { keys: answer.value.keys.map(({ key }) => key), all: answer.value.all } } : answer)))
  if (!some.ok) return no(some.why)

  const reading = part as KeyReading
  const keyPlace = { table: end.table, fields: all, reading }
  const make = makerAt(keyPlace)
  // a source gives them in any order, and the sentence is the same each time
  const raw = some.value.keys.toSorted((a, b) => { const [left, right] = [a.join('\0'), b.join('\0')]; return left < right ? -1 : left > right ? 1 : 0 })
  const made = Map.groupBy(raw, (key) => make(key))
  const gone = made.get(null) ?? []
  const together = [...made].filter(([common, keys]) => common !== null && keys.length > 1) as [string, (typeof raw)][]
  const same = together.reduce((sum, [, keys]) => sum + keys.length, 0)
  made.delete(null)
  const common = new Set([...made.keys()] as string[])
  const movedRows = moved ? await movesAt(ask, { ...keyPlace, moved }, most) : null
  if (movedRows && !movedRows.ok) return no(movedRows.why)
  const moves = movedRows?.moves ?? []
  const lostWay = await lostWays(moves, isKey, async (keys) => (some.value.all ? { ok: true, value: common } : heard(ask.have(keyPlace, keys))))
  if ('why' in lostWay) return no(lostWay.why)
  // nobody counts a row under its old number any more
  if (isKey) for (const { from } of moves) if (from !== null) common.delete(from)
  for (const { to } of moves) common.add(to)

  const names = all.map(({ field }) => field)
  // of some of the keys nobody sees that two of the rest become one, so the database counts that for all of them
  const whole = isKey && same === 0 && !some.value.all ? await heard(ask.joined(place, ruleAt(names, reading))) : null
  const sameOfAll = whole?.ok ? whole.value.same : 0
  const isShown = !all.some(({ personal }) => personal) && end.rows.showsNothing !== true
  const findings: Finding[] = []
  const say = (code: Finding['code'], n: number, of: number, text: string) => findings.push({ code, fields: names, count: n, of, text: `In ${quote(name)}, ${text}` })
  if (same > 0) {
    const examples = together.slice(0, EXAMPLES).map(([common, keys]) => `${keys.slice(0, 2).map(shownKey).join(' and ')} both become ${shownValue(common)}`)
    say('keys_same', same, raw.length, `the rule makes ${same.toLocaleString('en-US')} of ${count(raw.length, 'key')} the same as another one${isShown ? `: ${examples.join('; ')}` : ''}.${isKey ? ' Each of them has a row of its own there. If two of them are not one and the same, the rule is the wrong one.' : ''}`)
  }
  if (sameOfAll > 0) say('keys_same', sameOfAll, rows, `the rule makes ${count(sameOfAll, 'key')} the same as another one, of all ${rows.toLocaleString('en-US')}. Each of them has a row of its own there. If two of them are not one and the same, the rule is the wrong one.`)
  if (gone.length > 0) say('key_lost', gone.length, raw.length, `the rule leaves nothing of ${gone.length.toLocaleString('en-US')} of ${count(raw.length, 'key')}${isShown ? `, such as ${gone.slice(0, EXAMPLES).map(shownKey).join(', ')}` : ''}.`)
  if (empty + long > 0) say('key_empty', empty + long, rows, `${(empty + long).toLocaleString('en-US')} of ${count(rows, 'row')} ${empty + long === 1 ? 'has' : 'have'} no key${long > 0 ? ', or a text that is too long for one' : ''}. Such a row belongs to nobody in an answer.`)
  const { asked: news, nowhere, onward } = lostWay
  const inMoved = (keys: readonly string[]): string => (isShown && !moved!.personal ? `, such as ${keys.slice(0, EXAMPLES).map(shownValue).join(', ')}` : '')
  const ofNew = (n: number) => `${n.toLocaleString('en-US')} of ${count(news, 'new number')} in ${quote(moved!.field)} ${n === 1 ? 'is that' : 'are those'} of`
  if (nowhere.length > 0) say('moved_nowhere', nowhere.length, news, `${ofNew(nowhere.length)} no row${inMoved(nowhere)}. Either that row was deleted, or the number is wrong.`)
  if (onward.length > 0) say('moved_nowhere', onward.length, news, `${ofNew(onward.length)} a row that got a new number itself${inMoved(onward)}. A new number is followed once, so the first row has to name the last one.`)
  const tooMany = (n: number) => raw.length - n < HOLDS * raw.length
  return {
    name, end, fields: all, reading, ...(moved && { moved }), common, all: some.value.all && (movedRows?.all ?? true), findings,
    rows, empty: empty + long, keys: raw.length, lost: gone.length, same: same + sameOfAll, asked: null, found: null,
    // the part that leads says which ones there are, so no two of its rows can be one. In another part a customer can have two rows, and a few of them are no mistake of the
    // rule. Where the map says which of several rows counts, two can be one in each part. Nothing but rows without a key is no part at all
    isWrong: raw.length === 0 || tooMany(gone.length) || news - nowhere.length - onward.length < HOLDS * news || (isKey && (leads && part.first_by === undefined ? same + sameOfAll > 0 : tooMany(same) || rows - sameOfAll < HOLDS * rows)),
  }
}

/** The new numbers that lead to no row, and those that lead to one that got a new number itself. */
async function lostWays(moves: readonly Move[], isKey: boolean, have: (keys: readonly string[]) => Promise<{ ok: true; value: Set<string> } | { ok: false; why: NotHeard }>): Promise<{ asked: number; nowhere: string[]; onward: string[] } | { why: NotHeard }> {
  const wanted = [...new Set(moves.map(({ to }) => to))].toSorted().slice(0, ASKED_AT_ONCE)
  if (wanted.length === 0) return { asked: 0, nowhere: [], onward: [] }
  const there = await have(wanted)
  if (!there.ok) return there
  // where several rows have one number, another one of them can have stayed
  const left = new Set(isKey ? moves.map(({ from }) => from) : [])
  return { asked: wanted.length, nowhere: wanted.filter((key) => !there.value.has(key)), onward: wanted.filter((key) => there.value.has(key) && left.has(key)) }
}

/** How many keys of each part are in the one that leads. It says which ones there are, and a customer of the support that the CRM does not know is nobody in an answer. */
async function partners(seen: readonly Seen[], unseen: readonly string[], leading: string | undefined): Promise<Checked> {
  const lead = seen.find(({ name }) => name === leading)
  if (!lead) return notRun('partners', `Nobody could look at ${leading === undefined ? 'the part that leads' : quote(leading)}, which leads.`)
  const [findings, notes]: [Finding[], string[]] = [[], []]
  let [isWrong, isUnknown] = [false, unseen.length > 0]
  for (const part of seen) {
    if (part === lead || part.common.size === 0) continue
    const there = await foundIn(lead, [...part.common])
    if ('why' in there) { isUnknown = true; notes.push(`${quote(part.name)}: ${there.why}`); continue }
    const { asked, found } = there
    Object.assign(part, { asked: asked.length, found: found.size })
    const missing = asked.filter((key) => !found.has(key))
    if (found.size === 0) isWrong = true
    if (missing.length === 0) continue
    const isShown = ![...part.fields, ...lead.fields].some(({ personal }) => personal) && part.end.rows.showsNothing !== true
    findings.push({
      code: 'no_partner', fields: part.fields.map(({ field }) => field), count: missing.length, of: asked.length,
      text: `${missing.length.toLocaleString('en-US')} of ${count(asked.length, 'key')} (${percent(missing.length, asked.length)}) of ${quote(part.name)} ${missing.length === 1 ? 'is' : 'are'} not in ${quote(lead.name)}${isShown ? `, such as ${missing.slice(0, EXAMPLES).map(shownValue).join(', ')}` : ''}.`,
    })
  }
  if (unseen.length > 0) notes.push(`Nobody could look at ${listed(unseen)}.`)
  const note = notes.join(' ') || undefined
  if (isWrong) return failed('partners', findings, [note, 'Not one key is the same, so the rule or the key is the wrong one.'].filter(Boolean).join(' '))
  return isUnknown ? notRun('partners', [...findings.map(({ text }) => text), note!].join(' ')) : passed('partners', findings, note)
}

/** Which of these keys the leading part has. With very many there, it is asked for some of them, spread over all. */
async function foundIn(lead: Seen, keys: readonly string[]): Promise<{ asked: readonly string[]; found: Set<string> } | { why: string }> {
  if (lead.all) return { asked: keys, found: new Set(keys.filter((key) => lead.common.has(key))) }
  // a source that gives fewer rows in one answer is asked for fewer
  const most = Math.min(ASKED_AT_ONCE, lead.end.rows.keys!.most ?? ASKED_AT_ONCE)
  const step = Math.max(1, keys.length / most)
  const asked = Array.from({ length: Math.min(keys.length, most) }, (_, index) => keys[Math.floor(index * step)]!)
  const answer = await lead.end.rows.keys!.have({ table: lead.end.table, fields: lead.fields, reading: lead.reading, ...(lead.moved && { moved: lead.moved }) }, asked)
  return answer.ok ? { asked, found: answer.value } : { why: WHY_NOT[answer.why] }
}
