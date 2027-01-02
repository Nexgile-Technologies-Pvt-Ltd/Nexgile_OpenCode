/** CMP-6 (#2438): a note or a term with what became of it, as a page gets it. */
import { isSameTerm, textOfEntry, wordsOfEntry } from '@nexgile/agent-ontology/sayings'
import type { OrgTx } from '@nexgile/db'
import { COMPANY_NOTE_LIMITS as L, COMPANY_NOTE_STATES, type CompanyMapKey, type CompanyNote, type CompanyNoteEntry, type CompanyNotes, type CompanyNoteState, type StudioPerson } from '@nexgile/platform-client'
import { mayApprove, mayWrite, openSources, seesDrafts, type Viewer } from '../access.ts'
import { type SeenEntry, seenEntries } from '../counting.ts'
import { nameOf } from '../needs.ts'
import { namesOfPeople } from '../people.ts'
import { readTexts, titleOf } from '../store.ts'
import { countSaid, pageOfSaid, type SaidFilter, type SaidPlace, type SeenRow, wordsOfMap } from './store.ts'

const clip = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 1).trimEnd()}…`)
/** What an entry says in one text: its sentence, or how it is worked out. */
export const textFor = ({ content }: Pick<SeenEntry, 'content'>): string | null => { const text = textOfEntry(content); return text === null ? null : clip(text, L.textChars) }
export const entryView = (entry: SeenEntry): CompanyNoteEntry => ({ kind: entry.kind, id: entry.id, title: clip(entry.title, 400), text: textFor(entry), state: entry.state, counts: entry.counts })

/**
 * These entries as somebody sees them beside a note: with the text that counts, also while a change waits beside it. That is what the note was compared with, and what holds until somebody approves
 * the change.
 */
export async function entriesBeside(tx: OrgTx, viewer: Viewer, keys: readonly CompanyMapKey[]): Promise<SeenEntry[]> {
  const entries = keys.length === 0 ? [] : await seenEntries(tx, viewer, keys)
  const changing = entries.filter(({ counts, state }) => counts && state !== 'approved')
  if (changing.length === 0) return entries
  const counting = new Map((await readTexts(tx, await openSources(tx, viewer), { keys: changing, state: 'approved' })).map(({ kind, content }) => [nameOf({ kind, id: content.id }), content]))
  return entries.map((entry) => { const content = counting.get(nameOf(entry)); return content ? { ...entry, content, title: titleOf(content) } : entry })
}
export const entryBeside = async (tx: OrgTx, viewer: Viewer, key: CompanyMapKey): Promise<SeenEntry | null> => (await entriesBeside(tx, viewer, [key]))[0] ?? null

export function noteView(row: SeenRow, viewer: Viewer, entry: SeenEntry | null, person: (id: string | null) => StudioPerson | null): CompanyNote {
  const belongs = row.state !== 'none' && row.state !== 'unread'
  const asks = belongs && entry !== null && row.writerId !== null && row.writerId !== viewer.userId && (mayApprove(viewer) || mayWrite(viewer))
  return {
    id: belongs ? row.rowId : null, of: row.id, from: row.from, about: row.word !== null ? { word: row.word } : { table: `${row.schema}.${row.table}` }, text: row.text,
    place: row.placeId === null ? null : { id: row.placeId, name: row.placeName ?? '', key: row.placeKey }, writer: row.writer && { id: row.writer.id, name: row.writer.name ?? '' } as StudioPerson, writtenAt: row.saidAt.toISOString(),
    state: row.state, why: row.why, entry: belongs && entry ? entryView(entry) : null, differsBy: row.state === 'differs' ? row.by : null, isCompared: belongs && (row.by !== null || row.byModel !== null),
    decided: belongs && row.decidedAt ? { by: person(row.decidedBy), at: row.decidedAt.toISOString() } : null, asked: belongs && row.askedAt ? { by: person(row.askedBy), at: row.askedAt.toISOString() } : null,
    version: belongs ? row.version : null, may: { decide: belongs && entry !== null && mayApprove(viewer), ask: asks },
  }
}

const isPlace = (value: unknown): value is [number, string, string] => Array.isArray(value) && value.length === 3 && Number.isInteger(value[0]) && Math.abs(value[0]) < 100 && typeof value[1] === 'string' && !value[1].includes('\0') && typeof value[2] === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value[2])
export const cursorOf = ({ rank, subject, id }: SaidPlace): string => Buffer.from(JSON.stringify([rank, subject, id])).toString('base64url')
/** Null for none, and `undefined` for one that is not ours. */
export function placeIn(cursor: string | undefined): SaidPlace | null | undefined {
  if (cursor === undefined) return null
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    return isPlace(value) ? { rank: value[0], subject: value[1], id: value[2] } : undefined
  } catch {
    return undefined
  }
}

export async function notesPage(tx: OrgTx, viewer: Viewer, filter: SaidFilter & { state?: CompanyNoteState }, { after, limit }: { after: SaidPlace | null; limit: number }): Promise<CompanyNotes> {
  const seer = { viewer, open: await openSources(tx, viewer) }
  const found = await pageOfSaid(tx, seer, filter, { after, limit: limit + 1 })
  const rows = found.slice(0, limit)
  const keys = [...new Map(rows.flatMap(({ state, kind, entryId }) => (state === 'none' || state === 'unread' ? [] : [{ kind: kind!, id: entryId! }])).map((key) => [nameOf(key), key])).values()]
  const entries = new Map((await entriesBeside(tx, viewer, keys)).map((entry) => [nameOf(entry), entry]))
  const person = await namesOfPeople(tx, rows.flatMap(({ decidedBy, askedBy }) => [decidedBy, askedBy]))
  const last = rows.at(-1)
  const counts = await countSaid(tx, seer, { ...(filter.entry && { entry: filter.entry }), ...(filter.query !== undefined && { query: filter.query }) })
  return {
    items: rows.map((row) => noteView(row, viewer, row.entryId === null ? null : (entries.get(nameOf({ kind: row.kind!, id: row.entryId })) ?? null), person)),
    nextCursor: found.length > limit && last ? cursorOf(last) : null, counts: Object.fromEntries(COMPANY_NOTE_STATES.map((state) => [state, counts[state]])) as CompanyNotes['counts'],
  }
}

/** The entry that says what a word means, for somebody who writes about it. A word comes before a number of the same name. Null: there is none, or it is not for them, which is the same for them. */
export async function knownWord(tx: OrgTx, viewer: Viewer, word: string): Promise<CompanyNoteEntry | null> {
  const open = await openSources(tx, viewer)
  const same = (row: { title: string; also: unknown }): boolean => wordsOfEntry({ title: row.title, also: row.also } as Parameters<typeof wordsOfEntry>[0]).some((one) => isSameTerm(one, word))
  const key: CompanyMapKey | undefined = (await wordsOfMap(tx, open, false)).find(same) ?? (seesDrafts(viewer) ? (await wordsOfMap(tx, open, true)).find(same) : undefined)
  const entry = key && (await entryBeside(tx, viewer, { kind: key.kind, id: key.id }))
  return entry ? entryView(entry) : null
}
