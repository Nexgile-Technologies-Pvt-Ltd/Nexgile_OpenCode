/**
 * What an entry of the map rests on in a source, and what a change there means for it (ONT-7, docs/agents/map-watch.md).
 *
 * A look at a source gives the facts that one entry needs, and no others: a column, a field of an answer, a sentence. So a new column or
 * a new operation is no change for anybody. Two looks are compared part by part:
 *
 * | Effect | What happened | What the watch does |
 * | --- | --- | --- |
 * | `broken` | a part is gone, or is of another sort | the entry is `outdated` at once |
 * | `maybe` | its limits, its values, its description or the words around it are others | the owner is asked, and the entry stays in use for a time |
 */

export const CHANGE_EFFECTS = ['broken', 'maybe'] as const
export type ChangeEffect = (typeof CHANGE_EFFECTS)[number]

export type ChangeCode =
  /** The part is not there any more. */
  | 'gone'
  /** It is something else now: a number is a text. */
  | 'other_sort'
  /** The service needs something that the entry does not send. */
  | 'new_input'
  /** Two columns of a query have one name now, so that each read is refused. */
  | 'twice'
  /** Fewer of its keys than before find their partner in another source. Counted for the company map alone (CMP-8). */
  | 'partners'
  /** No row has a word any more by which a number chooses its rows. Counted for the company map alone (CMP-8). */
  | 'word'
  /** Something else about it is another one: see `Saying`. */
  | Saying

/** What a source says about a part beside its sort. */
export type Saying = 'type' | 'limits' | 'values' | 'empty' | 'takes_empty' | 'needed' | 'unique' | 'reference' | 'goes_away' | 'words' | 'around' | 'text'

/** One part of a source, as it was at a look. */
export interface Fact {
  /** For people: `the column "amount" of the table "public.invoices"`. */
  what: string
  /** `decimal`, `text`, `table`. `UNKNOWN` when the source does not say it. */
  sort: string
  says?: Partial<Record<Saying, string>>
  /** Names that belong to it, with their sorts. New ones are told only for `needs`; for a table they help to guess a new name. */
  names?: Record<string, string>
}
export type Facts = Record<string, Fact>

export interface Missing {
  place: string
  what: string
  /** Where another name of it would stand: the place of the table, or of the operation. */
  within?: string
  /** A whole table or file: a deployment can take it away for an hour, so a second look comes before the entry is stopped. */
  isWhole: boolean
  /** Nobody knows whether it was ever there, so without an earlier look that saw it the owner is only asked. */
  isUnproven?: boolean
  /** What stands there in its place, as far as a program can tell. */
  instead?: string
}

export interface Change {
  effect: ChangeEffect
  code: ChangeCode
  /** `public.invoices.amount`, `GET /invoices/{invoiceId} answer.total`. */
  place: string
  /** One sentence or two, for the owner. */
  text: string
  isWhole?: boolean
}

/** What a look at a source found for one entry. */
export interface Evidence {
  facts: Facts
  missing: Missing[]
  /** What cannot be right, whatever stood there before: the entry has a number where the source has a day. */
  wrong: Change[]
  /**
   * The source has documents, and only some of them were looked at. Another one can still have what is missing in these, so nobody stops an entry for
   * it, and its owner is asked. A whole table is there or not.
   */
  isOfSome?: true
}

export const UNKNOWN = 'unknown'

/** The fact whose `names` are what a service needs and an entry does not send. */
export const NEEDS = 'needs'

/** An entry with hundreds of changes is one whose source is another one now. */
export const MOST_CHANGES = 100

/** Text that is kept to be compared: short ones as they are, long ones with a sum that tells two of them apart. */
export function kept(text: string, most = 300): string {
  const line = text.toWellFormed().replaceAll('\0', '\uFFFD').replace(/\s+/g, ' ').trim()
  // a character of two units is kept whole or not at all: no database takes half of one
  const end = /[\uD800-\uDBFF]/.test(line[most - 41] ?? '') ? most - 41 : most - 40
  return line.length <= most ? line : `${line.slice(0, end)}… (${line.length} characters, ${sumOf(line)})`
}

