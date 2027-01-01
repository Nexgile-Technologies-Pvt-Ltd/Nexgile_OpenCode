/**
 * Lumina Lamps, the made-up company that somebody tries the company map with before anything is connected (PRV-5, docs/cloud/company-map-begin.md). Its map lies
 * in this tab: what somebody decides or writes there stays until they begin again, or close or reload the page, nobody else sees it, and no source and no model is asked.
 *
 * `lumina.json` is written by `example.ts` of the made-up company (docs/agents/made-up-company.md), out of the right map of the company and its known answers.
 */
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { fieldOf, referencesIn } from '@nexgile/agent-ontology/entry'
import { graphEntryOf, type GraphEntry } from '@nexgile/agent-ontology/graph'
import type { CompanyMapEntry, CompanyMapKind, CompanySource, CompanySourceTable } from '@nexgile/platform-client'
import type { GraphSource, MapView, Places } from '../graph/source'
import data from './lumina.json'
import { digestOf, MapInMemory, type Person, type Row } from './memory'

interface FileEntry {
  kind: CompanyMapKind; area: string; content: EntryContent; state?: 'draft' | 'outdated'; open?: CompanyMapEntry['open']; outdated?: string
  foundBy?: { method: string; share?: number }; found?: Record<string, unknown>
}
export interface ExampleQuestion {
  id: string; question: string; de?: string; unit: string; sources: readonly string[]
  /** What the answer rests on, the entry that says how it is counted first. */
  rests: readonly string[]
  rows?: readonly (readonly [name: string | null, value: number])[]
  none?: { ask: boolean; says: string }
}
interface File {
  name: string; today: string; questions: readonly ExampleQuestion[]; entries: readonly FileEntry[]
  sources: readonly { key: string; name: string; about: string; system: string; tables: readonly { schema: string; name: string; about: string | null; columns: readonly (readonly [string, string, string | null])[]; primaryKey: string[]; references: NonNullable<CompanySourceTable['references']> }[] }[]
}
const FILE = data as unknown as File
export const QUESTIONS = FILE.questions
/** When the made-up people of the company approved what is approved. */
const APPROVED_AT = '2026-12-31T09:00:00.000Z'

/** Why there is no number: nothing that an answer rests on may be a guess, and nobody can count anew what somebody counts in another way now. */
export type ExampleAnswer =
  | { is: 'answer'; rows: NonNullable<ExampleQuestion['rows']> }
  | { is: 'waiting' | 'outdated' | 'out' | 'changed'; entry: Row }
  | { is: 'none'; ask: boolean; says: string }

/** What an entry says for people only. Another text there counts nothing in another way. */
const WORDS = new Set(['title', 'description', 'also', 'avoid', 'owner', 'valid', 'language', 'source'])
const meaningOf = (content: EntryContent): string => JSON.stringify(Object.entries(content).filter(([field]) => !WORDS.has(field)).sort(([a], [b]) => (a < b ? -1 : 1)))

/** Every database that is asked for an entry: the ones that it names, and those of the objects that it speaks of. */
function databasesOf({ kind, content }: Pick<FileEntry, 'kind' | 'content'>, all: ReadonlyMap<string, FileEntry>, deep = 0): string[] {
  const own = [content.source ?? []].flat().flatMap((one) => ((one as { kind?: string }).kind === 'database' ? [String((one as { ref: unknown }).ref)] : []))
  const parts = kind === 'thing' ? Object.keys((content.in ?? {}) as object) : []
  const named = deep > 2 || kind === 'thing' ? [] : referencesIn(kind, content).flatMap(([field, to]) => { const other = all.get(`${to}/${String(fieldOf(content, field))}`); return other ? databasesOf(other, all, deep + 1) : [] })
  return [...new Set([...own, ...parts, ...named])]
}

const companySource = ({ tables, ...one }: File['sources'][number]): CompanySource => ({
  ...one, otherKeys: [], owner: null, state: 'ready', ways: [], readAt: APPROVED_AT, tables: tables.length, entries: null, audience: 'cowork', people: [], version: 1, createdAt: APPROVED_AT, updatedAt: APPROVED_AT, may: { manage: false },
})
const companyTable = ({ columns, ...one }: File['sources'][number]['tables'][number]): CompanySourceTable => ({ ...one, kind: 'table', rows: null, columns: columns.map(([name, type, about]) => ({ name, type, about, shown: 'all' })), state: 'seen' })

