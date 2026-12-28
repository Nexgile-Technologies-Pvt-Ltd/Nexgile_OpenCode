/**
 * The one-page summary for people who decide, PGE-7 (docs/specs/one-page-summary.md): a product document of its own that the agent of a
 * chat writes from the pages of the product, of a folder or of one spec.
 *
 * - Create makes the page (`createSummaryPage`) with its text, beside what it is about. It is a draft until an editor says "This is right",
 *   which holds for the text and the sources as the person saw them; the first change of the text makes it a draft again.
 * - Bring it up to date changes nothing of the page: what is different under a heading becomes a suggestion (`suggestSummary`).
 * - A source that changed since the summary was compared with it is an alert beside the page (page-alerts/read.ts, `behindSources`).
 */
import type { OrgTx } from '@nexgile/db'
import { ONE_PAGE_LIMITS, type OnePageAbout, type OnePageSummary, type OnePageSummaryList } from '@nexgile/platform-client'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { notDecided, partOfHeading, readSummary, saysNotDecided, SUMMARY_PARTS, summaryPartMarkdown, summaryWords, type SummaryPart } from '@nexgile/spec-model/one-page-summary'
import { projectDocNameOf } from '@nexgile/spec-model/project-docs'
import type { FlagKey } from '../../flags/registry.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { allowedSpecsActions, findLiveProject, type SpecsAction } from '../authz.ts'
import { runMaterializedHandlers } from '../collab/materialize.ts'
import { writeDocumentVersion } from '../collab/versions.ts'
import { designRoots, documentFilePath } from '../design-docs/export-path.ts'
import { rebuildDocumentLinks } from '../design-docs/store.ts'
import { FOLDERS_FLAG, placeNew } from '../folders/service.ts'
import { NEW_SCREENS_FLAG } from '../home-stages.ts'
import { createProjectDoc } from '../project-docs.ts'
import { carryTo } from '../restricted/carry.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { createBlockSuggestion, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'
import type { VersionsEnv } from '../versions/store.ts'
import type { CheckedSummary, SummaryParts } from './check.ts'
import { aboutOf, overviewId } from './facts.ts'
import { isNow, keyOf, readSources, type LinkPlace, type SourcesReader, type SourceState, type StoredSource } from './sources.ts'
import { insertSummary, listSummaries, lockSummary, namedSources, readSummaryRow, setCompared, setRight, summariesAmong, versionsOf, type SummaryRow, type WrittenStatement } from './store.ts'

export const SUMMARIES_FLAG = 'specs.one_page_summaries' satisfies FlagKey

type Flags = Pick<AppDeps, 'flags'>
/** Whether summaries are made and confirmed: the switch, for who has the new screens, where their bar is. */
export const summariesOn = ({ flags }: Flags, who: { orgId: string; userId: string }): boolean => flags.isEnabled(SUMMARIES_FLAG, who) && flags.isEnabled(NEW_SCREENS_FLAG, who)

type Of = Pick<OnePageAbout, 'kind' | 'id'>

// ---- a new one ----

/** Where the links of the project's summary called `name` start. */
export async function linkPlaceOf(tx: OrgTx, projectId: string, name: string, publicUrl: string): Promise<LinkPlace> {
  const roots = await designRoots(tx, projectId)
  return { roots, file: documentFilePath(roots, { kind: 'product', name, specSlug: null, exportPath: null }) ?? '', publicUrl }
}

