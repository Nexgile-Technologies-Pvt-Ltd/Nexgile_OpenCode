/**
 * TRC-1.2: the sources of requirements written before an agent could name them (`requirement-sources.ts`). Until then
 * a Draft or Refine job wrote what a criterion rests on into its text and into the suggestion's note, as
 * `(Source: refunds-policy.md, Refund periods)`.
 *
 * `specs.sources.from_notes` (worker, daily) reads the notes of the accepted suggestions made before this release's
 * table of sources existed (`schema_migrations`), across organisations in batches by id, and then, in each one's
 * organisation, attaches the knowledge file the citation names to the place that rests on it (`citedPlaces`), marked
 * "found in the note" (`origin` `note`): the section as the note has it, no quote, and the version the file had when
 * the suggestion was made. A citation is left alone when no file of the project, or else of the organisation, has
 * exactly that name, when the file was added after the suggestion was made, and when nothing of the text is left.
 *
 * Safe to run any number of times: a suggestion that has a source (a removed one too) is not read again, and a place
 * that has, or once had, this file from a note does not get it twice. Daily rather than once, for the suggestions of
 * before that are accepted later, and for an organisation whose switch `specs.requirement_sources` was off.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { REQUIREMENT_SOURCE_LIMITS, type SuggestionSource, type SuggestionSourceRef } from '@nexgile/platform-client'
import { citedPlaces, specAgentCitations } from '@nexgile/spec-model'
import type { JobRegistry } from '../jobs/registry.ts'
import { ofProject } from '../knowledge/shared/rule.ts'
import { recordSpecsEvent, type SpecsEventContext } from './activity.ts'
import { insertSources, type NewSource } from './requirement-sources.ts'
import { lockSourceDocument } from './source-rows.ts'

export const SOURCES_FROM_NOTES_JOB = 'specs.sources.from_notes'
const EVERY_SECONDS = 86_400
const BATCH = 200
/** The migration that made `requirement_sources`: an agent could name its sources from then on. */
const SOURCES_MIGRATION = 151

export interface SourcesFromNotesDeps {
  events: SpecsEventContext
  flagEnabled: (orgId: string) => boolean
}

export interface SourcesFromNotes {
  /** Suggestions whose note names a file and that had no source yet. */
  suggestions: number
  /** Links made. */
  sources: number
}

interface NotedSuggestion {
  id: string
  projectId: string
  documentId: string
  specId: string | null
  author: string | null
  source: SuggestionSource
  sourceRef: SuggestionSourceRef | null
  note: string
  afterText: string
  createdAt: Date
}

const spaced = (name: string) => name.replace(/\s+/g, ' ').trim()