/** A short sum of a text. It only tells whether two are the same, and proves nothing against somebody who wants to deceive. */
export function sumOf(text: string): string {
  let [left, right] = [0xdeadbeef, 0x41c6ce57]
  for (let at = 0; at < text.length; at++) {
    const unit = text.charCodeAt(at)
    left = Math.imul(left ^ unit, 2654435761)
    right = Math.imul(right ^ unit, 1597334677)
  }
  left = Math.imul(left ^ (left >>> 16), 2246822507) ^ Math.imul(right ^ (right >>> 13), 3266489909)
  right = Math.imul(right ^ (right >>> 16), 2246822507) ^ Math.imul(left ^ (left >>> 13), 3266489909)
  return ((right >>> 0).toString(16).padStart(8, '0') + (left >>> 0).toString(16).padStart(8, '0'))
}

/** What has changed for an entry since the last look that was right. Without one, only what is missing now is told. */
export function changesFor(before: Facts | null, now: Evidence): Change[] {
  const changes: Change[] = []
  for (const one of now.missing) {
    const was = before?.[one.place]
    const effect = one.isUnproven && !was ? 'maybe' : 'broken'
    const instead = one.instead ?? newNameOf(one, was, before, now.facts)
    const text = `${upper(one.what)} ${now.isOfSome && !one.isWhole ? 'is in none of the documents that were looked at' : was || !one.isUnproven ? 'is gone' : 'is not there'}.`
    changes.push({ effect, code: 'gone', place: one.place, text: `${text}${instead === undefined ? '' : ` ${instead}`}`, ...(one.isWhole ? { isWhole: true } : {}) })
  }
  for (const [place, was] of Object.entries(before ?? {})) {
    const is = now.facts[place]
    if (is) changes.push(...changesOf(place, was, is))
  }
  for (const one of now.wrong) if (!changes.some(({ place, effect }) => place === one.place && effect === 'broken')) changes.push(one)
  return changes.slice(0, MOST_CHANGES).map((one) => (now.isOfSome && one.isWhole !== true ? { ...one, effect: 'maybe' } : one))
}

/**
 * The facts to compare with from now on, after a look that found no change, or null when they are those of before. What it saw for the first
 * time, such as a column that came back, counts as right as it is now. New names beside a part are known from now on, so that they are not
 * taken for the new name of something that goes away later. What was known once stays known, also when the source does not say it today.
 */
export function withNew(before: Facts, now: Facts): Facts | null {
  const next = { ...before }
  let isOther = false
  for (const [place, fact] of Object.entries(now)) {
    const was = next[place]
    if (was && JSON.stringify(was.names) === JSON.stringify(fact.names)) continue
    next[place] = was ? { ...was, names: { ...was.names, ...fact.names } } : fact
    isOther ||= JSON.stringify(next[place]) !== JSON.stringify(was)
  }
  return isOther ? next : null
}

function changesOf(place: string, was: Fact, is: Fact): Change[] {
  if (was.sort === NEEDS) {
    const added = Object.keys(is.names ?? {}).filter((name) => !Object.hasOwn(was.names ?? {}, name))
    return added.map((name) => ({ effect: 'broken', code: 'new_input', place: `${place} ${name}`, text: `${upper(is.what)} needs "${name}" now, and the entry does not send it.` }))
  }
  if (was.sort !== is.sort) {
    if (was.sort === UNKNOWN || is.sort === UNKNOWN) return [{ effect: 'maybe', code: 'other_sort', place, text: was.sort === UNKNOWN ? `${upper(is.what)} is described as ${named(is.sort)} now. Before, nothing said what it is.` : `${upper(is.what)} was ${named(was.sort)}, and nothing says any more what it is.` }]
    return [{ effect: 'broken', code: 'other_sort', place, text: `${upper(is.what)} was ${named(was.sort)} and is ${named(is.sort)} now.` }]
  }
  const names = [...new Set([...Object.keys(was.says ?? {}), ...Object.keys(is.says ?? {})])] as Saying[]
  return names.flatMap((name): Change[] => {
    const [before, after] = [was.says?.[name], is.says?.[name]]
    const text = before === after ? null : SENTENCES[name](upper(is.what), before, after)
    return text === null ? [] : [{ effect: 'maybe', code: name, place, text }]
  })
}

