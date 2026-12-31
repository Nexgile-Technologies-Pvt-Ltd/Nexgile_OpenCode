/**
 * What a person does to a page of a repository's wiki (docs/cloud/repository-wiki.md): changes its text, or answers for a part that
 * they or somebody else wrote and whose code is another one now. Lines that they name are looked at in the repository, at the
 * commit of the page, so that a page never names lines that are not there.
 */
import type { OrgTx } from '@nexgile/db'
import { WIKI_LIMITS } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { READ_LIMITS } from './choose.ts'
import type { WikiEnv } from './env.ts'
import { isIn, isSameRange, linesOf, LINES_RE, nameOfRange, printOf, rangesIn, type KeptLines, type LineRange } from './lines.ts'
import { changedByPerson, isSamePage, rangeAfter, settled, type MergeSection } from './merge.ts'
import { saysSecret } from './reading.ts'
import { toMerge, toPut } from './run.ts'
import { connected, SourceError, textAt, type Connected } from './source.ts'
import * as store from './store.ts'
import { sectionsIn, TEXT_LIMITS } from './text.ts'

/** Lines that one change may name anew: each file is read at the Git host. */
const NEW_FILES = 60

export const notThere = () => new ApiError('not_found', 'There is no such repository or page, or you may not open it.')
const changedMeanwhile = (currentVersion: number) => new ApiError('conflict', 'Somebody changed the page in the meantime.', { details: { reason: 'version_conflict', currentVersion } })
/** `reason` and its numbers are for a page, which says it in the language of its reader. */
const wrongText = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('validation_failed', undefined, { details: { errors: [{ path: 'body.text', message }], reason, ...more } })
const MISSING_SAID = 5

/** Why the Git host gave no file, as a route says it. */
export function refusalOf(err: unknown): unknown {
  if (!(err instanceof SourceError)) return err
  if (err.problem === 'host') return new ApiError('unavailable', 'The Git host does not answer. Try again in a moment.', { headers: { 'Retry-After': '30' }, details: { reason: 'host_unavailable', retryAfterSeconds: 30 } })
  return new ApiError('conflict', SENTENCES[err.problem] ?? 'The repository cannot be read.', { details: { reason: err.problem } })
}
const SENTENCES: Partial<Record<SourceError['problem'], string>> = {
  host_access: 'The connection to the Git host may not read this repository.',
  plain_server: 'This Git server gives no single files, so there is no wiki for it.',
  no_branch: 'The repository has no default branch.',
}

interface Loaded {
  /** Asked only when a file is needed: words can be changed while the host is away. */
  at: () => Connected
  page: store.PageRow
  sections: MergeSection[]
}

async function load(env: WikiEnv, orgId: string, repositoryId: string, slug: string, version: number): Promise<Loaded> {
  const found = await env.db.withOrg(orgId, async (tx) => {
    const repository = await store.repositoryById(tx, repositoryId)
    const page = repository && (await store.pageBySlug(tx, repositoryId, slug))
    return page && { repository, page, sections: await store.sectionsOf(tx, [page.id]) }
  }, { name: 'wiki.page.edit' })
  if (!found) throw notThere()
  if (found.page.version !== version) throw changedMeanwhile(found.page.version)
  return { at: () => connected(env, orgId, found.repository), page: found.page, sections: found.sections.map(toMerge) }
}

/** The parts that `change` makes, saved when the page is still the one that was read. */
async function save(env: WikiEnv, orgId: string, repositoryId: string, page: store.PageRow, sections: readonly MergeSection[], done: (tx: OrgTx) => Promise<void>): Promise<void> {
  await env.db.withOrg(orgId, async (tx) => {
    const now = await store.pageBySlug(tx, repositoryId, page.slug, true)
    if (!now) throw notThere()
    if (now.version !== page.version) throw changedMeanwhile(now.version)
    await store.putSections(tx, page.id, toPut(sections))
    await store.pageEdited(tx, page.id, new Date(env.now()))
    await done(tx)
  }, { name: 'wiki.page.save' })
}

/** Files of the repository, each read once. */
function reader(at: Loaded['at']): (commit: string, path: string) => Promise<{ lines: string[]; blob: string } | null> {
  const read = new Map<string, Promise<{ lines: string[]; blob: string } | null>>()
  return (commit, path) => {
    const key = `${commit}:${path}`
    const known = read.get(key)
    if (known) return known
    const file = textAt(at(), commit, path, READ_LIMITS.fileBytes).then((one) => one && { lines: linesOf(one.text), blob: one.sha })
    read.set(key, file)
    return file
  }
}

type Read = ReturnType<typeof reader>

const keptAt = async (read: Read, commit: string, range: LineRange): Promise<KeptLines | null> => {
  const file = await read(commit, range.path)
  return file && isIn(file.lines, range) ? { path: range.path, from: range.from, to: range.to, blob: file.blob, print: printOf(file.lines, range) } : null
}