/** Attaches what one suggestion's note names; how many links it made. */
async function linkNote(tx: OrgTx, events: SpecsEventContext, suggestionId: string, now: Date): Promise<number> {
  const [s] = await tx.named('specs.sources.noted')<NotedSuggestion>`
    select s.id, s.project_id as "projectId", s.document_id as "documentId", d.spec_id as "specId", s.author_user_id as author, s.source, s.source_ref as "sourceRef", s.note,
           s.after_text as "afterText", s.created_at as "createdAt"
    from spec_suggestions s join spec_documents d on d.id = s.document_id and d.org_id = s.org_id and d.deleted_at is null
    where s.id = ${suggestionId} and s.org_id = ${tx.orgId} and s.status = 'accepted' and not exists (select 1 from requirement_sources r where r.org_id = s.org_id and r.suggestion_id = s.id)`
  if (!s) return 0
  // the project's own file of a name before the organisation's, as it was when the agent read it
  const files = await tx.named('specs.sources.noted_files')<{ id: string; name: string; version: number }>`
    select f.id, f.name, max(v.version)::int as version from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.uploaded_at <= ${s.createdAt}
    where f.org_id = ${tx.orgId} and ${ofProject(tx, s.projectId)} and f.status <> 'deleted' and position(btrim(regexp_replace(f.name, '[[:space:]]+', ' ', 'g')) in ${s.note}) > 0
    group by f.id, f.name, f.project_id order by f.project_id nulls last, f.id`
  const byName = new Map<string, { id: string; version: number }>()
  for (const f of files) if (!byName.has(spaced(f.name))) byName.set(spaced(f.name), f)
  const cited = specAgentCitations(s.note, [...byName.keys()]).filter((c) => c.rest === '' || c.rest.startsWith(','))
  if (cited.length === 0) return 0
  const document = await lockSourceDocument(tx, s.documentId)
  if (!document) return 0
  const had = new Set(
    (
      await tx.named('specs.sources.noted_before')<{ anchor: string; fileId: string }>`
        select anchor, file_id as "fileId" from requirement_sources where org_id = ${tx.orgId} and document_id = ${s.documentId} and origin = 'note' and file_id is not null`
    ).map((r) => `${r.fileId} ${r.anchor}`),
  )
  const L = REQUIREMENT_SOURCE_LIMITS
  const found: NewSource[] = []
  for (const c of cited) {
    const file = byName.get(c.title)!
    const headingPath = c.rest
      .replace(/^,\s*/, '')
      .split(' > ')
      .map((h) => Array.from(h.trim()).slice(0, L.headingChars).join(''))
      .filter(Boolean)
      .slice(0, L.headings)
    for (const anchor of citedPlaces(document.markdown, document.kind, c.text, s.afterText)) {
      const key = `${file.id} ${anchor.id}`
      if (had.has(key)) continue
      had.add(key)
      found.push({ anchor, checked: { kind: 'knowledge', fileId: file.id, fileVersion: file.version, refId: null, url: null, label: null, headingPath, quote: null, code: null, cell: null }, suggestionId: s.id, origin: 'note' })
    }
  }
  const actor = { userId: s.author, source: s.source, ...(s.sourceRef ? { sourceDetails: s.sourceRef } : {}) }
  const made = (await insertSources(tx, actor, { id: s.documentId, projectId: s.projectId }, found, now)).flatMap((m) => ('id' in m ? [m.id] : []))
  for (const id of made) {
    await recordSpecsEvent(tx, events, {
      projectId: s.projectId,
      verb: 'specs.source.added',
      objectType: 'requirement_source',
      objectId: id,
      documentId: s.documentId,
      ...(s.specId ? { specId: s.specId } : {}),
      source: 'system',
      actorUserId: null,
      data: { project_id: s.projectId, document_id: s.documentId, kind: 'knowledge', proposed: false },
    })
  }
  return made.length
}

/** See the file comment. `before`: only suggestions made until then (by default, when the table of sources was made). */
export async function linkSourcesFromNotes(db: Pick<Db, 'system' | 'withOrg'>, deps: SourcesFromNotesDeps, now: () => number, opts: { before?: Date; batch?: number } = {}): Promise<SourcesFromNotes> {
  const batch = opts.batch ?? BATCH
  const out: SourcesFromNotes = { suggestions: 0, sources: 0 }
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    const due = await db.system(
      'specs.sources.from_notes',
      (tx) => tx.named('specs.sources.notes_due')<{ orgId: string; id: string }>`
        select s.org_id as "orgId", s.id from spec_suggestions s
        join organizations o on o.id = s.org_id and o.deleted_at is null
        where s.id > ${after}::uuid and s.status = 'accepted' and s.note ~* '[(](source|knowledge):'
          and s.created_at < coalesce(${opts.before ?? null}::timestamptz, (select applied_at from schema_migrations where id = ${SOURCES_MIGRATION}))
          and not exists (select 1 from requirement_sources r where r.org_id = s.org_id and r.suggestion_id = s.id)
        order by s.id limit ${batch}`,
      { name: 'specs.sources.notes_due' },
    )
    for (const { orgId, id } of due) {
      if (!deps.flagEnabled(orgId)) continue
      out.suggestions++
      // SRC-6: the notes are older than every connection, so a file with readers of its own is none that they name
      out.sources += await db.withOrg(orgId, (tx) => linkNote(tx, deps.events, id, new Date(now())), { name: 'specs.sources.from_notes', files: 'nobody' })
    }
    if (due.length < batch) return out
    after = due[due.length - 1]!.id
  }
}

/** `specs.sources.from_notes`, daily. */
export function registerSourcesFromNotesJob(registry: JobRegistry, deps: () => SourcesFromNotesDeps): void {
  if (registry.has(SOURCES_FROM_NOTES_JOB)) return
  registry.register(SOURCES_FROM_NOTES_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const done = await linkSourcesFromNotes(ctx.db, deps(), () => ctx.now().getTime())
      ctx.log.info('Sources read from the notes of old suggestions', { event: 'specs.sources.from_notes', suggestions: done.suggestions, sources: done.sources })
    },
  })
}
