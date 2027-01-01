/**
 * What an agent hears about the words and the tables of a database (CMP-6, docs/cloud/company-map-notes.md): first what counts in the company map, then the notes that did not go into it.
 *
 * For one word an agent gets one text. Where a note says something else than the map, it gets the text that counts and hears in the same breath what the note says and that nobody has decided;
 * it never gets two meanings side by side without a word about it. A note whose text stands in the map is not given beside its entry.
 *
 * Everything goes by the rights of the person for whom it is asked: an entry that they may not see is not there, and then a note is given as it was before there was a map. Without the map
 * (`cloud.company_map` off, or nobody of the organisation) `meaningsOn` is `keptNotes`, and asks the database nothing more.
 */
import { createHash } from 'node:crypto'
import { compareTexts, isSameTerm, tableOfRule, textOfEntry, wordsOf, wordsOfEntry } from '@nexgile/agent-ontology/sayings'
import type { OrgTx } from '@nexgile/db'
import { DATA_NOTE_LIMITS } from '@nexgile/platform-client'
import { memberNow } from '../../authz/own-roles.ts'
import { type KeptNote, keptNotes } from '../../data-connections/notes.ts'
import { openSources, type OpenSources, type Viewer } from '../access.ts'
import { type CountingEntry, countingEntries, stoppedEntries, type StoppedEntry } from '../counting.ts'
import { keyOfName, nameOf } from '../needs.ts'
import { namesOfPeople, personIdIn } from '../people.ts'
import type { MapAt } from '../tried.ts'
import { reportUse } from '../versions/uses.ts'
import { oneLine, workedOut } from './saying.ts'
import { type Belongs, sourceKeyOf, standingOfNotes, tablesSeen } from './store.ts'

/** What counts for one person today, read once for all databases of a question. */
export interface MapForNotes {
  viewer: Viewer
  open: OpenSources
  entries: CountingEntry[]
  /** Words, numbers and rules that were approved and give no answer now. */
  stopped: StoppedEntry[]
  /** Who is responsible for an entry, by their name. */
  ownerOf: (entry: CountingEntry) => string | null
}

/** Null: there is no map for them, and every note is given as it always was. `readers`: only what each of them may see. `at`: the map of this moment, for a measurement of a version that does not count yet (PRV-2). */
export async function mapFor(tx: OrgTx, isOn: boolean, userId: string, now: number | Date, readers?: readonly string[], at?: MapAt): Promise<MapForNotes | null> {
  const standing = isOn ? await memberNow(tx, userId) : null
  if (!standing) return null
  const viewer: Viewer = { userId, standing, isPerson: false, readers }
  const { entries } = await countingEntries(tx, viewer, { now, kinds: ['word', 'number', 'thing', 'rule'], ...(at !== undefined && { at }) })
  // what a version said then is not held against the sources of today
  const stopped = at === undefined ? await stoppedEntries(tx, viewer, entries, ['word', 'number', 'rule']) : []
  if (entries.length + stopped.length === 0) return { viewer, open: await openSources(tx, viewer), entries, stopped, ownerOf: () => null }
  const nameOfPerson = await namesOfPeople(tx, [...entries, ...stopped].map(({ content }) => personIdIn(content.owner)))
  return { viewer, open: await openSources(tx, viewer), entries, stopped, ownerOf: ({ content }) => nameOfPerson(personIdIn(content.owner))?.name || null }
}

const MOST = DATA_NOTE_LIMITS.noteChars
const clip = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, Math.max(0, most - 1)).trimEnd()}…`)
/** One text with another one inside of its frame, both as whole as there is room: the second one gives way first, and keeps two fifths. */
function both(first: string, second: string, frame: (first: string, second: string) => string): string {
  const room = MOST - frame('', '').length
  const ofSecond = Math.min(second.length, Math.max(Math.floor(room * 0.4), room - first.length))
  return frame(clip(first, room - ofSecond), clip(second, ofSecond))
}

/** An id of an entry among the ids of notes, the same one each time: an answer and a page that is kept name what they went by with it. */
export function idOfMeaning(orgId: string, name: string): string {
  const hex = createHash('sha256').update(`${orgId}\n${name}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${'89ab'[Number.parseInt(hex[16]!, 16) % 4]}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

const sentence = (text: string): string => (/[.!?…]$/u.test(text) ? text : `${text}.`)

