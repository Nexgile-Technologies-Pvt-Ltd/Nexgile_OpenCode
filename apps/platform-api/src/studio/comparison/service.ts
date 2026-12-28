/** What is different between two versions of a project (STU-7, docs/agents/projects.md): reads them, and lets a thread compare them. */
import type { OrgTx } from '@nexgile/db'
import type { StudioComparison, StudioQuote } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { contentsBetween, filesOf, findVersions, readContents, readFiles, versionJson, type FileRow } from '../projects/store.ts'
import { knownVersion } from '../projects/service.ts'
import { packageReading } from '../reading/index.ts'
import type { Texts } from './compare.ts'
import { closedSources } from './sources.ts'
import type { FileHistory } from './who.ts'

/** Bytes of older contents that are read to find out which version changed a value. A file beyond it only names its versions. */
const HISTORY_BYTES = 2 * 1024 * 1024

export async function compareProject(tx: OrgTx, userId: string | null, projectId: string, { from, to }: { from?: number | undefined; to: number }): Promise<StudioComparison> {
  await knownVersion(tx, projectId, to)
  if (from !== undefined) await knownVersion(tx, projectId, from)

  const [was, is] = [from === undefined ? [] : await filesOf(tx, projectId, from, { notes: true }), await filesOf(tx, projectId, to, { notes: true })]
  const [old, now] = [new Map(was.map((file) => [file.path, file.sha256])), new Map(is.map((file) => [file.path, file.sha256]))]
  const different = [...new Set([...old.keys(), ...now.keys()])].filter((path) => old.get(path) !== now.get(path))
  const after: Texts = (await readFiles(tx, projectId, to, null, { notes: true })).map((file) => [file.path, file.content])
  // What is the same on both sides is read from the database once
  const changed = new Set(different)
  const before: Texts | null = from === undefined ? null : [...after.filter(([path]) => !changed.has(path)), ...(await readFiles(tx, projectId, from, different.filter((path) => old.has(path)), { notes: true })).map((file): Texts[number] => [file.path, file.content])]

  const backwards = from !== undefined && from > to
  const [older, newer] = backwards ? [after, before!] : [before, after]
  const histories = await historiesOf(tx, projectId, { version: Math.min(from ?? 0, to), texts: older && new Map(older) }, { version: Math.max(from ?? 0, to), texts: new Map(newer) }, different)
  const compared = await packageReading().compare({ before, after, histories, backwards })
  if (!compared) throw new ApiError('limit_reached', 'These versions are too large to compare in words. Look at their files.', { details: { limit: 'comparison', reason: 'too_large' } })

  const versions = new Set([to, ...(from === undefined ? [] : [from]), ...compared.changes.flatMap(({ by }) => by)])
  return {
    from: from ?? null,
    to,
    versions: (await findVersions(tx, projectId, [...versions])).map(versionJson),
    ...compared,
    changes: await withoutClosedQuotes(tx, userId, compared.changes),
  }
}

interface End {
  version: number
  texts: ReadonlyMap<string, string> | null
}

/** What each version after `first`, up to `last`, did with these files. The files with the shortest past are read first. */
async function historiesOf(tx: OrgTx, projectId: string, first: End, last: End, paths: readonly string[]): Promise<FileHistory[]> {
  const byPath = Map.groupBy(await contentsBetween(tx, projectId, first.version, last.version, paths), ({ path }) => path)
  const files = [...byPath].map(([path, rows]) => ({ path, rows, versions: versionsOf(rows, first.version, last.version), sizeBytes: rows.reduce((sum, row) => sum + row.sizeBytes, 0) }))
  const read = new Set<string>()
  let left = HISTORY_BYTES
  for (const { path, versions, sizeBytes } of [...files].sort((a, b) => a.sizeBytes - b.sizeBytes)) {
    if (versions.length < 2) continue
    if (sizeBytes > left) break
    left -= sizeBytes
    read.add(path)
  }
  const texts = await readContents(tx, projectId, files.flatMap(({ path, rows }) => (read.has(path) ? rows : [])))
  return files.map(({ path, rows, versions }) => {
    // changed once: both texts are here. Before the first version there is nothing that could have had another name
    if (versions.length < 2) return { path, known: first.texts !== null, start: first.texts?.get(path) ?? null, steps: versions.map((version) => ({ version, content: (first.texts && last.texts!.get(path)) ?? null })) }
    if (!read.has(path)) return { path, known: false, start: null, steps: versions.map((version) => ({ version, content: null })) }
    const at = (version: number): string | null => {
      const row = rows.find(({ fromVersion, toVersion }) => fromVersion <= version && (toVersion === null || toVersion > version))
      return row ? texts.get(`${row.fromVersion} ${path}`)! : null
    }
    return { path, known: true, start: at(first.version), steps: versions.map((version) => ({ version, content: at(version) })) }
  })
}

/** The versions in which a file got another content, or ended. */
const versionsOf = (rows: readonly FileRow[], first: number, last: number): number[] =>
  [...new Set(rows.flatMap(({ fromVersion, toVersion }) => [fromVersion, toVersion ?? 0]))].filter((version) => version > first && version <= last).sort((a, b) => a - b)

/** The changes without the words of a document that this person may not open. */
export async function withoutClosedQuotes(tx: OrgTx, userId: string | null, changes: StudioComparison['changes']): Promise<StudioComparison['changes']> {
  const documents = changes.flatMap(({ quotes }) => (quotes ? [...quotes.before, ...quotes.after] : [])).filter(({ kind }) => kind === 'document')
  const closed = await closedSources(tx, userId, documents.map(({ ref }) => ref))
  if (closed.size === 0) return changes
  const shown = (quote: StudioQuote): StudioQuote => (quote.kind === 'document' && closed.has(quote.ref) ? { ...quote, text: null } : quote)
  return changes.map((change) => (change.quotes ? { ...change, quotes: { before: change.quotes.before.map(shown), after: change.quotes.after.map(shown) } } : change))
}