/** Where the old lines of a part are at the commit of the page. */
async function placesNow(read: Read, section: MergeSection, commit: string): Promise<Map<string, KeptLines | null>> {
  const places = new Map<string, KeptLines | null>()
  for (const kept of section.lines) {
    if (kept.at === undefined) continue
    const [before, now] = [await read(kept.at, kept.path), await read(commit, kept.path)]
    const range = before && now ? rangeAfter(kept, before.lines, now.lines) : null
    places.set(nameOfRange(kept), range && (await keptAt(read, commit, { path: kept.path, ...range })))
  }
  return places
}

const rangesOf = (body: string): LineRange[] => {
  const ranges = [...body.matchAll(LINES_RE)].flatMap(([, inner]) => rangesIn(inner!))
  return ranges.filter((range, i) => ranges.findIndex((one) => isSameRange(one, range)) === i)
}

export interface PageEdit {
  /** Parts with other words, and parts that the person took away. */
  changed: number
}

export async function changePage(env: WikiEnv, orgId: string, repositoryId: string, slug: string, input: { expectedVersion: number; text: string }, userId: string, done: (tx: OrgTx, edit: PageEdit) => Promise<void>): Promise<void> {
  const { title, sections: read } = sectionsIn(input.text)
  // a title of their own is a heading: the page keeps its name
  const text = title === null ? read : read[0]?.heading === '' ? [{ heading: title, text: read[0].text }, ...read.slice(1)] : [{ heading: title, text: '' }, ...read]
  if (text.length === 0) throw wrongText('no_text', 'must not be empty')
  if (text.length > WIKI_LIMITS.sections) throw wrongText('too_many_headings', `must have at most ${WIKI_LIMITS.sections} headings`, { max: WIKI_LIMITS.sections })
  if (saysSecret(input.text)) throw wrongText('secret', 'must not hold a password, a key or a token')

  const { at, page, sections } = await load(env, orgId, repositoryId, slug, input.expectedVersion)
  const after = changedByPerson(sections, text, { userId, at: new Date(env.now()) })
  if (isSamePage(sections, after)) return

  try {
    const file = reader(at)
    const missing: string[] = []
    const named = new Set<string>()
    for (const section of after) {
      if (!section.isNew) continue
      // the old lines are looked for first: what stands at the same numbers now can be something else
      const moved = settled(section, await placesNow(file, section, page.commit))
      const lines: KeptLines[] = []
      const ranges = rangesOf(moved.body)
      if (ranges.length > TEXT_LIMITS.ranges) throw wrongText('too_many_places', `must name at most ${TEXT_LIMITS.ranges} places of the code below one heading`, { max: TEXT_LIMITS.ranges })
      for (const range of ranges) {
        const known = moved.lines.find((one) => isSameRange(one, range))
        if (!known) named.add(range.path)
        if (named.size > NEW_FILES) throw wrongText('too_many_files', `must name at most ${NEW_FILES} files that were not named before`, { max: NEW_FILES })
        const kept = known ?? (await keptAt(file, page.commit, range))
        if (kept) lines.push(kept)
        else missing.push(nameOfRange(range))
      }
      Object.assign(section, { body: moved.body, lines })
    }
    if (missing.length > 0) {
      const [said, more] = [missing.slice(0, MISSING_SAID), Math.max(0, missing.length - MISSING_SAID)]
      throw wrongText('lines_missing', `names lines that are not in the repository at ${page.commit.slice(0, 7)}: ${said.join(', ')}${more > 0 ? ` and ${more} more` : ''}`, { lines: said, more, commit: page.commit })
    }
  } catch (err) {
    throw refusalOf(err)
  }
  const gone = after.filter((section) => section.isRemoved && !sections.some((one) => one.id === section.id && one.isRemoved)).length + sections.filter((section) => !after.some((one) => one.id === section.id)).length
  await save(env, orgId, repositoryId, page, after.map(({ isNew: _, ...section }) => section), (tx) => done(tx, { changed: after.filter((section) => section.isNew).length + gone }))
}

/** `right`: the person's part holds for the code of now. `take`: what the agent would write takes its place. */
export async function decidePart(env: WikiEnv, orgId: string, repositoryId: string, slug: string, input: { expectedVersion: number; section: string; decision: 'right' | 'take' }, done: (tx: OrgTx) => Promise<void>): Promise<void> {
  const { at, page, sections } = await load(env, orgId, repositoryId, slug, input.expectedVersion)
  const section = sections.find((one) => one.id === input.section && !one.isRemoved)
  if (!section) throw notThere()
  if (!section.look) throw new ApiError('conflict', 'This part does not wait for an answer.', { details: { reason: 'nothing_to_decide' } })
  let next: MergeSection
  if (input.decision === 'take') {
    const { offer } = section.look
    if (!offer) throw new ApiError('conflict', 'There is no other text for this part.', { details: { reason: 'nothing_offered' } })
    next = { ...section, body: offer.body, lines: offer.lines, byHand: false, writtenBy: null, writtenAt: new Date(env.now()), look: null }
  } else {
    try {
      next = settled(section, await placesNow(reader(at), section, page.commit))
    } catch (err) {
      throw refusalOf(err)
    }
  }
  await save(env, orgId, repositoryId, page, sections.map((one) => (one.id === section.id ? next : one)), done)
}