/** One word of the map: its text and that of a number with the same name are one. */
/** `{ thing: customer }` as one word, so that two of them can be held against each other. */
function standsFor({ content: { stands_for: what } }: Pick<CountingEntry, 'content'>): Pick<KeptNote, 'stands'> {
  return typeof what === 'object' && what !== null && !Array.isArray(what) ? { stands: Object.entries(what).map(([kind, id]) => `${kind} ${String(id)}`).sort().join(', ') } : {}
}
interface Meaning {
  entry: CountingEntry
  words: string[]
  text: string
  scope: KeptNote['scope']
  /** What people wrote about it that says something else, and nobody has decided. */
  differs: Array<{ note: KeptNote; isCompared: boolean; isRight: boolean }>
  of: string[]
  /** Here it means something of its own, which somebody decided. */
  isOwn: boolean
  /** It gives no answer now. This is why, and `text` says it. */
  stopped?: string
}

/** An index of words, so that a note is not compared with every word of a large map. */
class Words {
  private readonly byStart = new Map<string, Meaning[]>()
  private static startOf(term: string): string { const words = wordsOf(term); return `${words.length} ${(words[0] ?? '').slice(0, 2)}` }
  add(meaning: Meaning): void { for (const start of new Set(meaning.words.map(Words.startOf))) this.byStart.set(start, [...(this.byStart.get(start) ?? []), meaning]) }
  find(term: string): Meaning | undefined { return this.byStart.get(Words.startOf(term))?.find(({ words }) => words.some((word) => isSameTerm(word, term))) }
}

const scopeIn = ({ sources }: Pick<CountingEntry, 'sources'>, sourceKey: string | null): KeptNote['scope'] => (sourceKey !== null && sources.includes(sourceKey) ? undefined : sources.length > 0 ? 'elsewhere' : 'company')
const because = ({ why }: StoppedEntry): string => sentence(oneLine(why) || 'Something that it needs has changed or was stopped')
const noAnswer = (entry: StoppedEntry): string => `There is no answer for this now, and no number: ${because(entry)} Say this, and do not work it out in another way.`
/** `named`: the entries to which a note belongs. What a thing is stands in the map of the question; here it is said only where somebody wrote about it. */
function wordsHere(orgId: string, { entries, stopped }: MapForNotes, sourceKey: string | null, named: ReadonlySet<string>): { meanings: Meaning[]; index: Words; byName: Map<string, Meaning> } {
  const [meanings, index, byName]: [Meaning[], Words, Map<string, Meaning>] = [[], new Words(), new Map()]
  // words first: what a number says is added to the word of the same name
  const ofKind = (wanted: CountingEntry['kind']): CountingEntry[] => entries.filter((entry) => entry.kind === wanted)
  for (const entry of [...ofKind('word'), ...ofKind('number'), ...ofKind('thing').filter((one) => named.has(nameOf(one)))]) {
    const scope = scopeIn(entry, sourceKey)
    // nothing is answered out of an entry that names what does not count, and a number of another source is none here
    if (entry.missing.length > 0 || (entry.kind === 'number' && scope !== undefined)) continue
    const said = [textOfEntry(entry.content), workedOut(entry)].filter((text) => text !== null).map(oneLine)
    if (said.length === 0) continue
    const words = wordsOfEntry(entry.content)
    const same = entry.kind === 'number' ? index.find(entry.title) : undefined
    if (same?.entry.kind === 'word') {
      same.text = [sentence(same.text), ...said].join(' ')
      same.scope = undefined
      byName.set(nameOf(entry), same)
      continue
    }
    const meaning: Meaning = { entry, words, text: said.map((text, at) => (at < said.length - 1 ? sentence(text) : text)).join(' '), scope, differs: [], of: [], isOwn: false }
    meanings.push(meaning)
    index.add(meaning)
    byName.set(nameOf(entry), meaning)
  }
  // what was approved and is stopped: whoever asks for it hears that there is no answer now, and why. What counts under the same name was said before it
  for (const entry of stopped.filter(({ kind }) => kind === 'number').concat(stopped.filter(({ kind }) => kind === 'word'))) {
    const scope = scopeIn(entry, sourceKey)
    if (entry.kind === 'number' && scope !== undefined) continue
    const same = index.find(entry.title)
    if (same?.stopped !== undefined || same?.entry.kind === 'word') {
      // the word still means the same, and its number is the one that is stopped
      if (same.stopped === undefined) Object.assign(same, { text: both(sentence(same.text), noAnswer(entry), (one, other) => `${one} ${other}`), scope: undefined, stopped: because(entry) })
      same.of.push(idOfMeaning(orgId, nameOf(entry)))
      byName.set(nameOf(entry), same)
      continue
    }
    const meaning: Meaning = { entry, words: wordsOfEntry(entry.content), text: noAnswer(entry), scope, differs: [], of: [], isOwn: false, stopped: because(entry) }
    // a number that counts says enough about the word of its name
    byName.set(nameOf(entry), same && entry.kind === 'word' ? same : meaning)
    if (same && entry.kind === 'word') continue
    if (!same) index.add(meaning)
    meanings.push(meaning)
  }
  return { meanings, index, byName }
}

