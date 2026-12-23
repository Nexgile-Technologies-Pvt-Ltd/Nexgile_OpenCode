/**
 * DBR-7: test cases from a file of another tool (docs/specs/tests.md, "Cases from another tool"). `readImport` reads the file, before a
 * transaction is open; `importCases` compares it with the project and, unless it is asked only to look, writes.
 *
 * - A case is known by the tool and its key there. A new one is a Draft: nobody here has read it yet.
 * - A known one is updated part by part, by digests of what the last import wrote: a part changed only in the file is taken, a part
 *   changed only here stays, a part changed in both stays and is named, unless the person takes the file's. What a file does not
 *   have a column for is left alone, and so are the status, the assignee, the labels and the links.
 * - A case that was deleted here stays deleted, unless the person asks for it again; then it is a new case.
 * - Text is stored as comments are (DSI-6): what the organisation always hides is hidden, what it refuses leaves the case out, and
 *   secrets that the finder knows are hidden.
 * - The import is one entry of the project's activity and audit log, with counts only. No automation starts for it.
 */
import type { OrgTx } from '@nexgile/db'
import {
  TEST_IMPORT_COLUMNS,
  TEST_IMPORT_LIMITS,
  TEST_IMPORT_TOOLS,
  TEST_LIMITS,
  testCaseKey,
  type ImportTestCasesQuery,
  type PersonalDataPolicy,
  type TestCaseImport,
  type TestImportCounts,
  type TestImportField,
  type TestImportMapping,
  type TestStepView,
} from '@nexgile/platform-client'
import { findPersonalData, maskPersonalData } from '@nexgile/shared/personal-data'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../../specs/activity.ts'
import { clientRefOf, type TestsActor, type TestsEnv } from '../service.ts'
import { liveCaseCount } from '../store.ts'
import { casesOf, type CleanText, type ImportedCase, type ImportedCases } from './cases.ts'
import { fitMapping, guessTool, proposeMapping, toolKey, toolName } from './columns.ts'
import { insertCases, insertEvents, keepTool, knownCases, takeNumbers, updateCases, writeOrigins, type CaseEvent, type ChangedCase, type Digests, type ImportRun, type KnownCase, type NewCase, type OriginRow } from './store.ts'
import { readImportFile, TestImportRefused, type ImportTable } from './table.ts'

/** The kill switch: no file is read; cases that were imported stay and show where they came from. */
export const TEST_CASE_IMPORT_FLAG = 'specs.test_case_import'

const L = TEST_IMPORT_LIMITS
const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')

export interface ReadImport {
  tool: string
  mapping: TestImportMapping
  missing: TestCaseImport['missing']
  isKnown: boolean
  table: ImportTable
  /** None while a column is missing. */
  cases: ImportedCases
}

/** Hides what may not be stored; null for a text with a kind of personal data that the organisation refuses. */
export function cleanerOf(policy: PersonalDataPolicy | null): CleanText {
  return (text) => {
    const shown = redactSecretsInText(text)
    const found = policy ? findPersonalData(shown).map((f) => f.kind) : []
    if (found.some((kind) => policy![kind] === 'refuse')) return null
    const mask = found.filter((kind) => policy![kind] === 'mask')
    return { text: mask.length === 0 ? shown : maskPersonalData(shown, { kinds: mask }).text, personal: found.some((kind) => policy![kind] === 'ask') }
  }
}

/** The mapping that the query gives, or null when it names no column. */
function givenMapping(query: ImportTestCasesQuery): TestImportMapping | null {
  const columns = Object.fromEntries(TEST_IMPORT_COLUMNS.flatMap((column) => (query[column] === undefined ? [] : [[column, query[column]]]))) as TestImportMapping['columns']
  if (Object.keys(columns).length === 0) return null
  return { columns, steps: query.steps ?? 'row', keys: query.keys ?? 'file', linkPattern: query.linkPattern ?? null }
}

/**
 * Reads the file with the columns that the query names, or else those of the tool's last import (`lastMapping`) when the file has
 * them all, or else the usual ones. Throws `TestImportRefused`.
 */
