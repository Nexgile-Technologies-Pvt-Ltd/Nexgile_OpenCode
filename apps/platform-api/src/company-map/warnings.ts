/**
 * What a program sees when it holds an entry of the company map against the others, and what nobody has done wrong in one entry alone (#2426). Two entries have one name and say nothing of each
 * other, so whoever asks for it has two meanings. Or a thing finds its rows by a field by which agents may not bring tables together, so each question across the sources is refused. Or a thing and a
 * table have one id, by which a question names both, and then it means the table. Or the system that leads for a field keeps it out of every answer, and another one does not. It is said where
 * somebody writes and where somebody decides, and keeps nobody from approving: whether two texts mean the same, and whether a field may be used, only a person knows. But it is approved by itself, and
 * not among fifty others.
 */
import type { OrgTx } from '@nexgile/db'
import { isSameTerm, Terms, textOfEntry, wordsOfEntry } from '@nexgile/agent-ontology/sayings'
import type { OpenPoint } from '@nexgile/agent-ontology/entry'
import { isKept } from '@nexgile/agent-spec/meanings'
import type { CompanyMapKind } from '@nexgile/platform-client'
import type { OpenSources } from './access.ts'
import { isGroup, nameOf, namesIn } from './needs.ts'
import { withoutPapers } from './papers/hide.ts'
import { entriesCalled, readEntries, readNamed, titleOf, type CompanyEntry } from './store.ts'

type Written = Pick<CompanyEntry, 'kind' | 'content'> & { state?: string }
const MOST_TEXT = 300
const MOST_TWINS = 3

/** With which other kinds an entry shares its names. A thing and the table in it may be called the same, and so may a thing and how many there are of it. */
const SHARES: Readonly<Partial<Record<CompanyMapKind, readonly CompanyMapKind[]>>> = { word: ['word', 'number', 'thing'], number: ['number', 'word'], thing: ['thing', 'word'] }
/** A word that stands for a thing is called as the thing is, and how many there are of it too: "Claim", and the number "Claims". */
const standsForThing = ({ kind, content }: Written): boolean => kind === 'word' && isGroup(content.stands_for) && typeof content.stands_for.thing === 'string'

const clip = (text: string): string => { const line = text.replace(/\s+/gu, ' ').trim(); return line.length > MOST_TEXT ? `${line.slice(0, MOST_TEXT - 1).trimEnd()}…` : line }

const namesOf = ({ content }: Written): string[] => wordsOfEntry(content).filter((word) => word.trim() !== '')
/** The entries that go by one of its names and say nothing of it, as it says nothing of them. */
async function twinsOf(tx: OrgTx, open: OpenSources, entry: Written): Promise<OpenPoint[]> {
  const among = SHARES[entry.kind]
  const own = namesOf(entry)
  return !among || own.length === 0 ? [] : twinsAmong(open, entry, (await entriesCalled(tx, own, among, open)).map((row) => row.entry))
}
function twinsAmong(open: OpenSources, { kind, content }: Written, others: Iterable<Written>): OpenPoint[] {
  const own = namesOf({ kind, content })
  const name = nameOf({ kind, id: content.id })
  const names = new Set(namesIn(kind, content).map(nameOf))
  const found: OpenPoint[] = []
  for (const entry of others) {
    const other = nameOf({ kind: entry.kind, id: entry.content.id })
    if ((entry.kind === 'number' && standsForThing({ kind, content })) || (kind === 'number' && standsForThing(entry))) continue
    if (other === name || names.has(other) || namesIn(entry.kind, entry.content).some((key) => nameOf(key) === name)) continue
    const theirs = withoutPapers(entry.content, open.closed)
    const shared = own.find((word) => wordsOfEntry(theirs).some((one) => isSameTerm(one, word)))
    if (shared === undefined) continue
    const title = titleOf(theirs)
    const says = textOfEntry(theirs)
    const isWord = kind !== entry.kind
    found.push({
      kind: 'warning', code: 'same_name', risk: 'middle',
      text: [
        isSameTerm(title, shared) ? `The map also has the ${entry.kind} "${title}".` : `The ${entry.kind} "${title}" is called "${shared}" too.`,
        says === null ? 'It does not say what it means.' : `It says: "${clip(says)}"`,
        `When both mean the same, ${isWord ? `let the word stand for the ${kind === 'word' ? entry.kind : kind}` : 'take one of them out'}. When they do not, give one of them another name: whoever asks for "${shared}" now gets two meanings.`,
      ].join(' '),
    })
    if (found.length === MOST_TWINS) break
  }
  return found
}