const writerOf = ({ person }: KeptNote): string => (person === null ? 'somebody who is gone' : clip(oneLine(person), 60))
function textOfMeaning({ entry, words, text, scope, differs, stopped }: Meaning): string {
  if (stopped !== undefined) return clip(text, MOST)
  const also = words.slice(1, 4).map((word) => `“${clip(oneLine(word), 60)}”`)
  const from = scope === 'elsewhere' ? `About another source (${entry.sources.join(', ')}): ` : ''
  const whole = `${clip(from, 120)}${text}${also.length > 0 ? ` Also called ${also.join(', ')}.` : ''}`
  const [first] = differs
  if (first) {
    const more = differs.length > 1 ? ` ${differs.length - 1} more ${differs.length === 2 ? 'note says' : 'notes say'} something else too.` : ''
    const end = first.isRight ? 'It was decided that the note is right, and the map is being changed. Say so beside the number.' : `${first.isCompared ? 'Nobody has decided which of the two is right' : 'Nobody has compared the two yet'}: ask the person, or say so beside the number.`
    return both(whole, oneLine(first.note.note), (one, other) => `${one} BUT a note on this database by ${writerOf(first.note)} says something else: “${other}”${more} ${end}`)
  }
  return whole.length <= MOST ? whole : both(whole, '', (one) => `${one} (The whole text stands in the company map.)`)
}

/** What people kept about the tables and the words of a database, and what the map says about them for this person. What counts in the map comes first. */
export async function meaningsOn(tx: OrgTx, map: MapForNotes | null, connectionId: string): Promise<KeptNote[]> {
  const notes = await keptNotes(tx, connectionId)
  if (map === null || (map.entries.length + map.stopped.length === 0 && notes.length === 0)) return notes
  const sourceKey = await sourceKeyOf(tx, connectionId)
  const standing = await standingOfNotes(tx, map.open, connectionId)
  const { meanings, index, byName } = wordsHere(tx.orgId, map, sourceKey, new Set([...standing.values()].map(({ kind, entryId }) => nameOf({ kind, id: entryId }))))
  const rules = await rulesHere(tx, map, connectionId, sourceKey)

  const left: KeptNote[] = []
  /** Of entries that do not count yet: who else wrote something else about the same. */
  const unsettled = new Map<string, Array<{ note: KeptNote; became: Belongs['became'] }>>()
  for (const note of notes) {
    const belongs = standing.get(note.id)
    const name = belongs && nameOf({ kind: belongs.kind, id: belongs.entryId })
    const [meaning, rule] = name === undefined ? [] : [byName.get(name), rules.get(name)]
    if (belongs?.became === 'entry') {
      // its text is the one of the entry: with that one it counts, and with that one it stops to
      const has = meaning ?? rule
      if (has) has.of.push(note.id)
      else if (!belongs.isOutdated) { left.push(note); waits(name!, note, 'entry') }
      continue
    }
    if (belongs?.became === 'own' && note.term !== null) {
      if (meaning) Object.assign(meaning, { isOwn: true })
      left.push(meaning && meaning.stopped === undefined ? { ...note, note: both(oneLine(note.note), meaning.text, (own, other) => `In this database: ${own} Everywhere else, as the company map says: ${other}`) } : note)
      continue
    }
    const against = belongs ? meaning : note.term === null ? undefined : index.find(note.term)
    if (against && !against.isOwn) {
      // nobody has read it yet, or it became no entry: the same words are the same meaning
      if (belongs || compareTexts(textOfEntry(against.entry.content) ?? against.text, note.note)?.is !== 'same') against.differs.push({ note, isCompared: belongs?.isCompared ?? false, isRight: belongs?.became === 'chosen' })
      against.of.push(note.id)
      continue
    }
    if (rule && belongs) { rule.differs.push({ note, isCompared: belongs.isCompared, isRight: belongs.became === 'chosen' }); rule.of.push(note.id); continue }
    left.push(note)
    if (name !== undefined) waits(name, note, belongs!.became)
  }
  function waits(name: string, note: KeptNote, became: Belongs['became']): void { unsettled.set(name, [...(unsettled.get(name) ?? []), { note, became }]) }
  for (const group of unsettled.values()) {
    if (group.length < 2 || group.every(({ became }) => became === 'entry')) continue
    for (const { note } of group) {
      const other = group.find((one) => one.note !== note && (one.became !== 'entry') !== (group.find((own) => own.note === note)!.became !== 'entry')) ?? group.find((one) => one.note !== note)!
      left[left.indexOf(note)] = { ...note, note: both(oneLine(note.note), oneLine(other.note.note), (own, others) => `${own} BUT a note by ${writerOf(other.note)} about the same says something else: “${others}” Nobody has decided which one counts: ask the person.`) }
    }
  }
  const itemOf = (meaning: Meaning, about: Pick<KeptNote, 'schema' | 'table' | 'term'>): KeptNote => ({
    ...about, id: idOfMeaning(tx.orgId, nameOf(meaning.entry)), note: textOfMeaning(meaning), person: map.ownerOf(meaning.entry), at: new Date(meaning.entry.approvedAt), entry: nameOf(meaning.entry), ...standsFor(meaning.entry),
    ...(meaning.words.length > 1 && { also: meaning.words.slice(1) }), ...(meaning.of.length > 0 && { of: meaning.of }), ...(meaning.scope && { scope: meaning.scope }), ...(meaning.entry.needs && { needs: meaning.entry.needs }), ...(meaning.stopped !== undefined ? { stopped: meaning.stopped } : meaning.differs.length > 0 && { isDisputed: true as const }),
  })
  return [
    ...meanings.filter(({ isOwn }) => !isOwn).sort((one, other) => Number(other.stopped !== undefined) - Number(one.stopped !== undefined)).map((meaning) => itemOf(meaning, { schema: null, table: null, term: clip(oneLine(meaning.entry.title), 200) })),
    ...[...rules.values()].map(({ place, ...meaning }) => itemOf(meaning, { ...place, term: null })),
    ...left,
  ]
}

