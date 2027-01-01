/**
 * JSY-5: the history of many documents from one CSV file of the project's knowledge.
 *
 * | Column (any case; German and French names too) | What it is |
 * |---|---|
 * | `document` | The document's id, its file's path in an export (`refunds/requirements.md`, `product.md`), its spec's title and its kind (`Refunds / Requirements`), or the title of a project document |
 * | `date` | The day the version was made |
 * | `version`, `author`, `approved by`, `approved on`, `meaning`, `link` | As in an entry; `link` is an https address |
 *
 * A day is `2023-03-12`, `12.03.2023` or `2023/03/12`. `03/12/2023` is read as the column shows it: when one of its days
 * is past 12, the whole column has that order; when none is, the row says that its day cannot be read.
 *
 * The file is read twice: once to show what each row would do, and again when the person confirms, with the sum of the
 * file they saw. Rows with a problem, and rows the history has already, are left out; the others are taken over with the
 * file as their proof.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { PastDay, PAST_VERSION_LIMITS, type PastVersionFacts, type PastVersionRowProblem, type PastVersionTable, type PastVersionTableRow } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { csvRows } from '@nexgile/file-readers/csv'
import { TableFileFault } from '@nexgile/file-readers/table-file'
import { dayOrderOf, slashedDay, type DayOrder } from '@nexgile/spec-model/written-days'
import { awayRefusal, OriginalAway, readOriginal, type Originals } from '../../knowledge/originals.ts'
import { ANSWER_MS } from '../../knowledge/pictures/bytes.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import type { SpecsChangeActor } from '../store.ts'
import { readTableText } from '../table-text/thread.ts'
import { checkedFacts, dayOf, factsProblem, insertEntry, knownPastVersions, proofFile, recordTakenOver, refused, type KnownPastVersions, type PastDocument, type PastVersionsEnv } from './store.ts'

type Column = PastVersionTable['columns'][number]

const NAMES: Record<Column, readonly string[]> = {
  document: ['document', 'doc', 'file', 'path', 'title', 'dokument', 'datei', 'titel', 'fichier', 'titre'],
  date: ['date', 'version date', 'dated', 'datum', 'versionsdatum', 'date de version'],
  version: ['version', 'revision', 'rev', 'versionsnummer', 'révision'],
  author: ['author', 'written by', 'changed by', 'autor', 'verfasser', 'geändert von', 'auteur', 'rédigé par'],
  approved_by: ['approved by', 'approver', 'approvers', 'signed by', 'released by', 'freigegeben von', 'genehmigt von', 'unterschrieben von', 'approuvé par', 'signé par'],
  approved_on: ['approved on', 'approval date', 'signed on', 'released on', 'freigegeben am', 'freigabedatum', 'genehmigt am', "date d'approbation", 'approuvé le', 'signé le'],
  meaning: ['meaning', 'role', 'reason', 'bedeutung', 'rolle', 'funktion', 'signification', 'rôle', 'fonction'],
  link: ['link', 'url', 'address', 'proof', 'adresse', 'nachweis', 'lien', 'preuve'],
}
const COLUMN_OF = new Map(Object.entries(NAMES).flatMap(([column, names]) => names.map((name) => [name, column as Column] as const)))

const oneLine = (text: string) =>
  text
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
const heading = (text: string) => oneLine(text.replace(/^\ufeff/, '')).toLowerCase().replace(/[_-]/g, ' ').replace(/’/g, "'")
const cut = (text: string, max: number) => [...text].slice(0, max).join('')

/** The day a cell names as `YYYY-MM-DD`, with or without a time after it; null when it names none, or two. */
export function readDay(text: string, order: DayOrder): string | null {
  const iso = /^(\d{4})([-./])(\d{1,2})\2(\d{1,2})(?!\d)/.exec(text)
  const dotted = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})(?!\d)/.exec(text)
  let parts: [string, string, string] | null = null
  if (iso) parts = [iso[1]!, iso[3]!, iso[4]!]
  else if (dotted) parts = [dotted[3]!, dotted[2]!, dotted[1]!]
  else parts = slashedDay(text, order)?.parts ?? null
  if (!parts) return null
  const day = `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`
  return PastDay.safeParse(day).success ? day : null
}

/** A document a row can name. */
export interface TableDocument extends PastDocument {
  title: string
  /** What names it, as `documentKey` writes it. */
  keys: readonly string[]
}