export async function readImport(bytes: Uint8Array, query: ImportTestCasesQuery, lastMapping: (tool: string) => Promise<TestImportMapping | null>, clean: CleanText): Promise<ReadImport> {
  const isCheck = query.check === 'true'
  if (query.tool === undefined && !isCheck) throw new TestImportRefused('tool_missing')
  const fits = (columns: readonly string[]) => {
    const { columns: found } = proposeMapping(columns, query.tool ?? guessTool(columns))
    return found.key !== undefined && found.title !== undefined
  }
  const table = readImportFile(bytes, { sheet: query.sheet, all: query.allSheets === 'true', fits })
  const given = givenMapping(query)
  // a person who says what the columns are, and not whose, is asked for the name: nothing is guessed then
  const tool = toolName(query.tool ?? (given ? null : guessTool(table.columns)) ?? '')
  const last = tool === '' ? null : await lastMapping(toolKey(tool))
  let mapping: TestImportMapping
  if (given) {
    const fitted = fitMapping(given, table.columns)
    if (fitted.unknown !== null) throw new TestImportRefused('column_unknown', { column: fitted.unknown })
    mapping = fitted.mapping
  } else {
    const fitted = last && fitMapping(last, table.columns)
    mapping = fitted && fitted.unknown === null ? fitted.mapping : proposeMapping(table.columns, tool === '' ? null : tool)
  }
  const missing = (['key', 'title'] as const).filter((column) => mapping.columns[column] === undefined)
  if (missing.length > 0 && !isCheck) throw new TestImportRefused('column_missing', { columns: missing })
  return { tool, mapping, missing, isKnown: last !== null, table, cases: missing.length > 0 ? { found: 0, cases: [], problems: [] } : await casesOf(table, mapping, clean) }
}

// ---- what becomes of each case ----

const digest = (value: string): string => new Bun.CryptoHasher('sha256').update(value).digest('base64url').slice(0, 22)
const stepsText = (steps: readonly TestStepView[]) => JSON.stringify(steps.map((s) => [s.action, s.expected]))
const partsOf = (c: Pick<ImportedCase, 'title' | 'description' | 'preconditions' | 'steps'>): Record<TestImportField, string> => ({ title: c.title, description: c.description, preconditions: c.preconditions, steps: stepsText(c.steps) })

/** The parts that the file has a column for. */
function fieldsOf({ columns }: TestImportMapping): TestImportField[] {
  return ['title', ...(columns.description ? (['description'] as const) : []), ...(columns.preconditions ? (['preconditions'] as const) : []), ...(columns.action || columns.data || columns.expected ? (['steps'] as const) : [])]
}

export interface Update {
  known: KnownCase
  from: ImportedCase
  take: TestImportField[]
  kept: TestImportField[]
  /** As the next import compares: a part that stays keeps what was imported before. */
  imported: Digests
}

/** A part that nobody wrote yet. */
const EMPTY = new Set(['', stepsText([{ action: '', expected: '' }])])

/** Compares a case of the file with the one it became: with what the last import wrote, each part has at most two changes. */
export function updateOf(known: KnownCase, from: ImportedCase, fields: readonly TestImportField[], overwrite: boolean): Update {
  const [here, there] = [partsOf(known), partsOf(from)]
  const out: Update = { known, from, take: [], kept: [], imported: { ...known.imported } }
  for (const field of fields) {
    const [now, theirs] = [digest(here[field]), digest(there[field])]
    // the last file had no column for it
    const then = known.imported[field] ?? (EMPTY.has(here[field]) ? now : undefined)
    if (now === theirs || now === then || (overwrite && theirs !== then)) {
      if (now !== theirs) out.take.push(field)
      out.imported[field] = theirs
    } else if (theirs !== then) out.kept.push(field)
  }
  return out
}

/** Whether what is known of the case's place in the tool changed. */
const isMoved = ({ known, from }: Update, name: string) => known.folder !== from.folder || known.url !== from.link || known.refs !== from.refs || known.toolName !== name

/** The history says that a text changed, not what it said (`historyValue` in ../service.ts). */
const historyValue = (field: TestImportField, value: string | TestStepView[]): unknown => (field === 'title' ? value : field === 'steps' ? { count: value.length } : { chars: Array.from(value as string).length })

export interface ImportOptions {
  isCheck: boolean
  overwrite: boolean
  again: boolean
}

