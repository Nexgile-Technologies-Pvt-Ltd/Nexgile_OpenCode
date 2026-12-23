/**
 * SGN-6: a place of use gets the words of the last version as a suggestion: after a version was published (job.ts, for the
 * person who looks after the document), or because a person asks for it.
 *
 * - The text of the place changes when somebody accepts it, never here. With it the source of the new version counts, and the
 *   one before it does not any more (`replaceSourcesInTx`).
 * - Words that the place added stay: only what the publishing project changed is suggested. Where the place has reworded the
 *   same lines, the new version's words are suggested for the whole requirement.
 * - A place whose text says it already is settled at once: there is nothing to decide.
 * - One suggestion waits for a place at most: that of an older version goes before the next one is made.
 */
import type { OrgTx } from '@nexgile/db'
import { sourceAnchorsOf } from '@nexgile/spec-model'
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { placedAs, requirementTextOf } from '@nexgile/spec-model/shared-requirements'
import { ApiError } from '../../http/errors.ts'
import { projectPeople } from '../approvals.ts'
import { documentActions } from '../authz.ts'
import { sharedSource, type SuggestedSources } from '../requirement-sources.ts'
import { ownerOf } from '../source-changes/rows.ts'
import { createWrittenSuggestion, withdrawSuggestion, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'
import { projectWritingStandard } from '../templates.ts'
import { mergedText, writeRequirement } from './change.ts'
import { lockPlace, readVersion, stateOf, takeVersion, usedLabel, type NamedRequirement, type SharedRow, type VersionRow } from './store.ts'

/** What a suggestion that nobody asked for names as its source. */
export const sharedSourceRef = (sharedId: string) => `shared:${sharedId}`

/** `waits`: the suggestion is there. `settled`: the text says it already. Otherwise why there is none; the entry stays to be decided by hand. */
export type SuggestedText = { waits: string } | { settled: true } | { none: 'decided' | 'gone' | 'nobody' | 'in_the_way' }

interface Plan {
  shared: SharedRow
  documentId: string
  projectId: string
  anchor: string
  named: NamedRequirement
  has: VersionRow
  next: VersionRow
  language: SpecLanguage
  /** The suggestion that waits for this place now. */
  waits: { id: string; author: string | null; version: number | null } | null
}

/** The document's current language decides the word before a number; its project's says it for a document without one. */
export const languageOfDocument = (markdown: string, standard: SpecLanguage): SpecLanguage => parseRequirementsMd(markdown, { language: standard }).language ?? standard

async function planOf(tx: OrgTx, sourceId: string): Promise<Plan | null> {
  const found = await lockPlace(tx, sourceId)
  if (!found || !['changed', 'different'].includes(stateOf(found.place, found.shared))) return null
  const { place, shared } = found
  const [row] = await tx.named('specs.shared.plan')<{ documentId: string; projectId: string; anchor: string; named: NamedRequirement; id: string | null; author: string | null; version: number | null }>`
    select r.document_id as "documentId", r.project_id as "projectId", r.anchor, w.named, g.id, g.author_user_id as author, w.suggested_version as version
    from requirement_source_shared w join requirement_sources r on r.org_id = w.org_id and r.id = w.source_id left join spec_suggestions g on g.org_id = w.org_id and g.id = w.suggestion_id and g.status = 'pending'
    where w.org_id = ${tx.orgId} and w.source_id = ${sourceId} and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null`
  if (!row) return null
  const { id, author, version, ...at } = row
  const { language } = await projectWritingStandard(tx, row.projectId)
  return { ...at, shared, has: (await readVersion(tx, shared.id, place.version))!, next: (await readVersion(tx, shared.id, shared.version))!, language, waits: id === null ? null : { id, author, version } }
}

/** Whoever looks after the document, else who made the project, else an owner or admin of it: the first who may still suggest there. */
async function responsibleFor(tx: OrgTx, documentId: string, projectId: string): Promise<string | null> {
  const [who] = await tx.named('specs.shared.responsible')<{ owner: string | null; creator: string | null }>`
    select ${ownerOf(tx)} as owner, p.created_by as creator from spec_documents d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId}`
  const people = await projectPeople(tx, projectId)
  const known = new Set(people.map((p) => p.userId))
  const admins = people.filter((p) => p.role === 'owner' || p.role === 'admin').map((p) => p.userId)
  for (const userId of new Set([who?.owner, who?.creator, ...admins])) {
    if (userId && known.has(userId) && (await documentActions(tx, { userId }, documentId)).includes('document.suggest')) return userId
  }
  return null
}

/** Refusals of a document that no later attempt changes by itself. */
const STAYS = new Set(['suggestions_paused', 'limit_reached', 'not_found', 'already_decided', 'forbidden'])
const unlessItStays = (err: unknown) => {
  if (!(err instanceof ApiError) || !STAYS.has(err.code)) throw err
}

/** Takes back a suggestion that waits, in the name of who made it: what it says is out of date, or somebody decided on the place. */
export async function takeBack(env: SuggestionsEnv, orgId: string, waiting: { id: string; author: string | null }): Promise<void> {
  if (waiting.author !== null) await withdrawSuggestion(env, { userId: waiting.author, source: 'automation' }, orgId, waiting.id).catch(unlessItStays)
}

/** Suggests the last version's words at a place: as the person who asks (`actor`), or without one for whoever looks after the document. */
export async function suggestText(env: SuggestionsEnv, orgId: string, sourceId: string, actor: SuggestionActor | null): Promise<SuggestedText> {
  const run = { name: 'specs.shared.suggest', ...(actor ? { userId: actor.userId } : {}) }
  const planned = await env.db.withOrg(
    orgId,
    async (tx) => {
      const plan = await planOf(tx, sourceId)
      return plan && { ...plan, person: actor ? null : await responsibleFor(tx, plan.documentId, plan.projectId) }
    },
    run,
  )
  if (!planned) return { none: 'decided' }
  const { shared, has, next, waits } = planned
  if (waits?.version === next.version) return { waits: waits.id }
  const used = { sharedId: shared.id, version: next.version, named: { ...planned.named, requirementId: next.id, title: next.title } }
  const by: SuggestionActor | null = actor ?? (planned.person === null ? null : { userId: planned.person, source: 'automation', sourceRef: sharedSourceRef(shared.id), sourceDetails: { sharedRequirement: usedLabel(used) } })
  if (!by) return remember(env, orgId, sourceId, next.version, null, 'nobody')
  if (waits) await takeBack(env, orgId, waits)

  let why: 'gone' | 'same' | null = null
  // where the source stands is known once the document is read, in the change that writes the suggestion
  const sources: { items: Array<SuggestedSources['items'][number]>; strict: boolean } = { items: [], strict: false }
  const made = await createWrittenSuggestion(env, by, orgId, planned.documentId, {
    write: (live, adapter, kind) => {
      const text = adapter.toMarkdown(live, kind)
      const here = requirementTextOf(text, planned.anchor)
      if (!here) {
        why = 'gone'
        return () => false
      }
      const at = { id: here.id, level: here.level, language: languageOfDocument(text, planned.language) }
      const words = placedAs(next, at)
      // of a place that is different from the very version it has, the words of that version are wanted, not what changed since
      const wanted = has.version === next.version ? words : (mergedText(placedAs(has, at), words, here.markdown) ?? words)
      sources.items = [{ anchor: planned.anchor, anchorText: sourceAnchorsOf(wanted, 'requirements')[0]?.text ?? here.title, checked: sharedSource(used) }]
      return (tr, id) => {
        const differs = writeRequirement(tr, id, kind, planned.anchor, wanted)
        if (!differs) why = 'same'
        return differs
      }
    },
    ...(next.note ? { note: next.note } : {}),
    sources,
  }).catch((err: unknown) => {
    unlessItStays(err)
    return { skipped: 'changed' as const }
  })
  if (!('skipped' in made)) return remember(env, orgId, sourceId, next.version, { id: made.row.id, author: made.row.authorUserId }, 'decided')
  if ((why as 'gone' | 'same' | null) !== 'same') return remember(env, orgId, sourceId, next.version, null, why === 'gone' ? 'gone' : 'in_the_way')
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const now = await lockPlace(tx, sourceId)
      // a version that came meanwhile has other words
      if (now?.shared.version !== next.version || now.shared.withdrawnAt) return { none: 'decided' as const }
      await takeVersion(tx, sourceId, now.shared)
      return { settled: true as const }
    },
    run,
  )
}

/** Keeps which suggestion waits for the place, or that there is none for this version. One that another run or person made first stays, and this one goes. */
async function remember(env: SuggestionsEnv, orgId: string, sourceId: string, version: number, made: { id: string; author: string | null } | null, none: Extract<SuggestedText, { none: string }>['none']): Promise<SuggestedText> {
  const first = await env.db.withOrg(
    orgId,
    async (tx) => {
      const [row] = await tx.named('specs.shared.waits')<{ id: string | null }>`
        select g.id from requirement_source_shared w left join spec_suggestions g on g.org_id = w.org_id and g.id = w.suggestion_id and g.status = 'pending' and w.suggested_version = ${version}
        where w.org_id = ${tx.orgId} and w.source_id = ${sourceId} for update of w`
      if (row?.id) return row.id
      await tx.named('specs.shared.suggested')`update requirement_source_shared set suggested_version = ${version}, suggestion_id = ${made?.id ?? null} where org_id = ${tx.orgId} and source_id = ${sourceId}`
      return made?.id ?? null
    },
    { name: 'specs.shared.suggested' },
  )
  if (made && first !== made.id) await takeBack(env, orgId, made)
  return first === null ? { none } : { waits: first }
}