const documentKey = (text: string) =>
  oneLine(text)
    .toLowerCase()
    .replaceAll('\\', '/')
    .replace(/\.md$/, '')
    .replace(/(?:(?<!\s)\s+)?\/\s*/g, '/')
    .replace(/^\.?\/+|\/+$/g, '')

function finderOf(documents: readonly TableDocument[]): (named: string) => TableDocument | 'document_unknown' | 'document_ambiguous' {
  const byKey = new Map<string, Set<TableDocument>>()
  for (const document of documents) {
    for (const key of new Set(document.keys.map(documentKey))) {
      if (key === '') continue
      const same = byKey.get(key) ?? new Set()
      byKey.set(key, same.add(document))
    }
  }
  return (named) => {
    const whole = documentKey(named)
    const parts = whole.split('/')
    // a path from an export or an address: its last two parts, then the last one
    for (const key of [whole, ...(parts.length > 2 ? [parts.slice(-2).join('/')] : []), ...(parts.length > 1 ? [parts.at(-1)!] : [])]) {
      const found = byKey.get(key)
      if (found) return found.size === 1 ? [...found][0]! : 'document_ambiguous'
    }
    return 'document_unknown'
  }
}

/** A row with what the answer does not show: its document and its link. */
export interface ReadRow {
  shown: PastVersionTableRow
  document: TableDocument | null
  url: string | null
}

export interface ReadTable {
  columns: Column[]
  ignored: string[]
  rows: ReadRow[]
}

const LONGEST = { version: PAST_VERSION_LIMITS.versionChars, author: PAST_VERSION_LIMITS.nameChars, approvedBy: PAST_VERSION_LIMITS.nameChars, meaning: PAST_VERSION_LIMITS.meaningChars } as const
const FACT_OF = { version: 'version', author: 'author', approved_by: 'approvedBy', meaning: 'meaning' } as const

function readLink(text: string): string | null {
  try {
    const url = new URL(text)
    return url.protocol === 'https:' && !url.username && !url.password && text.length <= PAST_VERSION_LIMITS.urlChars ? text : null
  } catch {
    return null
  }
}

/** The rows of a table and what each would do. `known` is added to, so a row the table has twice counts once. Pure. */
export function readPastVersionTable(text: string, documents: readonly TableDocument[], known: Map<string, KnownPastVersions>): ReadTable {
  const all = csvRows(text)
  const lines: Array<{ row: number; cells: string[] }> = []
  let row = 0
  for (const cells of all ?? []) {
    row++
    if (cells.some((cell) => oneLine(cell) !== '')) lines.push({ row, cells })
    if (lines.length > PAST_VERSION_LIMITS.tableRows + 1) {
      throw new ApiError('limit_reached', `A table has at most ${PAST_VERSION_LIMITS.tableRows} rows.`, { details: { limit: 'past_versions_table_rows', max: PAST_VERSION_LIMITS.tableRows } })
    }
  }
  const head = lines.shift()
  const places = new Map<Column, number>()
  const ignored: string[] = []
  head?.cells.forEach((cell, at) => {
    const column = COLUMN_OF.get(heading(cell))
    if (column && !places.has(column)) places.set(column, at)
    else if (oneLine(cell) !== '') ignored.push(cut(oneLine(cell), 100))
  })
  if (!places.has('document') || !(places.has('date') || places.has('approved_on'))) {
    throw refused('table_unreadable', 'The first row needs a column "document" and a column "date" or "approved on".')
  }
  const cellOf = (cells: readonly string[], column: Column) => (places.has(column) ? oneLine(cells[places.get(column)!] ?? '') : '')
  const orders = Object.fromEntries((['date', 'approved_on'] as const).map((c) => [c, dayOrderOf(lines.map((l) => cellOf(l.cells, c)))])) as Record<'date' | 'approved_on', DayOrder>
  const find = finderOf(documents)

  const rows = lines.map(({ row, cells }): ReadRow => {
    const facts: PastVersionFacts = { version: null, datedOn: null, author: null, approvedBy: null, approvedOn: null, meaning: null }
    let problem: PastVersionRowProblem | null = null
    let column: Column | null = null
    const found = (what: PastVersionRowProblem, where: Column | null) => {
      if (problem) return
      problem = what
      column = where
    }
    const named = cellOf(cells, 'document')
    const match = named === '' ? 'document_missing' : find(named)
    if (typeof match === 'string') found(match, 'document')
    const document = typeof match === 'string' ? null : match
    for (const from of ['version', 'author', 'approved_by', 'meaning'] as const) {
      const said = cellOf(cells, from)
      const key = FACT_OF[from]
      if ([...said].length > LONGEST[key]) found('too_long', from)
      facts[key] = said === '' ? null : cut(said, LONGEST[key])
    }
    for (const from of ['date', 'approved_on'] as const) {
      const said = cellOf(cells, from)
      const day = said === '' ? null : readDay(said, orders[from])
      if (said !== '' && day === null) found('day_unreadable', from)
      facts[from === 'date' ? 'datedOn' : 'approvedOn'] = day
    }
    const link = cellOf(cells, 'link')
    const url = link === '' ? null : readLink(link)
    if (link !== '' && url === null) found('link_invalid', 'link')
    if (document && !problem) {
      const wrong = factsProblem(facts, dayOf(document.madeAt))
      if (wrong) found(wrong, wrong === 'day_too_new' ? (facts.datedOn !== null && facts.datedOn > dayOf(document.madeAt) ? 'date' : 'approved_on') : null)
    }
    let state: PastVersionTableRow['state'] = 'problem'
    if (document && !problem) {
      const has = known.get(document.id) ?? known.set(document.id, knownPastVersions()).get(document.id)!
      if (has.has(facts)) state = 'already'
      else if (has.count >= PAST_VERSION_LIMITS.perDocument) found('too_many', null)
      else {
        state = 'new'
        has.add(facts)
      }
    }
    return {
      document,
      url,
      shown: { row, document: cut(named, 200), documentId: document?.id ?? null, documentTitle: document ? cut(document.title, 400) : null, state, problem, column: column === null ? null : cut(oneLine(head!.cells[places.get(column) ?? -1] ?? ''), 100) || null, ...facts },
    }
  })
  return { columns: [...places.keys()], ignored: ignored.slice(0, 50), rows }
}