export async function importCases(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, read: ReadImport, { isCheck, overwrite, again }: ImportOptions): Promise<TestCaseImport> {
  const { tool, mapping, table } = read
  const { cases, problems, found } = read.cases
  const max = env.limits?.casesPerProject ?? TEST_LIMITS.casesPerProject
  // the lock of a create: the count of cases stays right, and a file that is sent twice at once is imported once
  if (!isCheck) await tx.named('tests.import_lock')`select pg_advisory_xact_lock(hashtextextended(${`test_cases:${projectId}`}, 0))`
  const known = await knownCases(tx, projectId, toolKey(tool), cases.map((c) => c.key))
  const created = cases.filter((c) => !known.has(c.key) || (again && known.get(c.key)!.deleted))
  const updates = cases.flatMap((from): Update[] => {
    const before = known.get(from.key)
    return before && !before.deleted ? [updateOf(before, from, fieldsOf(mapping), overwrite)] : []
  })
  const changed = updates.filter((u) => u.take.length > 0 || isMoved(u, tool))
  const kept = updates.filter((u) => u.kept.length > 0)
  const counts: TestImportCounts = {
    cases: found,
    created: created.length,
    updated: changed.length,
    unchanged: updates.length - changed.length,
    keptHere: kept.length,
    deletedHere: cases.length - created.length - updates.length,
    leftOut: problems.length,
    hidden: cases.filter((c) => c.hidden).length,
    personal: cases.filter((c) => c.personal).length,
  }
  const room = Math.max(0, max - (await liveCaseCount(tx, projectId)))
  if (!isCheck) {
    if (created.length > room) {
      env.logger?.info('Test case limit reached', { event: 'specs.limit_reached', limit: 'cases_per_project' })
      throw new ApiError('limit_reached', `A project holds at most ${max} test cases.`, { details: { limit: 'cases_per_project', max, room, created: created.length } })
    }
    await write(tx, env, actor, projectId, read, { created, updates, changed }, counts)
  }
  return {
    isStored: !isCheck,
    tool,
    isKnown: read.isKnown,
    mapping,
    missing: read.missing,
    file: {
      sheets: table.sheets.map((s) => ({ ...s, name: cut(s.name, 100) })),
      rows: table.rows.length,
      columns: table.columns.map((name, at) => {
        const samples = new Set<string>()
        let filled = 0
        for (const row of table.rows) {
          const cell = row.cells[at]!.trim()
          if (cell === '') continue
          filled++
          if (samples.size < L.sampleCells) samples.add(cut(cell.replace(/\s+/g, ' '), L.sampleChars))
        }
        return { name, filled, samples: [...samples] }
      }),
    },
    counts,
    room,
    problems: problems.slice(0, L.problemsListed),
    problemCount: problems.length,
    kept: kept.slice(0, L.keptListed).map((u) => ({ caseId: u.known.caseId, key: testCaseKey(u.known.number), toolKey: u.known.externalKey, fields: u.kept })),
    first: cases.slice(0, L.shownCases).map((c) => ({ key: c.key, title: c.title, folder: c.folder, link: c.link, refs: c.refs, steps: c.steps.length, action: cut(c.steps[0]!.action, 200), expected: cut(c.steps[0]!.expected, 200) })),
  }
}

async function write(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, read: ReadImport, { created, updates, changed }: { created: ImportedCase[]; updates: Update[]; changed: Update[] }, counts: TestImportCounts): Promise<void> {
  const run: ImportRun = { id: Bun.randomUUIDv7(), projectId, tool: toolKey(read.tool), toolName: read.tool, userId: actor.userId, source: actor.source, sourceRef: clientRefOf(actor), at: new Date(env.now()) }
  const fields = fieldsOf(read.mapping)
  const digestsOf = (c: ImportedCase): Digests => Object.fromEntries(fields.map((field) => [field, digest(partsOf(c)[field])]))
  const events: CaseEvent[] = []
  const event = (caseId: string, field: string, old: unknown, value: unknown) => events.push({ id: Bun.randomUUIDv7(), caseId, field, old, new: value })

  const first = created.length > 0 ? await takeNumbers(tx, projectId, created.length) : 0
  const origins: OriginRow[] = []
  const fresh = created.map((from, i): NewCase => {
    const id = Bun.randomUUIDv7()
    const { title, description, preconditions, steps } = from
    event(id, 'created', null, { status: 'draft', fields: ['title', 'steps', 'status', ...(description ? ['description'] : []), ...(preconditions ? ['preconditions'] : [])], importedFrom: read.tool })
    origins.push({ caseId: id, key: from.key, folder: from.folder, url: from.link, refs: from.refs, imported: digestsOf(from), wrote: true })
    return { id, number: first + i, title, description, preconditions, steps }
  })
  await insertCases(tx, run, fresh)

  await updateCases(
    tx,
    run,
    changed.flatMap(({ known, from, take }): ChangedCase[] => {
      if (take.length === 0) return []
      const now: ChangedCase = { id: known.caseId, title: known.title, description: known.description, preconditions: known.preconditions, steps: known.steps }
      for (const field of take) {
        event(known.caseId, field, historyValue(field, known[field]), historyValue(field, from[field]))
        Object.assign(now, { [field]: from[field] })
      }
      return [now]
    }),
  )
  for (const { known, from, take, imported } of updates) origins.push({ caseId: known.caseId, key: known.externalKey, folder: from.folder, url: from.link, refs: from.refs, imported, wrote: take.length > 0 })
  await writeOrigins(tx, run, origins)
  await insertEvents(tx, run, events)
  await keepTool(tx, run, read.mapping)
  // the same file again changes nothing, so there is nothing to tell
  if (counts.created + counts.updated === 0) return
  await recordSpecsEvent(tx, env, {
    projectId,
    verb: 'specs.test_cases.imported',
    objectType: 'spec_project',
    objectId: projectId,
    ...eventActor(actor),
    // the name of another tool is somebody's own words
    data: { projectId, importId: run.id, tool: TEST_IMPORT_TOOLS.find((tool) => tool === read.tool) ?? 'other', created: counts.created, updated: counts.updated, leftOut: counts.leftOut },
    meta: actor.meta,
  })
}