const fieldsOfKey = (key: unknown): string[] => (Array.isArray(key) ? key : [key]).filter((name) => typeof name === 'string')

/** Where a thing or a link finds the rows of an object, by which of its fields. */
function endsOf({ kind, content }: Written): Array<{ object: string; fields: string[]; at: string }> {
  if (kind === 'thing') {
    const parts = Object.entries(isGroup(content.in) ? content.in : {}).flatMap(([name, part]) => (isGroup(part) && typeof part.object === 'string' ? [{ object: part.object, fields: fieldsOfKey(part.key), at: `in.${name}` }] : []))
    // one that lies in one place alone is found there, and brings nothing together
    return parts.length > 1 ? parts : []
  }
  if (kind !== 'link') return []
  return ['from', 'to'].flatMap((side) => { const end = content[side]; return isGroup(end) && typeof end.object === 'string' ? [{ object: end.object, fields: fieldsOfKey(end.fields), at: side }] : [] })
}

/** The fields by which rows are brought together, and that do not say that they may be used for it. */
function notJoined(entry: Written, named: readonly Written[]): OpenPoint[] {
  const objects = new Map(named.flatMap(({ kind, content }) => (kind === 'object' ? [[content.id, content] as const] : [])))
  return endsOf(entry).flatMap(({ object: id, fields, at }): OpenPoint[] => {
    const object = objects.get(id)
    // nobody asks a table that is not for questions
    if (!object || !isGroup(object.questions) || !isGroup(object.fields)) return []
    const all = object.fields
    const closed = fields.filter((name) => { const field = all[name]; return isGroup(field) && field.agents_may !== 'never' && !(Array.isArray(field.agents_may) && field.agents_may.includes('join')) })
    if (closed.length === 0) return []
    const words = closed.map((name) => `"${name}"`).join(', ')
    return [{
      kind: 'warning', code: 'not_joined', field: at, risk: 'middle',
      text: `The rows of "${titleOf(object)}" are found by ${words}, and "${titleOf(object)}" does not say that tables may be brought together by ${closed.length === 1 ? 'this field' : 'these fields'}. So every question that goes this way is refused. Open "${titleOf(object)}" and allow it there.`,
    }]
  })
}

/**
 * Somebody chose a system for a field that the map keeps out of every answer there, and another one has the same field open. From then on nobody gets an answer about the field, also those who got one
 * before, and whoever asks hears only that no question may touch it.
 */
function keptFrom({ kind, content }: Written, named: readonly Written[]): OpenPoint[] {
  const parts = kind === 'thing' && isGroup(content.in) ? content.in : null
  if (!parts || !isGroup(content.leads)) return []
  const objects = new Map(named.flatMap(({ kind, content }) => (kind === 'object' ? [[content.id, content] as const] : [])))
  const fieldIn = (name: string, of: string) => {
    const part = Object.hasOwn(parts, name) ? parts[name] : undefined
    const object = isGroup(part) && typeof part.object === 'string' ? objects.get(part.object) : undefined
    const own = isGroup(part) && isGroup(part.fields) && Object.hasOwn(part.fields, of) ? part.fields[of] : of
    const field = object && isGroup(object.fields) && typeof own === 'string' && Object.hasOwn(object.fields, own) ? object.fields[own] : undefined
    // nobody asks a table that is not for questions
    return object && isGroup(object.questions) && isGroup(field) ? { object, own: own as string, isKept: isKept(field as Parameters<typeof isKept>[0]) } : null
  }
  return Object.entries(content.leads).flatMap(([name, leading]): OpenPoint[] => {
    const here = typeof leading === 'string' ? fieldIn(leading, name) : null
    if (!here?.isKept || !Object.keys(parts).some((part) => part !== leading && fieldIn(part, name)?.isKept === false)) return []
    return [{
      kind: 'warning', code: 'leads_kept', field: `leads.${name}`, risk: 'middle',
      text: `For "${name}" the value of "${leading as string}" counts, and "${titleOf(here.object)}" keeps "${here.own}" out of every answer. So nobody gets an answer about "${name}" any more. Open "${titleOf(here.object)}" and say what may be done with this field, or let another system lead.`,
    }]
  })
}