/**
 * An answer that somebody keeps went by these entries of the map: its page is in the list "Who uses it" from now on, and its keeper hears when one of them changes (CMP-7). In the transaction
 * that makes the page.
 */
export async function keptWith(tx: OrgTx, viewer: Viewer, pageId: string, notes: ReadonlyArray<{ entry?: string | undefined }>, now: number | Date): Promise<void> {
  const keys = [...new Set(notes.flatMap(({ entry }) => entry ?? []))].map(keyOfName)
  if (keys.length === 0) return
  const { version, entries } = await countingEntries(tx, viewer, { now, keys })
  if (entries.length > 0) await reportUse(tx, { part: 'answer', id: pageId, entries: entries.map(({ kind, id }) => ({ kind, id })), version, at: now })
}

/** What the map says about a table of this database that may be asked. */
async function rulesHere(tx: OrgTx, { entries, stopped }: MapForNotes, connectionId: string, sourceKey: string | null): Promise<Map<string, Meaning & { place: { schema: string; table: string } }>> {
  const isHere = ({ kind, missing, sources }: CountingEntry): boolean => kind === 'rule' && missing.length === 0 && sourceKey !== null && sources.includes(sourceKey)
  const here = [
    ...entries.filter(isHere).flatMap((entry) => { const text = textOfEntry(entry.content); return text === null ? [] : [{ entry, text: oneLine(text), why: undefined }] }),
    ...stopped.filter(isHere).map((entry) => ({ entry, text: `A rule of this table does not hold now: ${because(entry)} A number that needs it is none: say this, and do not leave the rule out.`, why: because(entry) })),
  ].flatMap((one) => { const table = tableOfRule(one.entry.content); return table === null ? [] : [{ ...one, table }] })
  const seen = await tablesSeen(tx, connectionId, [...new Set(here.map(({ table }) => table))])
  return new Map(here.flatMap(({ entry, table, text, why }) => { const place = seen.get(table); return place ? [[nameOf(entry), { entry, place, words: [], text, scope: undefined, differs: [], of: [], isOwn: false, ...(why !== undefined && { stopped: why }) }] as const] : [] }))
}