/** The live documents of a project with what a table can call them. */
async function documentsOf(tx: OrgTx, projectId: string): Promise<TableDocument[]> {
  const rows = await tx.named('specs.past_versions.documents')<PastDocument & { kind: string; name: string | null; title: string; slug: string | null; specTitle: string | null }>`
    select d.id, d.project_id as "projectId", d.spec_id as "specId", d.created_at as "madeAt", d.kind, d.name, d.title, s.slug, s.title as "specTitle"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and d.kind <> 'knowledge' and s.deleted_at is null order by d.id`
  return rows.map(({ kind, name, title, slug, specTitle, ...document }) => ({
    ...document,
    title: specTitle === null ? title : `${specTitle} / ${title}`,
    // a spec named without its document is found in all of them, so the row says which one it needs
    keys: slug === null ? [document.id, title, ...(name ? [name, `${kind}/${name}`] : [])] : [document.id, `${slug}/${kind}`, `${specTitle}/${kind}`, `${specTitle}/${title}`, slug, specTitle!],
  }))
}

async function knownInProject(tx: OrgTx, projectId: string): Promise<Map<string, KnownPastVersions>> {
  const rows = await tx.named('specs.past_versions.known_in_project')<PastVersionFacts & { documentId: string; namesLeftOut: boolean }>`
    select document_id as "documentId", version_label as version, dated_on::text as "datedOn", author, approved_by as "approvedBy", approved_on::text as "approvedOn", meaning, names_left_out as "namesLeftOut"
    from spec_past_versions where org_id = ${tx.orgId} and project_id = ${projectId}`
  const known = new Map<string, KnownPastVersions>()
  for (const { documentId, namesLeftOut, ...facts } of rows) (known.get(documentId) ?? known.set(documentId, knownPastVersions()).get(documentId)!).add(facts, namesLeftOut)
  return known
}

export interface PastVersionTableEnv extends PastVersionsEnv {
  db: Db
  objects: Pick<ObjectsService, 'read'>
  /** SRC-11: reads a table that stays at its source. */
  originals: Pick<Originals, 'read'>
}

/** The markup of a workbook's sheet, unpacked: far more than the rows of a table need. */
const PART_BYTES = 16 * 1024 * 1024
/** How a workbook names the two columns without which it is no table: the sheet and the row that have them are the right ones. */
const NEEDED = NAMES.document.flatMap((document) => [...NAMES.date, ...NAMES.approved_on].map((day) => [document, day]))