/** The made-up people who look after an area. They approved what is approved, and an entry can be given to them. */
const LEADS: Readonly<Record<string, Person>> = Object.fromEntries(['Sales', 'Finance', 'Support', 'Logistics'].map((area, at) => [area, { id: `00000000-0000-4000-9000-00000000000${at + 1}`, name: `Lead of ${area}`, write: true, approve: true }]))

const NO_PLACES = (): Record<MapView, Places> => ({ none: new Map(), source: new Map(), area: new Map(), owner: new Map() })

export class ExampleCompany {
  readonly memory: MapInMemory
  readonly client: ReturnType<MapInMemory['clientOf']>
  private places = NO_PLACES()
  private readonly files = new Map(FILE.entries.map((one) => [`${one.kind}/${one.content.id}`, one]))

  /** `run`: what somebody typed before they began again belongs to another map. */
  constructor(who: { id: string; name: string }, run = 0) {
    this.orgId = `00000000-0000-4000-8000-${String(run).padStart(12, '0')}`
    const me: Person = { ...who, write: true, approve: true }
    this.memory = new MapInMemory({
      people: [me, ...Object.values(LEADS)], isAlone: true, peopleForFinal: 1, now: () => new Date().toISOString(), sources: FILE.sources.map(companySource),
      tables: Object.fromEntries(FILE.sources.map(({ key, tables }) => [key, tables.map(companyTable)])),
    })
    for (const file of FILE.entries) {
      const { kind, area, state = 'approved', open = [], outdated = null, foundBy, found } = file
      const content = foundBy ? { ...file.content, source: [file.content.source ?? []].flat().map((one) => ({ ...(one as object), found_by: foundBy })) } : file.content
      const { source: _source, ...said } = content
      const row = this.memory.add(kind, content, {
        area, state, open, outdated, approved: state === 'draft' ? null : { by: LEADS[area]!.id, at: APPROVED_AT, content: said as EntryContent, note: null },
        ...(found && { proposals: [{ digest: digestOf({ ...said, ...found }), content: { ...said, ...found } as EntryContent }] }),
      })
      row.sources = [...new Set([...databasesOf(file, this.files).map((key) => `database ${key}`), ...row.sources])]
    }
    this.client = this.memory.clientOf(me)
  }
  readonly orgId: string

  /** What the graph draws: the same entries, with the names of their sources. */
  readonly graph: GraphSource = {
    read: () => Promise.resolve({ entries: this.graphEntries(), places: this.places, mayWrite: true }),
    keep: (view, places) => {
      this.places = { ...this.places, [view]: new Map([...this.places[view], ...places]) }
      return Promise.resolve()
    },
  }
  private graphEntries(): GraphEntry[] {
    return [...this.memory.rows.values()].flatMap(({ kind, content, state, area, sources, leaving, proposals }) => {
      const entry = state === 'removed' ? null : graphEntryOf({ kind, state, content })
      return entry ? [{ ...entry, ...(area !== null && { area }), ...(state === 'approved' && leaving !== undefined && { leaving: true as const }), ...(state === 'approved' && proposals.length > 0 && { proposed: true as const }), sources: sources.flatMap((one) => (one.startsWith('database ') ? [nameOfSource(one.slice(9))] : [])) }] : []
    })
  }

  /** The known answer, as long as everything that it rests on counts and is counted as it was. */
  answerTo({ rests, rows, none }: ExampleQuestion): ExampleAnswer {
    const entries = rests.map((key) => this.memory.rows.get(key)!)
    const gone = entries.find(({ state, approved }) => approved === null || state === 'outdated' || state === 'removed')
    if (gone) return { is: gone.state === 'removed' ? 'out' : gone.state === 'outdated' ? 'outdated' : 'waiting', entry: gone }
    const other = entries.find(({ kind, content: { id }, approved }) => meaningOf(approved!.content) !== meaningOf(this.files.get(`${kind}/${id}`)!.content))
    if (other) return { is: 'changed', entry: other }
    return none ? { is: 'none', ...none } : { is: 'answer', rows: rows! }
  }
}

/** What people call the source of the made-up company. */
export const nameOfSource = (key: string): string => FILE.sources.find((one) => one.key === key)?.name ?? key
