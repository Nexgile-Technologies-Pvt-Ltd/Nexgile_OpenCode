/**
 * What a program sees when it holds an entry of the company map against the others, and what nobody has done wrong in one entry alone (#2426). Two entries have one name and say nothing of each
 * other, so whoever asks for it has two meanings. Or a thing finds its rows by a field by which agents may not bring tables together, so each question across the sources is refused. It is said
 * where somebody writes and where somebody decides, and keeps nobody from approving: whether two texts mean the same, and whether a field may be used, only a person knows. But it is approved by
 * itself, and not among fifty others.
 */
import type { OrgTx } from '@nexgile/db'
import { isSameTerm, textOfEntry, wordsOfEntry } from '@nexgile/agent-ontology/sayings'
import type { OpenPoint } from '@nexgile/agent-ontology/entry'
import type { CompanyMapKind } from '@nexgile/platform-client'
import type { OpenSources } from './access.ts'
import { isGroup, nameOf, namesIn } from './needs.ts'
import { withoutPapers } from './papers/hide.ts'
import { entriesCalled, readNamed, titleOf, type CompanyEntry } from './store.ts'

type Written = Pick<CompanyEntry, 'kind' | 'content'>
const MOST_TEXT = 300
const MOST_TWINS = 3

/** With which other kinds an entry shares its names. A thing and the table in it may be called the same, and so may a thing and how many there are of it. */
const SHARES: Readonly<Partial<Record<CompanyMapKind, readonly CompanyMapKind[]>>> = { word: ['word', 'number', 'thing'], number: ['number', 'word'], thing: ['thing', 'word'] }

const clip = (text: string): string => { const line = text.replace(/\s+/gu, ' ').trim(); return line.length > MOST_TEXT ? `${line.slice(0, MOST_TEXT - 1).trimEnd()}…` : line }

/** The entries that go by one of its names and say nothing of it, as it says nothing of them. */
async function twinsOf(tx: OrgTx, open: OpenSources, { kind, content }: Written): Promise<OpenPoint[]> {
  const among = SHARES[kind]
  const own = wordsOfEntry(content).filter((word) => word.trim() !== '')
  if (!among || own.length === 0) return []
  const name = nameOf({ kind, id: content.id })
  const names = new Set(namesIn(kind, content).map(nameOf))
  const found: OpenPoint[] = []
  for (const { entry } of await entriesCalled(tx, own, among, open)) {
    const other = nameOf({ kind: entry.kind, id: entry.content.id })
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

/** What there is to say about this entry beside the others. `named`: the entries that it names, as this person may see them. */
export const warningsOf = async (tx: OrgTx, open: OpenSources, entry: Written, named: readonly Written[]): Promise<OpenPoint[]> => [...(await twinsOf(tx, open, entry)), ...notJoined(entry, named)]

/** The same for an entry of which nobody has read yet what it names. */
export async function warnedOf(tx: OrgTx, open: OpenSources, entry: Written): Promise<OpenPoint[]> {
  if (!SHARES[entry.kind] && entry.kind !== 'link') return []
  const { rows } = await readNamed(tx, entry.kind, entry.content, open)
  return warningsOf(tx, open, entry, rows.flatMap(({ removed, entry: other }) => (removed ? [] : [other])))
}