/** A CSV file or an Excel workbook as text. One with a password, and one of an old Excel version, was no file of the knowledge before. */
async function textOf(bytes: Uint8Array): Promise<string> {
  try {
    return await readTableText(bytes, { columns: NEEDED, asShown: NAMES.version, rows: PAST_VERSION_LIMITS.tableRows, partBytes: PART_BYTES })
  } catch (err) {
    if (!(err instanceof TableFileFault)) throw err
    throw refused('table_unreadable', 'This file is no table: neither text (CSV) nor an Excel workbook.')
  }
}

/** Reads the table, and with `confirm` (the sum of the file the person saw) takes its new rows over. */
export async function pastVersionTable(env: PastVersionTableEnv, actor: SpecsChangeActor, at: { orgId: string; projectId: string; fileId: string; confirm?: string; withoutNames: boolean }): Promise<PastVersionTable> {
  const who = { userId: actor.userId, name: 'specs.past_versions.table' }
  const proof = (tx: OrgTx) => proofFile(tx, { userId: actor.userId, projectId: at.projectId }, at.fileId)
  const file = await env.db.withOrg(at.orgId, proof, who)
  if (at.confirm !== undefined && at.confirm !== file.sha256) throw refused('table_changed', 'The file was replaced since you looked at it.', { fileId: at.fileId })
  if (file.sizeBytes > PAST_VERSION_LIMITS.tableBytes) {
    throw new ApiError('limit_reached', 'A table is at most 1 MB.', { details: { limit: 'past_versions_table_bytes', max: PAST_VERSION_LIMITS.tableBytes } })
  }
  const maxBytes = PAST_VERSION_LIMITS.tableBytes
  const bytes = await readOriginal(env, env.db, { orgId: at.orgId, fileId: file.fileId, version: file.fileVersion, objectId: file.objectId }, { maxBytes, size: file.sizeBytes, timeoutMs: ANSWER_MS }).catch((err: unknown) => {
    throw err instanceof OriginalAway ? awayRefusal(err) : err
  })
  const text = await textOf(bytes)
  return env.db.withOrg(
    at.orgId,
    async (tx) => {
      const documents = await documentsOf(tx, at.projectId)
      const confirming = at.confirm !== undefined
      if (confirming) {
        // in the order of their ids, as nothing else locks more than one of them
        await tx.named('specs.past_versions.lock_documents')`
          select 1 from spec_documents where org_id = ${tx.orgId} and project_id = ${at.projectId} and deleted_at is null order by id for no key update`
        const again = await proof(tx)
        if (again.sha256 !== at.confirm) throw refused('table_changed', 'The file was replaced since you looked at it.', { fileId: at.fileId })
      }
      const table = readPastVersionTable(text, documents, await knownInProject(tx, at.projectId))
      const fresh = table.rows.filter((r) => r.shown.state === 'new')
      if (confirming) {
        const now = new Date(env.now())
        const perDocument = new Map<TableDocument, number>()
        for (const { shown, document, url } of fresh) {
          const facts = await checkedFacts(tx, { version: shown.version, datedOn: shown.datedOn, author: at.withoutNames ? null : shown.author, approvedBy: at.withoutNames ? null : shown.approvedBy, approvedOn: shown.approvedOn, meaning: shown.meaning })
          await insertEntry(tx, document!, { ...facts, state: 'taken_over', origin: 'table', proof: file, url, namesLeftOut: at.withoutNames }, { userId: actor.userId, now })
          perDocument.set(document!, (perDocument.get(document!) ?? 0) + 1)
        }
        for (const [document, entries] of perDocument) await recordTakenOver(tx, env, actor, document, { origin: 'table', entries, namesLeftOut: at.withoutNames })
      }
      const count = (state: PastVersionTableRow['state']) => table.rows.filter((r) => r.shown.state === state).length
      return {
        sha256: file.sha256,
        columns: table.columns,
        ignored: table.ignored,
        rows: table.rows.map((r) => r.shown),
        counts: { new: fresh.length, already: count('already'), problem: count('problem'), documents: new Set(fresh.map((r) => r.document!.id)).size },
        taken: confirming ? fresh.length : 0,
      }
    },
    who,
  )
}
