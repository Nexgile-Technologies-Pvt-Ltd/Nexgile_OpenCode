/**
 * Notes about many agents out of a file (BLD-3, docs/agents/agents-list.md): first a look that says what the file would change and which rows are
 * wrong, and then the taking in, which leaves those rows out. An empty cell changes nothing, and neither does one that says what is noted already:
 * the list that somebody has saved (csv.ts) comes back with all of it, also with what they may not change and what would not fit any more.
 * Whatever a person may not change over the page, a file of theirs does not change either: both go through `write` in values.ts.
 */
import { secretsInWords } from '@nexgile/agent-spec/secrets'
import type { OrgTx } from '@nexgile/db'
import {
  noBidiControls, registryKeyOf, STUDIO_FILE_COLUMNS, STUDIO_VALUES_LIMITS as V, StudioNoteName, type StudioAgentRef, type StudioRegistryConflict, type StudioRowProblem, type StudioValuesFileLook,
  type StudioValuesFileLooked, type StudioValuesFileTake, type StudioValuesFileTaken,
} from '@nexgile/platform-client'
import { csvText } from '@nexgile/shared/audit/csv'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { englishWords } from '../../specs/work-items/export-csv.ts'
import { findAgents } from '../agents/service.ts'
import { packageReading } from '../reading/index.ts'
import { rightsInProjects } from '../rights.ts'
import { CSV_COLUMNS } from './csv.ts'
import { EMPTY, fit, FREE, isEmpty, isSameValue, type Kept } from './note-kinds.ts'
import type { RegistryEnv, Writer } from './notes.ts'
import { listNotes, listOutside, lockRegistry } from './store.ts'
import type { ReadValuesTable } from './values-table.ts'
import { isLonger, mayChangeField, mayEdit, runsRegistry, write, type Reader, type Wanted } from './values.ts'
import * as db from './values-store.ts'

type Column = StudioValuesFileLooked['columns'][number]
type Wrong = StudioValuesFileLooked['wrongRows'][number]

const heading = (column: (typeof CSV_COLUMNS)[number]): string => registryKeyOf(englishWords(`studio.registry.csv.${column}`))
/** The columns that say which agent a row is about: its file name, which is its id, or its name as people read it. */
const IDS = new Set([heading('id'), 'id', 'agent id'])
const NAMES = new Set([heading('name'), 'name', 'title'])
const PROJECTS = new Set([heading('project'), 'project', 'project id', 'platform'])
/** What the list writes itself when somebody saves it as a file. */
const KNOWN = new Set(CSV_COLUMNS.map(heading))

const WHY: Record<Extract<ReadValuesTable, { ok: false }>['why'], string> = {
  unreadable: 'Nobody can read this file. Save it as an Excel workbook (.xlsx) or as CSV.',
  empty: 'There is nothing in this file.',
  one_column: 'This file has only one column. It needs one for the agent and one for each note.',
  old_excel: 'This is an old Excel file (.xls). Save it as .xlsx, or as CSV.',
  locked: 'This file has a password. Save it without one.',
  too_large: 'This file is too large.',
  no_rows: 'There are no rows under the names of the columns.',
  too_many_rows: `A file can have at most ${V.fileRows.toLocaleString('en')} rows. Make two of it.`,
  too_many_columns: `A file can have at most ${V.fileColumns} columns.`,
}
const refuse = (reason: string, message: string) => new ApiError('validation_failed', message, { details: { field: 'content', reason } })

const HIDDEN = /[^\P{Cc}\t\n\r]|\p{Cs}/u
const SHOWN = 100
const short = (text: string): string => (text.length > SHOWN ? `${text.slice(0, SHOWN).replace(/[\uD800-\uDBFF]$/, '')}…` : text)

interface One {
  of: StudioAgentRef
  name: string
  /** What a cell can call it, and its project. */
  ids: ReadonlySet<string>
  places: ReadonlySet<string>
  ownerId: string | null
}

interface Read {
  looked: Omit<StudioValuesFileLooked, 'seen'>
  wanted: Wanted[]
  seen: string | null
}

async function agentsOf(tx: OrgTx): Promise<One[]> {
  const { agents } = await findAgents(tx)
  const owners = new Map((await listNotes(tx)).map(({ projectId, agent, ownerId }) => [`${projectId} ${agent}`, ownerId]))
  return [
    ...agents.map(({ item: { project, id, title } }): One => ({
      of: { projectId: project.id, agent: id }, name: title ?? id, ids: new Set([id, title ?? id].map(registryKeyOf)), places: new Set([project.id, project.title].map(registryKeyOf)), ownerId: owners.get(`${project.id} ${id}`) ?? null,
    })),
    ...(await listOutside(tx)).map(({ id, name, platform, ownerId }): One => ({ of: { outsideId: id }, name, ids: new Set([id, name].map(registryKeyOf)), places: new Set([registryKeyOf(platform)]), ownerId })),
  ]
}

/** What the saved list says of a note, a member by the name that was noted with them. */
const nowIn = ({ vals, personId, personName }: Kept & { personName?: string | null }): string | null => (personId !== null ? (personName ?? null) : vals.join(', '))

