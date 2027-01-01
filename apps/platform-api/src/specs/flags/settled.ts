/**
 * DGN-3: a flag of a feature was decided, so the design of that feature, which begins with it as not settled, gets a suggestion at that place
 * (docs/specs/features.md#how-a-feature-works-inside): what was decided, by whom it was closed on which day, and what has to change in the code when that is not what
 * the code does. It takes no model: both sentences stand in the design since it was written (`unsettledIn`).
 *
 * - The job looks at the whole design each time, so it can run as often as it likes, late, and after the design was made from its proposal: what is decided
 *   by then is suggested then.
 * - A flag that is open again takes back the suggestion that nobody decided yet. So does another answer, whose suggestion goes in its place.
 * - It suggests as the agent, for the person who decided; where they may not suggest in the design, for the one who made it. Nothing is written into the text.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { N } from '@nexgile/spec-editor/nodes'
import { SPEC_LANGUAGES, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { askedIn, isUnsettledHeading, questionKey, settledHeading, settledMarkdown, unsettledHeading, unsettledIn, type UnsettledParagraph } from '@nexgile/spec-model/unsettled'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import { offDocumentMaterialized, onDocumentMaterialized } from '../collab/materialize.ts'
import { fullDepthOf } from '../full-depth.ts'
import { madeSuggestions } from '../made-suggestion-ids.ts'
import { createBlockSuggestion, withdrawSuggestion, type BlockSuggestionPlace, type SuggestionsEnv } from '../suggestions.ts'
import { flagsOfDocument, type FeatureFlag } from './of-feature.ts'

export const FLAGS_SETTLED_JOB = 'specs.flags.settled'
export const FLAGS_SETTLED_ATTEMPTS = 6
const NOTE = 'From the comment that asked it.'
const short = (text: string, chars: number) => [...text].slice(0, chars).join('')

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('specs.flags.settled is enqueued in the transaction that decides a flag or makes a design only')
    },
  }),
)

/** The design of this feature is looked at once the transaction is over; nothing for a document without one. `why`: another one for each thing that happened. */
export async function lookAtDesignLater(tx: OrgTx, featureId: string, why: string): Promise<void> {
  const [design] = await tx.named('specs.flags.has_design')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and design_feature_id = ${featureId} and kind = 'system_design' and deleted_at is null limit 1`
  if (design) await IN_TX.enqueue({ kind: FLAGS_SETTLED_JOB, payload: { orgId: tx.orgId, featureId }, dedupeKey: `specs-flags-settled:${featureId}:${why}`, maxAttempts: FLAGS_SETTLED_ATTEMPTS }, tx)
}

/** A design was made from its proposal, or became the design of a feature: what was decided since it was written is not in it yet. */
export async function lookAtNewDesign(tx: OrgTx, designId: string): Promise<void> {
  const [design] = await tx.named('specs.flags.design_of')<{ featureId: string | null }>`select design_feature_id as "featureId" from spec_documents where org_id = ${tx.orgId} and id = ${designId} and kind = 'system_design'`
  if (design?.featureId) await lookAtDesignLater(tx, design.featureId, `made:${designId}`)
}

/**
 * After each change of a design's text (`onDocumentMaterialized`): a section that says of a point that it is open may come in later than the decision, when
 * a person accepts what an agent wrote on Monday on Friday. Returns a function that removes it.
 */
export function startSettled(env: Pick<SettledEnv, 'db'>): () => void {
  onDocumentMaterialized(FLAGS_SETTLED_JOB, async (e) => {
    if (e.kind !== 'system_design' || !fullDepthOf(e.orgId)) return
    await env.db.withOrg(
      e.orgId,
      async (tx) => {
        const [design] = await tx.named('specs.flags.design_text')<{ featureId: string; markdown: string }>`
          select d.design_feature_id as "featureId", d.markdown from spec_documents d
          where d.org_id = ${tx.orgId} and d.id = ${e.documentId} and d.design_feature_id is not null and d.deleted_at is null
            and exists (select 1 from spec_comment_threads t where t.org_id = d.org_id and t.document_id = d.design_feature_id and t.kind is not null and t.status = 'resolved')`
        if (design && unsettledIn(design.markdown).length > 0) await lookAtDesignLater(tx, design.featureId, `text:${e.documentId}:${e.revision}`)
      },
      { name: 'specs.flags.design_text' },
    )
  })
  return () => offDocumentMaterialized(FLAGS_SETTLED_JOB)
}

export interface SettledEnv {
  db: Db
  suggestions: SuggestionsEnv
  logger: Pick<Logger, 'info'>
}

interface Design {
  id: string
  markdown: string
  /** Who made it, else who made the project. */
  madeBy: string | null
}

/** Reads nothing that is not everybody's: of the flags only their questions and what was decided is taken. */
const NOBODY = '00000000-0000-0000-0000-000000000000'

interface Settled {
  paragraph: UnsettledParagraph
  flag: FeatureFlag & { decision: NonNullable<FeatureFlag['decision']> }
}

/** What of the paragraphs is decided by now, and whether nothing of them is open any more. Pure. */
export function settledOf(paragraphs: readonly UnsettledParagraph[], flags: readonly FeatureFlag[]): { settled: Settled[]; isAll: boolean } {
  const asked = askedIn(paragraphs, flags)
  const settled = paragraphs.flatMap((paragraph): Settled[] => {
    // the same question can stand at two lines: as long as one of them is open, it is open
    const same = asked.get(paragraph)!
    const last = same.every((f) => f.decision !== null) ? same.toSorted((a, b) => b.decision!.at.getTime() - a.decision!.at.getTime())[0] : undefined
    return last ? [{ paragraph, flag: last as Settled['flag'] }] : []
  })
  return { settled, isAll: paragraphs.length > 0 && settled.length === paragraphs.length }
}

const languageOf = (markdown: string): SpecLanguage => SPEC_LANGUAGES.find((l) => markdown.toLowerCase().includes(`# ${unsettledHeading(l).toLowerCase()}`)) ?? 'en'
const dayOf = (at: Date, language: SpecLanguage) => new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(at)

/** Where a block of the section stands in the live design: its heading (`key` null), or the paragraph of a question. */
const placeOf = (key: string | null, markdown: string): BlockSuggestionPlace => (doc) => {
  let isHere = false
  let found: { from: number; to: number } | null = null
  doc.forEach((node, offset) => {
    if (found) return
    const isHeading = node.type.name === N.heading
    if (isHeading) isHere = isUnsettledHeading(node.textContent)
    if (isHere && (key === null ? isHeading : !isHeading && questionKey(node.textContent).startsWith(key))) found = { from: offset, to: offset + node.nodeSize }
  })
  return found && { ...(found as { from: number; to: number }), markdown }
}

/** Suggests in the design of a feature what was decided of it. Answers how many suggestions it made. */
export async function settleInDesign(env: SettledEnv, orgId: string, featureId: string): Promise<number> {
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const [design] = await tx.named('specs.flags.design')<Design>`
        select d.id, d.markdown, coalesce((select v.created_by from spec_document_versions v where v.org_id = d.org_id and v.document_id = d.id order by v.created_at, v.id limit 1), p.created_by) as "madeBy"
        from spec_documents d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id join spec_documents f on f.org_id = d.org_id and f.id = d.design_feature_id and f.deleted_at is null
        where d.org_id = ${tx.orgId} and d.design_feature_id = ${featureId} and d.kind = 'system_design' and d.deleted_at is null and d.retired_at is null limit 1`
      const paragraphs = design ? unsettledIn(design.markdown) : []
      if (!design || paragraphs.length === 0) return null
      const [feature] = await tx.named('specs.flags.designed_feature')<{ projectId: string; markdown: string }>`select project_id as "projectId", markdown from spec_documents where org_id = ${tx.orgId} and id = ${featureId}`
      const waiting = await tx.named('specs.flags.settled_waiting')<{ id: string; by: string | null }>`
        select id, author_user_id as by from spec_suggestions
        where org_id = ${tx.orgId} and document_id = ${design.id} and status = 'pending' and source = 'agent' and note = ${NOTE} and source_ref ->> 'answerTo' is not null`
      return { design, paragraphs, waiting, flags: await flagsOfDocument(tx, design.madeBy ?? NOBODY, feature!.projectId, featureId, feature!.markdown) }
    },
    { name: 'specs.flags.settle' },
  )
  if (!found) return 0
  const { design, waiting } = found
  const { settled, isAll } = settledOf(found.paragraphs, found.flags)
  const language = languageOf(design.markdown)
  // each by what it says, so that one that is there is known again, and a refused one is not made twice
  const wanted = settled.map((s) => {
    const { question, decision } = s.flag
    const markdown = settledMarkdown({ ...s.paragraph, question, answer: decision.answer, day: dayOf(decision.at, language) }, language)
    return { by: decision.by, said: ['flag:settled', design.id, s.paragraph.key, decision.at.toISOString(), decision.answer], details: { answerTo: short(question, 200), ...(decision.answer ? { answer: short(decision.answer, 120) } : {}) }, place: placeOf(s.paragraph.key, markdown) }
  })
  if (isAll) {
    const heading = unsettledHeading(language)
    wanted.push({ by: settled[0]!.flag.decision.by, said: ['flag:all_settled', design.id], details: { answerTo: heading }, place: placeOf(null, `## ${settledHeading(language)}`) })
  }
  const there = await Promise.all(wanted.map((w) => madeSuggestions(env.db, { orgId, userId: design.madeBy ?? NOBODY }, w.said)))
  const kept = new Set(there.map((t) => t.waiting))
  for (const old of waiting) if (!kept.has(old.id) && old.by !== null) await quietly(env, design.id, () => withdrawSuggestion(env.suggestions, { userId: old.by!, source: 'agent' }, orgId, old.id))
  let made = 0
  for (const [i, w] of wanted.entries()) {
    const { waiting: isThere, wasRejected, free } = there[i]!
    if (isThere || wasRejected || free === null) continue
    for (const userId of new Set([w.by, design.madeBy].filter((x) => x !== null))) {
      const out = await quietly(env, design.id, () => createBlockSuggestion(env.suggestions, { userId, source: 'agent', sourceDetails: w.details }, orgId, design.id, { id: free, note: NOTE, place: w.place }))
      if (out === null) continue
      if (!('skipped' in out)) made++
      break
    }
  }
  return made
}

/** Does it, or says in the log why this person may not, or why the design takes no suggestion now; null then. A fault of the server is thrown, so the job comes again. */
async function quietly<T>(env: SettledEnv, documentId: string, work: () => Promise<T>): Promise<T | null> {
  try {
    return await work()
  } catch (err) {
    if (!(err instanceof ApiError) || err.status >= 500) throw err
    env.logger.info('A decided flag got no suggestion in the design', { event: 'specs.flags.not_settled_in_design', document_id: documentId, error: err.code })
    return null
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function registerSettledJob(registry: JobRegistry, env: () => SettledEnv): void {
  registry.register(FLAGS_SETTLED_JOB, {
    samplePayload: { orgId: '01a2273d-97a2-7000-9e62-918f72541c90', featureId: '01a2273d-97a2-7000-9e62-918f72541c94' },
    maxAttempts: FLAGS_SETTLED_ATTEMPTS,
    async handler(payload) {
      const { orgId, featureId } = payload as { orgId: string; featureId: string }
      if (UUID.test(orgId) && UUID.test(featureId)) await settleInDesign(env(), orgId, featureId)
    },
  })
}