/** A name for its file that no document of the project has or had: `storefront-checkout-on-one-page`, `…-2`. */
export async function freeName(tx: OrgTx, projectId: string, title: string): Promise<string> {
  const base = projectDocNameOf(title) ?? 'one-page-summary'
  const taken = new Set((await tx.named('specs.summaries.names')<{ name: string }>`select name from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and name is not null`).map((r) => r.name))
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base.slice(0, 63 - String(n).length).replace(/-+$/, '')}-${n}`
    if (!taken.has(name)) return name
  }
}

export interface NewSummary {
  title: string
  markdown: string
  about: Of
  sources: readonly StoredSource[]
  /** When it was held against its sources. */
  comparedAt: Date
}

export const summaryExists = (documentId: string) => new ApiError('conflict', 'There is a one-page summary of this already.', { details: { reason: 'summary_exists', documentId } })

/** The page, as the person who pressed Create, who may make documents: its text is there, and it is a draft. */
export async function createSummaryPage(tx: OrgTx, ctx: SpecsContext, on: { folders: boolean }, person: SpecsChangeActor, projectId: string, made: NewSummary): Promise<{ id: string; name: string | null }> {
  // the project's row is held until the end, so that two at once are not both the first
  await tx.named('specs.summaries.project_lock')`select 1 from spec_projects where org_id = ${tx.orgId} and id = ${projectId} for update`
  const [there] = await listSummaries(tx, projectId, 1, made.about)
  if (there) throw summaryExists(there.documentId)
  const doc = await createProjectDoc(tx, ctx, person, projectId, { kind: 'product', name: await freeName(tx, projectId, made.title), title: made.title, markdown: made.markdown })
  await insertSummary(tx, { documentId: doc.id, projectId, about: made.about, sources: made.sources, userId: person.userId, at: new Date(ctx.now()), comparedAt: made.comparedAt })
  await rebuildDocumentLinks(tx, doc.id)
  await carryTo(tx, doc.id, null, new Date(ctx.now()))
  const folder = on.folders ? await folderBeside(tx, projectId, made.about) : null
  if (folder) await placeNew(tx, projectId, { kind: 'document', id: doc.id }, folder)
  return { id: doc.id, name: doc.name }
}

/** The folder of what it is about: beside the product overview or the spec, or in the folder that it sums up. */
async function folderBeside(tx: OrgTx, projectId: string, about: Of): Promise<string | null> {
  const overview = about.kind === 'product' ? await overviewId(tx, projectId) : null
  const [row] = await tx.named('specs.summaries.folder')<{ id: string }>`
    select id from spec_folders where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${about.kind === 'folder' ? about.id : null}::uuid
    union all select folder_id from spec_folder_items where org_id = ${tx.orgId} and project_id = ${projectId} and (spec_id = ${about.kind === 'spec' ? about.id : null}::uuid or document_id = ${overview}::uuid)
    limit 1`
  return row?.id ?? null
}

// ---- up to date ----

const linesOf = (statements: ReadonlyArray<{ text: string; hrefs: readonly string[] }>) => JSON.stringify(statements.map((s) => [s.text, ...s.hrefs]))

/** The parts whose text is another one than on the page now, and those that a person took off the page. */
export function changedParts(markdown: string, current: readonly WrittenStatement[], parts: SummaryParts): { changed: SummaryPart[]; gone: SummaryPart[] } {
  const there = new Set(readSummary(markdown).parts.map((p) => p.part))
  const changed = SUMMARY_PARTS.filter((part) => {
    const now = current.filter((s) => s.part === part)
    const next = parts[part]
    if (next.length === 0) return !(now.length === 1 && saysNotDecided(now[0]!.text))
    return linesOf(now.map((s) => ({ text: s.text, hrefs: s.links.map((l) => l.href) }))) !== linesOf(next.map((s) => ({ text: s.text, hrefs: s.sources.map((l) => l.href) })))
  })
  return { changed: changed.filter((part) => there.has(part)), gone: changed.filter((part) => !there.has(part) && parts[part].length > 0) }
}

/** What stops the rest of the parts too: no room for another suggestion, or none is taken now. */
const STOPS = new Set(['limit_reached', 'suggestions_paused', 'feature_disabled', 'not_found', 'rate_limited'])

/** What is different under each heading, as a suggestion of its own. `left`: parts that got none, with why the first one did not. */
export async function suggestSummary(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, of: { documentId: string; language: SpecLanguage; parts: SummaryParts; changed: readonly SummaryPart[] }): Promise<{ ids: string[]; left: SummaryPart[]; stopped: ApiError | null }> {
  const out: { ids: string[]; left: SummaryPart[]; stopped: ApiError | null } = { ids: [], left: [], stopped: null }
  for (const [i, part] of of.changed.entries()) {
    try {
      const made = await createBlockSuggestion(env, actor, orgId, of.documentId, {
        place: (doc) => {
          let from: number | null = null
          let to = doc.content.size
          doc.forEach((node, offset) => {
            if (node.type.name !== 'heading' || to < doc.content.size) return
            if (from !== null) to = offset
            else if (partOfHeading(node.textContent) === part) from = offset + node.nodeSize
          })
          return from === null ? null : { from, to, markdown: of.parts[part].length === 0 ? notDecided(of.language) : summaryPartMarkdown(of.parts[part], of.language) }
        },
      })
      if ('row' in made) out.ids.push(made.row.id)
      else out.left.push(part)
    } catch (err) {
      if (!(err instanceof ApiError && STOPS.has(err.code))) throw err
      out.left.push(...of.changed.slice(i))
      out.stopped = err
      break
    }
  }
  return out
}

/** The summary was held against its sources: what its statements rest on now, and what still stands on the page while the suggestions wait. */
export async function compared(tx: OrgTx, row: SummaryRow, checked: CheckedSummary, current: readonly WrittenStatement[], at: Date): Promise<void> {
  const next = new Map(checked.sources.map((s) => [keyOf(s), s]))
  const standing = new Set(current.flatMap((s) => s.sources))
  for (const s of row.sources) if (standing.has(keyOf(s)) && !next.has(keyOf(s))) next.set(keyOf(s), s)
  await setCompared(tx, row.documentId, [...next.values()].slice(0, ONE_PAGE_LIMITS.sources), at)
}

// ---- what changed since ----

export interface BehindSources {
  documentId: string
  /** Since when the first of them is another one. */
  since: Date
  /** The sources that changed or are gone, the first ones by their titles; null for one that is gone. */
  sources: Array<{ key: string; mark: string; title: string | null }>
}

/** Of these documents the summaries whose sources are other ones now than they were made from, as the reader sees them. */
export async function behindSources(tx: OrgTx, reader: SourcesReader, documentIds: readonly string[]): Promise<BehindSources[]> {
  const rows = await summariesAmong(tx, documentIds)
  if (rows.length === 0) return []
  const now = await readSources(tx, reader, rows.flatMap((r) => r.sources))
  const out: BehindSources[] = []
  for (const row of rows) {
    if (row.sources.every((s) => stateOf(s, now) === 'same' || stateOf(s, now) === 'hidden')) continue
    const sources = (await namedSources(tx, row, now)).flatMap((s): Array<{ key: string; mark: string; title: string | null; at: Date }> => {
      const source = now.get(keyOf(s))
      const state = stateOf(s, now)
      return state === 'changed' && isNow(source) ? [{ key: keyOf(s), mark: source.mark, title: source.title, at: source.changedAt }] : state === 'gone' ? [{ key: keyOf(s), mark: 'gone', title: null, at: row.comparedAt }] : []
    })
    // one can have changed once more since: not before the summary was compared with it
    const since = new Date(Math.max(row.comparedAt.getTime(), Math.min(...sources.map((s) => s.at.getTime()))))
    if (sources.length > 0) out.push({ documentId: row.documentId, since, sources: sources.map(({ at: _at, ...s }) => s) })
  }
  return out
}

const stateOf = (s: StoredSource, now: ReadonlyMap<string, SourceState>): 'same' | 'changed' | 'gone' | 'hidden' => {
  const source = now.get(keyOf(s)) ?? 'hidden'
  return !isNow(source) ? source : source.mark === s.mark ? 'same' : 'changed'
}

// ---- its bar ----

export interface SummariesEnv {
  deps: Flags & Pick<AppDeps, 'now'>
  versions: VersionsEnv
  logger: Logger
}

interface Page {
  row: SummaryRow
  allowed: ReadonlySet<SpecsAction>
  reader: SourcesReader
  isOn: boolean
}

async function pageOf(tx: OrgTx, env: Pick<SummariesEnv, 'deps'>, actor: SpecsChangeActor, documentId: string): Promise<Page> {
  const row = await readSummaryRow(tx, documentId)
  const project = row && (await findLiveProject(tx, row.projectId))
  if (!row || !project) throw new ApiError('not_found')
  const { allowed, areas, guest } = await allowedSpecsActions(tx, actor, project)
  // who has a part of the project, or is a guest in it, reads the page and has none of its actions
  const isOwn = !areas && !guest
  return { row, allowed: new Set(isOwn ? allowed : []), reader: { userId: actor.userId, projectId: row.projectId, seesPart: !isOwn }, isOn: summariesOn(env.deps, { orgId: tx.orgId, userId: actor.userId }) }
}

/** What the answer is about: the text, and each source that the person sees as it is now. */
const seenOf = (row: SummaryRow, sources: readonly StoredSource[], now: ReadonlyMap<string, SourceState>): string => {
  const marks = sources.flatMap((s) => {
    const source = now.get(keyOf(s))
    return isNow(source) ? [`${keyOf(s)} ${source.mark}`] : source === 'gone' ? [`${keyOf(s)} gone`] : []
  })
  return new Bun.CryptoHasher('sha256').update([row.sha, ...marks.sort()].join('\n')).digest('hex').slice(0, 32)
}

async function summaryJson(tx: OrgTx, { row, allowed, reader, isOn }: Page): Promise<OnePageSummary> {
  const now = await readSources(tx, reader, row.sources)
  const named = await namedSources(tx, row, now)
  const versions = await versionsOf(tx, named, row.comparedAt)
  const sources = named.flatMap((s): OnePageSummary['sources'] => {
    const state = stateOf(s, now)
    const source = now.get(keyOf(s))
    if (state === 'hidden') return []
    return [{ kind: s.kind, id: s.id, title: isNow(source) ? source.title.slice(0, 300) : '', path: isNow(source) ? source.path : null, state, versionId: isNow(source) ? (versions.get(s.id) ?? null) : null }]
  })
  return {
    documentId: row.documentId,
    about: await aboutOf(tx, row.projectId, row.of),
    words: summaryWords(row.markdown),
    right: row.right && row.right.sha === row.sha ? { by: row.right.by, at: row.right.at.toISOString() } : null,
    madeBy: row.madeBy,
    madeAt: row.madeAt.toISOString(),
    comparedAt: row.comparedAt.toISOString(),
    sources,
    hidden: named.length - sources.length,
    seen: seenOf(row, named, now),
    mayConfirm: isOn && allowed.has('document.edit'),
    mayMake: isOn && allowed.has('document.suggest'),
  }
}

export interface SeenSummary {
  projectId: string
  summary: OnePageSummary
}

export async function getSummary(tx: OrgTx, env: Pick<SummariesEnv, 'deps'>, actor: SpecsChangeActor, documentId: string): Promise<SeenSummary> {
  const page = await pageOf(tx, env, actor, documentId)
  return { projectId: page.row.projectId, summary: await summaryJson(tx, page) }
}

/** "This is right", of the text and the sources that the person saw; or a draft again. What was typed a moment ago is part of the text. */
export async function confirmSummary(env: SummariesEnv, actor: SpecsChangeActor, orgId: string, documentId: string, { right, seen }: { right: boolean; seen: string }): Promise<SeenSummary> {
  const { versions } = env
  const { out, materialized } = await versions.db.withOrg(
    orgId,
    async (tx) => {
      if ((await pageOf(tx, env, actor, documentId)).isOn === false) throw new ApiError('feature_disabled', 'One-page summaries are turned off for now.', { details: { flag: SUMMARIES_FLAG } })
      const written = await writeDocumentVersion(tx, documentId, { kind: 'auto', createdBy: actor.userId }, { ...versions.events, maxDocumentBytes: versions.maxDocumentBytes, onVersionWritten: (kind) => versions.metrics.written.inc({ kind }) })
      await lockSummary(tx, documentId)
      const page = await pageOf(tx, env, actor, documentId)
      const { row, reader } = page
      const now = await readSources(tx, reader, row.sources)
      const named = await namedSources(tx, row, now)
      if (seenOf(row, named, now) !== seen) throw new ApiError('stale', 'The page or one of its sources changed since you looked at it.')
      const at = new Date(env.deps.now())
      const isRight = row.right?.sha === row.sha
      const isBehind = named.some((s) => ['changed', 'gone'].includes(stateOf(s, now)))
      if (right && (!isRight || isBehind)) {
        await setRight(tx, documentId, { userId: actor.userId, at, sha: row.sha })
        const sources = named.flatMap((s): StoredSource[] => {
          const source = now.get(keyOf(s))
          return isNow(source) ? [{ ...s, mark: source.mark }] : source === 'gone' ? [] : [s]
        })
        await setCompared(tx, documentId, sources, at)
      } else if (!right && row.right) await setRight(tx, documentId, null)
      if (right ? !isRight || isBehind : isRight) {
        await recordSpecsEvent(tx, versions.events, {
          projectId: row.projectId,
          verb: right ? 'specs.summary.confirmed' : 'specs.summary.taken_back',
          objectType: 'spec_document',
          objectId: documentId,
          documentId,
          eventType: 'one_page_summary.changed',
          ...eventActor(actor),
          ...(actor.meta ? { meta: actor.meta } : {}),
          data: { project_id: row.projectId, document_id: documentId, sources: named.length },
        })
      }
      return { out: await getSummary(tx, env, actor, documentId), materialized: written.materialized }
    },
    { userId: actor.userId, name: 'specs.summaries.confirm' },
  )
  if (materialized) await runMaterializedHandlers(materialized, env.logger)
  return out
}

export async function summariesOf(tx: OrgTx, env: Pick<SummariesEnv, 'deps'>, actor: SpecsChangeActor, projectId: string): Promise<OnePageSummaryList> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  const { allowed, areas, guest } = await allowedSpecsActions(tx, actor, project)
  return {
    items: (await listSummaries(tx, projectId, ONE_PAGE_LIMITS.listed)).map((s) => ({ ...s, title: s.title.slice(0, 200) })),
    overviewId: await overviewId(tx, projectId),
    mayMake: !areas && !guest && allowed.includes('spec.create') && summariesOn(env.deps, { orgId: tx.orgId, userId: actor.userId }),
  }
}