/** A table of which a question can be asked. */
const isAsked = ({ questions, table }: Written['content']): boolean => isGroup(questions) && typeof table === 'string'
/** The entry that would have its id in a question: of a thing the table, of a table the thing. */
const besideInQuestions = ({ kind, content }: Written): Array<{ kind: 'object' | 'thing'; id: string }> => (kind === 'thing' ? [{ kind: 'object', id: content.id }] : kind === 'object' && isAsked(content) ? [{ kind: 'thing', id: content.id }] : [])
/**
 * A question names tables and things by their ids, and with one id for the two it means the table: nobody ever gets an answer out of the thing. The map gives no such id by itself (`sharedIds`), and a
 * file or a program can bring one. The thing says it, and the table only when it would take away a thing that counts.
 */
function sameId({ kind, content }: Written, other: Written | undefined): OpenPoint[] {
  if (!other || (kind === 'thing' ? !isAsked(other.content) : other.state !== 'approved')) return []
  const title = titleOf(other.content)
  return [{
    kind: 'warning', code: 'same_id', risk: 'middle',
    text: kind === 'thing'
      ? `The table "${title}" has the id "${content.id}" too. A question with this name means the table, so nobody gets an answer out of this thing. Write the thing again under another name, and take this one out.`
      : `The thing "${title}" has the id "${content.id}" too. A question with this name then means the table, so nobody gets an answer out of the thing any more. Write the thing again under another name first.`,
  }]
}

/** What there is to say about this entry beside the others. `named`: the entries that it names, as this person may see them. */
export async function warningsOf(tx: OrgTx, open: OpenSources, entry: Written, named: readonly Written[]): Promise<OpenPoint[]> {
  const beside = besideInQuestions(entry)
  const [other] = beside.length > 0 ? await readEntries(tx, beside, open) : []
  return [...(await twinsOf(tx, open, entry)), ...notJoined(entry, named), ...keptFrom(entry, named), ...sameId(entry, other && !other.removed ? other.entry : undefined)]
}

/** Every other kind has nothing that the others could say against it. */
const hasWarnings = (entry: Written): boolean => SHARES[entry.kind] !== undefined || entry.kind === 'link' || besideInQuestions(entry).length > 0

/** The same for an entry of which nobody has read yet what it names. */
export async function warnedOf(tx: OrgTx, open: OpenSources, entry: Written): Promise<OpenPoint[]> {
  if (!hasWarnings(entry)) return []
  const { rows } = await readNamed(tx, entry.kind, entry.content, open)
  return warningsOf(tx, open, entry, rows.flatMap(({ removed, entry: other }) => (removed ? [] : [other])))
}

/**
 * Which of these have something against them that only the whole map knows, by their names: the same answer as `warnedOf` gives for each of them, for a list or a picture of many.
 * `all`: every entry as it is written now, as far as this person sees it. Null: what has to be known of the others is read.
 */
export async function warnedAmong(tx: OrgTx, open: OpenSources, some: readonly Written[], all: readonly Written[] | null): Promise<Set<string>> {
  const asked = some.filter(hasWarnings)
  if (asked.length === 0) return new Set()
  const named = asked.filter((entry) => SHARES[entry.kind] !== undefined)
  const others = all ?? (await entriesCalled(tx, named.flatMap(namesOf), ['word', 'number', 'thing'], open, 200 * Math.max(1, named.length))).map(({ entry }) => entry)
  const nameFor = ({ kind, content }: Written): string => nameOf({ kind, id: content.id })
  const around = new Map(asked.flatMap((entry) => [...endsOf(entry).map(({ object }) => ({ kind: 'object' as const, id: object })), ...besideInQuestions(entry)]).map((key) => [nameOf(key), key]))
  const there = new Map((all ?? (await readEntries(tx, [...around.values()], open)).flatMap(({ removed, entry }) => (removed ? [] : [entry]))).map((entry) => [nameFor(entry), entry]))
  const isAgainst = (entry: Written): boolean => {
    const ends = endsOf(entry).flatMap(({ object }) => there.get(`object/${object}`) ?? [])
    return notJoined(entry, ends).length > 0 || keptFrom(entry, ends).length > 0 || besideInQuestions(entry).some((key) => sameId(entry, there.get(nameOf(key))).length > 0)
  }
  const against = new Set(asked.filter(isAgainst).map(nameFor))
  const terms = new Terms<Written>()
  for (const entry of named) if (!against.has(nameFor(entry))) for (const name of namesOf(entry)) terms.add(name, entry)
  for (const other of others) {
    if (!SHARES[other.kind]) continue
    for (const one of new Set(namesOf(other).flatMap((name) => terms.same(name)))) if (!against.has(nameFor(one)) && SHARES[one.kind]!.includes(other.kind) && twinsAmong(open, one, [other]).length > 0) against.add(nameFor(one))
  }
  return against
}