const quoted = (text: string): string => (text.includes('"') || text.length > 80 ? `“${text}”` : `"${text}"`)
const both = (before: string | undefined, after: string | undefined): string => `${after === undefined ? 'It says nothing now.' : `Now: ${quoted(after)}.`}${before === undefined ? '' : ` Before: ${quoted(before)}.`}`

/** Null: this change is good news for everybody who used it before. */
const SENTENCES: Record<Saying, (what: string, before: string | undefined, after: string | undefined) => string | null> = {
  type: (what, before, after) => `${what} has another type. ${both(before, after)}`,
  limits: (what, before, after) => `${what} has other limits. ${after === undefined ? 'Now there are none.' : `Now: ${after}.`}${before === undefined ? '' : ` Before: ${before}.`}`,
  values: (what, before, after) => `${what} has other possible values. ${after === undefined ? 'Now there is no list of them.' : `Now: ${after}.`}${before === undefined ? '' : ` Before: ${before}.`}`,
  empty: (what, _, after) => (after === undefined ? null : `${what} can be empty now.`),
  takes_empty: (what, _, after) => (after === undefined ? `${what} cannot be empty any more.` : null),
  needed: (what, _, after) => (after === undefined ? null : `${what} has to be there now.`),
  unique: (what, _, after) => (after === undefined ? `Nothing holds any more that ${lower(what)} is different in each row.` : null),
  reference: (what, _, after) => (after === undefined ? `The database does not hold any more that ${lower(what)} belong together.` : null),
  goes_away: (what, _, after) => (after === undefined ? null : `${what} goes away: the service says that nobody should use it any more.`),
  words: (what, before, after) => `The description of ${lower(what)} is another one. ${both(before, after)}`,
  text: (what) => `${what} has another text now.`,
  around: (what, before, after) => `The text around ${lower(what)} is another one. ${both(before, after)}`,
}

/** "Perhaps it is …": the one name of the same sort that was not there before. Never more than a guess. */
function newNameOf({ within }: Missing, was: Fact | undefined, before: Facts | null, facts: Facts): string | undefined {
  const [then, now] = [within === undefined ? undefined : before?.[within]?.names, within === undefined ? undefined : facts[within]?.names]
  if (!was || !then || !now) return undefined
  const added = Object.entries(now).filter(([name, sort]) => !Object.hasOwn(then, name) && sort === was.sort)
  return added.length === 1 ? `Perhaps it is "${added[0]![0]}" now: that is new, and also ${named(was.sort)}.` : undefined
}

const named = (sort: string): string => (/^list|^group|^whole/.test(sort) ? `a ${sort}` : `"${sort}"`)
export const upper = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1)
const lower = (text: string): string => text.slice(0, 1).toLowerCase() + text.slice(1)

/** Names one change, so that it is known again: an owner who has said that the entry is right all the same is not asked about it twice. */
export const nameOfChange = ({ effect, code, place, text }: Change): string => sumOf(JSON.stringify([effect, code, place, text]))
/** Names all changes of an entry together. Null for none. */
export const nameOfChanges = (changes: readonly Change[]): string | null => (changes.length === 0 ? null : sumOf(changes.map(nameOfChange).sort().join(' ')))