const wordsOf = ({ vals, personId }: Kept, names: ReadonlyMap<string, string>): string | null => (personId ? (names.get(personId) ?? null) : vals.length > 0 ? vals.join(', ') : null)

async function read(tx: OrgTx, by: Reader, { content, columns: chosen }: { content: string; columns?: string[] | undefined }): Promise<Read> {
  const bytes = new Uint8Array(Buffer.from(content, 'base64'))
  if (bytes.length > V.fileBytes) throw new ApiError('payload_too_large', `A file can have at most ${V.fileBytes / 1024 / 1024} MB.`)
  const table = await packageReading().valuesTable(bytes)
  if (!table) throw refuse('too_long', 'Reading this file takes too much time or memory. Make two of it.')
  if (!table.ok) throw refuse(table.why, WHY[table.why])

  const fields = await db.listFields(tx)
  const rowsNow = await db.listValues(tx)
  const spelled = new Map(rowsNow.filter((row) => !isEmpty(row)).map(({ nameKey, name }) => [nameKey, name]))
  const taken = chosen && new Set(chosen.map(registryKeyOf))
  const isNoted = (key: string): boolean => spelled.has(key) || fields.some(({ nameKey }) => nameKey === key)
  // two columns with one name come as "Model" and "Model (2)"
  const heads = table.columns.map(csvText).map((name, at, all) => {
    const first = name.replace(/ \(2\)$/, '')
    return first !== name && !isNoted(registryKeyOf(name)) && all.slice(0, at).some((one) => registryKeyOf(one) === registryKeyOf(first)) ? first : name
  })
  const keys = heads.map(registryKeyOf)
  const columns = heads.map((name, at): Column & { field: db.FieldRow | null; key: string } => {
    const key = keys[at]!
    const field = fields.find(({ nameKey }) => nameKey === key) ?? null
    const isNote = isNoted(key)
    // a note can have the name of a column that the list writes itself. In a saved list it stands behind that one
    const isBehind = isNote && [IDS, NAMES, PROJECTS].some((of) => of.has(key) && keys.findIndex((one) => of.has(one)) < at)
    const isOwn = KNOWN.has(key) && keys.indexOf(key) === at && keys.lastIndexOf(key) !== at
    const is: (typeof STUDIO_FILE_COLUMNS)[number] = !isBehind && (IDS.has(key) || NAMES.has(key)) ? 'agent' : !isBehind && PROJECTS.has(key) ? 'project' : isOwn ? 'known'
      : field ? (field.changedBy === 'manages' && !runsRegistry(by) ? 'not_yours' : 'note')
      : isNote ? 'note' : KNOWN.has(key) ? 'known' : StudioNoteName.safeParse(name).success && secretsInWords(name).length === 0 ? 'new' : 'no_name'
    return { name, is, isTaken: (is === 'note' || is === 'new') && (taken ? taken.has(key) : is === 'note'), field, key }
  })
  if (!columns.some(({ is }) => is === 'agent')) throw refuse('no_agent_column', 'The file needs a column with the name "Agent" or "File name", which says which agent each row is about.')
  const [idAt, nameAt, placeAt] = [columns.findIndex(({ key }) => IDS.has(key)), columns.findIndex(({ key }) => NAMES.has(key)), columns.findIndex(({ is }) => is === 'project')]
  const notes = columns.flatMap((column, at) => (column.isTaken ? [{ ...column, at }] : []))

  const agents = await agentsOf(tx)
  const named = new Map<string, One[]>()
  for (const one of agents) for (const id of one.ids) named.set(id, [...(named.get(id) ?? []), one])
  const mayIn = await rightsInProjects(tx, 'studio.package.edit', agents.flatMap(({ of }) => ('projectId' in of ? [of.projectId] : [])), { ...by.standing, userId: by.userId })
  const members = await db.listMembers(tx)
  const nameOfMember = new Map(members.map(({ id, name }) => [id, name]))
  const memberBy = new Map<string, Set<string>>()
  for (const { id, name, email } of members) for (const key of [id, name, email].map(registryKeyOf)) memberBy.set(key, (memberBy.get(key) ?? new Set<string>()).add(id))
  const now = new Map(rowsNow.map((row) => [`${db.refOfRow(row)} ${row.nameKey}`, row]))
  const fixed = new Set(fields.map(({ nameKey }) => nameKey))
  const ownNotes = new Map<string, Set<string>>()
  for (const row of rowsNow) if (!isEmpty(row) && !fixed.has(row.nameKey)) ownNotes.set(db.refOfRow(row), (ownNotes.get(db.refOfRow(row)) ?? new Set<string>()).add(row.nameKey))

  const wrongRows: Wrong[] = []
  const seenAgents = new Set<string>()
  const wanted: Wanted[] = []
  const first: StudioValuesFileLooked['first'] = []
  let [rows, wrong, writesOver] = [0, 0, 0]
  const cellOf = (cells: readonly string[], at: number): string => (at < 0 ? '' : (cells[at] ?? '').trim().replaceAll('\r\n', '\n'))

  for (const { number, cells } of table.rows) {
    if (cells.every((cell) => cell.trim() === '')) continue
    rows += 1
    const [id, title, place] = [idAt, nameAt, placeAt].map((at) => csvText(cellOf(cells, at))) as [string, string, string]
    const problems: Wrong[] = []
    const say = (problem: StudioRowProblem, column: string | null = null, value: string | null = null): void => void problems.push({ row: number, agent: short(title || id), column, value: value === null ? null : short(value), problem })

    const same = (id && named.get(registryKeyOf(id))) || (title && named.get(registryKeyOf(title))) || []
    // the id says which one it is when several have one title
    const those = place === '' ? same : same.filter(({ places }) => places.has(registryKeyOf(place)))
    const one = those.length === 1 ? those[0]! : null
    const ref = one && db.refKey(one.of)
    if (id === '' && title === '') say('no_name')
    else if (!one) say(those.length > 1 ? 'several_agents' : 'no_agent')
    else if (seenAgents.has(ref!)) say('twice')
    else if ('projectId' in one.of ? !mayIn.get(one.of.projectId) : !mayEdit(by)) say('only_look')
    if (ref) seenAgents.add(ref)

    const changes: Array<{ want: Wanted; before: Kept }> = []
    if (one && problems.length === 0) {
      for (const { name, key, field, at } of notes) {
        const cell = cellOf(cells, at)
        const text = csvText(cell).trim()
        const before = now.get(`${ref} ${key}`) ?? EMPTY
        if (text === '' || [cell, text].includes(nowIn(before) ?? '')) continue
        if (field && !mayChangeField(field.changedBy, one.ownerId, by)) {
          say('not_yours', name)
          continue
        }
        if (isLonger(text, V.text)) { say('too_long', name, text); continue }
        if (HIDDEN.test(text) || !noBidiControls(text)) { say('hidden_signs', name); continue }
        // never shown again: it is a key
        if (secretsInWords(text).length > 0) { say('secret', name); continue }
        const people = field?.kind === 'person' ? [...(memberBy.get(registryKeyOf(text)) ?? [])] : null
        if (people && people.length > 1) { say('several_members', name, text); continue }
        const fitted = fit(field ?? FREE, people ? [people[0] ?? text] : [text], (member) => nameOfMember.has(member))
        if (!fitted.ok) { say(fitted.problem, name, text); continue }
        if (!isSameValue(before, fitted.kept)) changes.push({ want: { of: one.of, field, name: field?.name ?? spelled.get(key) ?? name, kept: fitted.kept, revision: null }, before })
      }
      const own = new Set([...(ownNotes.get(ref!) ?? []), ...changes.flatMap(({ want }) => (want.field ? [] : [registryKeyOf(want.name)]))])
      if (own.size > V.own && changes.some(({ want, before }) => !want.field && isEmpty(before))) say('too_many')
    }
    if (problems.length > 0) {
      wrong += 1
      wrongRows.push(...problems.slice(0, V.fileWrong - wrongRows.length))
      continue
    }
    for (const { want, before } of changes) {
      wanted.push(want)
      if (!isEmpty(before)) writesOver += 1
      if (first.length < 20) first.push({ agent: short(one!.name), note: want.name, before: (wordsOf(before, nameOfMember) ?? '') === '' ? null : short(wordsOf(before, nameOfMember)!), after: short(wordsOf(want.kept, nameOfMember) ?? '') })
    }
  }
  const said = wanted.map(({ of, name, kept }) => [db.refKey(of), registryKeyOf(name), kept.vals, kept.personId, now.get(`${db.refKey(of)} ${registryKeyOf(name)}`)?.revision ?? 0])
  const seen = said.length === 0 ? null : Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(said)))).toString('base64url')
  return {
    looked: {
      columns: columns.map(({ name, is, isTaken }) => ({ name, is, isTaken })), rows, right: rows - wrong, wrong, wrongRows, changes: wanted.length, writesOver, agents: new Set(wanted.map(({ of }) => db.refKey(of))).size, first,
    },
    wanted, seen,
  }
}

/** Reads a file and stores nothing of it. */
export async function lookValuesFile(tx: OrgTx, by: Reader, body: z.output<typeof StudioValuesFileLook>): Promise<StudioValuesFileLooked> {
  const { looked, seen } = await read(tx, by, body)
  return { ...looked, seen }
}

export async function takeValuesFile(env: RegistryEnv, tx: OrgTx, writer: Writer, by: Reader, body: z.output<typeof StudioValuesFileTake>): Promise<StudioValuesFileTaken> {
  await lockRegistry(tx)
  const { looked, wanted, seen } = await read(tx, by, body)
  // a file that changes nothing here has no `seen`: whoever sends one has seen something else
  if (seen !== body.seen) {
    const details: StudioRegistryConflict = { reason: 'other_values' }
    throw new ApiError('conflict', 'The file changes other notes now than those that you saw, because somebody changed a note or a field meanwhile. Look at it again.', { details })
  }
  const { changed, agents } = await write(env, tx, writer, by, wanted, true)
  return { changed, agents, wrong: looked.wrong }
}
