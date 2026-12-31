/**
 * DPH-1: a finished change puts its requirements on the page of its feature, as its requirements document has them: with
 * the story, every criterion and the numbers of these, not as a line that an agent made of them
 * (`@nexgile/spec-model/change-requirements` says which and where).
 *
 * - Each of them is a suggestion of its own on the feature that a person accepts or rejects, in the name of whoever finished
 *   the change and with the change named as where it comes from (`sourceRef.finishedSpecId`, `.requirements`). A page without
 *   a section for requirements gets one suggestion with the section and all of them. No AI model is asked.
 * - It can run any number of times. A requirement that waits, was accepted or was rejected with the words that the change has
 *   now is left alone. One whose words changed since takes the place of the one that still waits, with the same number; of one
 *   that was accepted only what is new or said anew comes.
 * - A change for several features puts each requirement into one of them (`featureOfEach`). Where only the words speak for
 *   it, the suggestion says that it was a guess (`unsure`).
 * - A change in another language than its feature is left to the agent, which translates it.
 * - Once the text of the feature has them, the criteria are linked with those of the change (`linkBroughtRequirements`,
 *   brought-rules.ts), so the connection map leads from one to the other.
 *
 * Switch: `specs.full_depth`, asked by the callers (feature-updates.ts, agent-jobs/kinds/feature-update.ts).
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { SuggestionSourceRef } from '@nexgile/platform-client'
import { additionsOf, featureOfEach, requirementsOfChange, sayingsOf, withAdditions, type Addition, type AdditionInput, type OwnRequirement } from '@nexgile/spec-model/change-requirements'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { ruleIdsOf } from '@nexgile/spec-model/feature-rule-ids'
import { requirementBlocksOf, type RuleChangeAction } from '@nexgile/spec-model/feature-rules'
import { writingLanguageOf } from '@nexgile/spec-model/writing-language'
import { ApiError } from '../http/errors.ts'
import type { Logger } from '../observability/logger.ts'
import { blockKey, planSuggestions, placeHunk, splitInsertion, splitReplacement, textBlocks, type SuggestionPlan } from './agent-jobs/block-diff.ts'
import { IS_ITS_RETIREMENT } from './retirement/store.ts'
import { allocateRuleIds } from './rule-ids.ts'
import { createBlockSuggestion, withdrawSuggestion, type SuggestionActor, type SuggestionsEnv } from './suggestions.ts'
import { projectWritingStandard } from './templates.ts'

export interface FinishedRequirementsEnv {
  db: Db
  logger: Logger
  suggestions: SuggestionsEnv
}

type Brought = NonNullable<SuggestionSourceRef['requirements']>[number]

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
/** Says whether the change still says the same of a requirement. */
const digestOf = (own: OwnRequirement): string => sha256Hex(own.lines.join('\n').replace(/\s+/g, ' ').trim()).slice(0, 16)

interface ChangedPage {
  id: string
  title: string
  markdown: string
  lock: string
}

/** The features a change is for, in the order they were added to it; not one that the change retires. */
async function pagesOf(tx: OrgTx, specId: string): Promise<ChangedPage[]> {
  return tx.named('specs.finished_requirements.features')<ChangedPage>`
    select d.id, d.title, d.markdown, d.lock from spec_feature_links l
    join spec_documents d on d.org_id = l.org_id and d.id = l.document_id and d.kind = 'feature' and d.deleted_at is null and d.retired_at is null
    where l.org_id = ${tx.orgId} and l.spec_id = ${specId} and not ${IS_ITS_RETIREMENT(tx, tx.fragment`l.document_id`, specId)}
    order by l.created_at, l.document_id`
}

interface EarlierSuggestion {
  id: string
  documentId: string
  status: 'pending' | 'accepted' | 'rejected' | 'outdated' | 'withdrawn'
  authorUserId: string | null
  afterText: string
  requirements: Brought[]
}

/** What the change suggested on these features before, oldest first. */
async function earlierOf(tx: OrgTx, specId: string, pages: readonly ChangedPage[]): Promise<EarlierSuggestion[]> {
  return tx.named('specs.finished_requirements.earlier')<EarlierSuggestion>`
    select id, document_id as "documentId", status, author_user_id as "authorUserId", after_text as "afterText", source_ref->'requirements' as requirements
    from spec_suggestions
    where org_id = ${tx.orgId} and document_id = any(${`{${pages.map((p) => p.id).join(',')}}`}::uuid[]) and source_key = ${sourceKey(specId)}
    order by created_at, id`
}
const sourceRef = (specId: string) => `spec:${specId}`
const sourceKey = (specId: string) => `automation:${sourceRef(specId)}`

interface Links {
  criterionId: string
  action: RuleChangeAction
  ref: string | null
  documentId: string
}

interface Given {
  specId: string
  projectId: string
  pages: ChangedPage[]
  earlier: EarlierSuggestion[]
  links: Links[]
  /** The requirements of the change, and the feature of each. */
  requirements: OwnRequirement[]
  where: Map<string, { feature: string; sure: boolean }>
  /** The features that are in the language of the change. A page in another one is the agent's to write. */
  sameLanguage: Set<string>
}

/** Of a suggestion that waits, was accepted or rejected, somebody has seen it. */
const isSeen = (s: EarlierSuggestion) => s.status === 'pending' || s.status === 'accepted' || s.status === 'rejected'

async function readChange(tx: OrgTx, specId: string): Promise<Given | null> {
  const [spec] = await tx.named('specs.finished_requirements.spec')<{ projectId: string; markdown: string }>`
    select s.project_id as "projectId", d.markdown from specs s
    join spec_documents d on d.org_id = s.org_id and d.spec_id = s.id and d.kind = 'requirements' and d.deleted_at is null
    where s.org_id = ${tx.orgId} and s.id = ${specId} and s.deleted_at is null`
  if (!spec) return null
  const requirements = requirementsOfChange(spec.markdown)
  if (requirements.length === 0) return null
  const pages = await pagesOf(tx, specId)
  if (pages.length === 0) return null
  const { language } = await projectWritingStandard(tx, spec.projectId)
  const own = writingLanguageOf({ kind: 'requirements', markdown: spec.markdown }, [], language)
  const sameLanguage = new Set(pages.filter((p) => writingLanguageOf({ kind: 'feature', markdown: p.markdown }, [{ kind: 'requirements', markdown: spec.markdown }], language) === own).map((p) => p.id))
  const earlier = await earlierOf(tx, specId, pages)
  const links = await tx.named('specs.finished_requirements.links')<Links>`
    select c.criterion_id as "criterionId", c.action, r.ref, r.document_id as "documentId" from spec_rule_changes c join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id
    where c.org_id = ${tx.orgId} and c.spec_id = ${specId} and c.status = 'active' and c.criterion_gone_at is null`
  const where = featureOfEach(
    requirements,
    pages.map((p) => ({
      id: p.id,
      title: p.title,
      markdown: p.markdown,
      brought: new Set(earlier.flatMap((s) => (s.documentId === p.id && isSeen(s) ? s.requirements.map((r) => r.id) : []))),
      linked: new Set(links.flatMap((l) => (l.documentId === p.id ? [l.criterionId] : []))),
    })),
  )
  return { specId, projectId: spec.projectId, pages, earlier, links, requirements, where, sameLanguage }
}

/** What the agent is told: the titles of the requirements that come to a feature by themselves, and of those that go to another one. Null when it writes the page itself. */
export async function requirementsAdded(tx: OrgTx, specId: string, documentId: string): Promise<{ here: string[]; elsewhere: Array<{ title: string; feature: string }> } | null> {
  const change = await readChange(tx, specId)
  if (!change?.sameLanguage.has(documentId)) return null
  const titleOf = (r: OwnRequirement) => r.title || r.id
  const titles = new Map(change.pages.map((p) => [p.id, p.title]))
  return {
    here: change.requirements.filter((r) => change.where.get(r.id)!.feature === documentId).map(titleOf),
    elsewhere: change.requirements.flatMap((r) => (change.where.get(r.id)!.feature === documentId ? [] : [{ title: titleOf(r), feature: titles.get(change.where.get(r.id)!.feature)! }])),
  }
}

/** Numbers of requirements that others of the project have or had: another page, a rule that is gone, a change that waits elsewhere. */
export async function numbersTaken(tx: OrgTx, projectId: string, documentId: string, specId: string, ids: readonly string[], opts: { /** Numbers that this page had and may have again (one-page/join.ts). */ free?: ReadonlySet<string> } = {}): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const asked = { ids: [...ids], free: [...(opts.free ?? [])] }
  const rows = await tx.named('specs.finished_requirements.numbers_taken')<{ ref: string }>`
    select distinct upper(r.ref) as ref from feature_rules r
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and upper(r.ref) in (select jsonb_array_elements_text(${asked}::jsonb->'ids')) and (r.document_id <> ${documentId} or (r.gone_at is not null and upper(r.ref) not in (select jsonb_array_elements_text(${asked}::jsonb->'free'))))
    union
    select x->>'ref' from spec_suggestions g cross join lateral jsonb_array_elements(g.source_ref->'requirements') x
    where g.org_id = ${tx.orgId} and g.project_id = ${projectId} and g.status in ('pending', 'accepted') and g.source = 'automation' and g.source_ref ? 'finishedSpecId'
      and g.source_ref->>'finishedSpecId' <> ${specId} and x->>'ref' in (select jsonb_array_elements_text(${asked}::jsonb->'ids'))`
  return new Set(rows.map((r) => r.ref))
}

interface Planned {
  id: string
  /** Of a requirement of the page that gets more, or of new ones. */
  plan: SuggestionPlan
  requirements: Brought[]
}

interface Work {
  /** Suggestions that wait and say something the change does not say any more. */
  stale: EarlierSuggestion[]
  /** What waits there from finished changes. */
  waiting: string[]
  planned: Planned[]
}

/** The same id for the same suggestion, also when two processes make it at once. */
function idOf(...parts: ReadonlyArray<string | number>): string {
  const h = sha256Hex(parts.join('\n'))
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** One place of the page where blocks go, and what goes for them. */
function planOfNew(page: string, reply: string): SuggestionPlan {
  const base = textBlocks(page, 'feature')
  const blocks = textBlocks(reply, 'feature')
  const keys = [base.map(blockKey), blocks.map(blockKey)] as const
  let from = 0
  while (from < base.length && from < blocks.length && keys[0][from] === keys[1][from]) from++
  let end = 0
  while (end < base.length - from && end < blocks.length - from && keys[0][base.length - 1 - end] === keys[1][blocks.length - 1 - end]) end++
  const hunk = { baseFrom: from, baseTo: base.length - end, replyFrom: from, replyTo: blocks.length - end }
  const suggestions = splitReplacement(hunk, base, blocks)
    .flatMap((h) => splitInsertion(h, blocks))
    .map((h) => ({ hunk: h, markdown: `${blocks.slice(h.replyFrom, h.replyTo).join('').trimEnd()}\n` }))
  return { suggestions, skipped: 0, baseKeys: keys[0] }
}

/** What there is to suggest on the page of a feature, and the numbers that its new requirements get. */
async function plannedFor(tx: OrgTx, specId: string, documentId: string): Promise<Work | null> {
  const change = await readChange(tx, specId)
  const page = change?.pages.find((p) => p.id === documentId)
  if (!change || !page || page.lock === 'approved' || !change.sameLanguage.has(documentId)) return null
  const earlier = change.earlier.filter((s) => s.documentId === documentId)
  const digests = new Map(change.requirements.map((r) => [r.id, digestOf(r)]))
  const stale = earlier.filter((s) => s.status === 'pending' && s.requirements.some((r) => digests.get(r.id) !== r.digest))
  const settled = new Set(earlier.flatMap((s) => (isSeen(s) && !stale.includes(s) ? s.requirements.filter((r) => digests.get(r.id) === r.digest).map((r) => r.id) : [])))
  const own = change.requirements.filter((r) => change.where.get(r.id)?.feature === documentId && !settled.has(r.id))
  const work: Work = { stale, waiting: [], planned: [] }
  if (own.length === 0) return work
  // also those of other changes: what is suggested later stands below them
  const waiting = await tx.named('specs.finished_requirements.waiting')<{ id: string }>`
    select id from spec_suggestions where org_id = ${tx.orgId} and document_id = ${documentId} and status = 'pending' and source = 'automation' and source_ref ? 'finishedSpecId'`
  work.waiting = waiting.map((s) => s.id)

  const given = await tx.named('specs.finished_requirements.criteria_given')<{ ref: string }>`
    select distinct upper(ref) as ref from feature_rules where org_id = ${tx.orgId} and document_id = ${documentId} and kind = 'criterion' and ref is not null`
  const input: AdditionInput = {
    page: page.markdown,
    requirements: own,
    links: change.links.map((l) => ({ ...l, ref: l.documentId === documentId ? l.ref : null })),
    brought: new Map(earlier.flatMap((s) => s.requirements.map((r) => [r.id, r.ref] as const))),
    said: sayingsOf(earlier.filter((s) => s.status === 'accepted').flatMap((s) => s.afterText.split('\n'))),
    taken: await numbersTaken(tx, change.projectId, documentId, specId, own.map((r) => r.id.toUpperCase())),
    given: new Set(given.map((r) => r.ref)),
  }
  const additions = additionsOf(input)
  const fresh = additions.filter((a) => a.to === null)
  const without = fresh.filter((a) => a.keeps === null)
  const ids = await allocateRuleIds(tx, { projectId: change.projectId, documentId, title: page.title }, [...ruleIdsOf(page.markdown), ...requirementBlocksOf(page.markdown).flatMap((b) => b.ref ?? [])], without.length)
  const refs = new Map(fresh.flatMap((a) => (a.keeps ? [[a.requirement, a.keeps] as const] : [])))
  without.forEach((a, i) => refs.set(a.requirement, ids[i]!))
  const { language } = await projectWritingStandard(tx, change.projectId)
  const written = writingLanguageOf({ kind: 'feature', markdown: page.markdown }, [], language)
  const said = (list: readonly Addition[]) =>
    list.map((a): Brought => ({ id: a.requirement.slice(0, 40), ref: a.to ?? refs.get(a.requirement)!, digest: digests.get(a.requirement)!, ...(change.where.get(a.requirement)!.sure ? {} : { unsure: true as const }) }))
  const add = (plan: SuggestionPlan, of: (markdown: string) => readonly Addition[]) => {
    for (const suggestion of plan.suggestions) {
      const requirements = said(of(suggestion.markdown))
      if (requirements.length > 0) work.planned.push({ id: idOf(specId, documentId, requirements[0]!.id, earlier.length, work.planned.length), plan: { ...plan, suggestions: [suggestion] }, requirements })
    }
  }
  const withThese = (list: readonly Addition[], language: SpecLanguage) => withAdditions(page.markdown, own, list, refs, language)
  for (const a of additions) if (a.to !== null) add(planSuggestions({ base: page.markdown, reply: withThese([a], written), kind: 'feature' }), () => [a])
  if (fresh.length > 0) {
    add(planOfNew(page.markdown, withThese(fresh, written)), (markdown) => {
      const here = new Set(requirementBlocksOf(/^##(?!#)/m.test(markdown) ? markdown : `## Requirements\n\n${markdown}`).map((b) => b.ref))
      return fresh.filter((a) => here.has(refs.get(a.requirement)!))
    })
  }
  return work
}

export interface FinishedRequirements {
  /** Requirements that were suggested now. */
  made: number
  /** Why the rest was not: the code of the refusal. */
  stopped?: string
}

/** Refusals of a document that a later attempt does not change by itself. */
const STAYS = new Set(['limit_reached', 'suggestions_paused', 'not_found', 'forbidden', 'phase_approved', 'feature_disabled'])

/** Suggests the requirements of a change on the page of one of its features, as `userId`. */
export async function suggestFinishedRequirements(env: FinishedRequirementsEnv, orgId: string, input: { specId: string; documentId: string; userId: string }): Promise<FinishedRequirements> {
  const { specId, documentId, userId } = input
  const work = await env.db.withOrg(orgId, (tx) => plannedFor(tx, specId, documentId), { userId, name: 'specs.finished_requirements.plan' })
  if (!work) return { made: 0 }
  const actor = (requirements?: Brought[]): SuggestionActor => ({ userId, source: 'automation', sourceRef: sourceRef(specId), sourceDetails: { finishedSpecId: specId, ...(requirements ? { requirements } : {}) } })
  for (const old of work.stale) {
    if (old.authorUserId === null) continue
    await withdrawSuggestion(env.suggestions, { ...actor(), userId: old.authorUserId }, orgId, old.id).catch((err: unknown) => {
      // somebody decided it in this moment
      if (!(err instanceof ApiError && ['already_decided', 'suggestion_outdated', 'not_found'].includes(err.code))) throw err
    })
  }
  const own = new Set(work.waiting)
  const out: FinishedRequirements = { made: 0 }
  for (const { id, plan, requirements } of work.planned) {
    const { hunk, markdown } = plan.suggestions[0]!
    try {
      const made = await createBlockSuggestion(env.suggestions, actor(requirements), orgId, documentId, {
        id,
        place: (doc) => {
          const at = placeHunk(doc, plan.baseKeys, hunk, own)
          return at && { ...at, markdown }
        },
      })
      own.add(id)
      if ('row' in made) out.made += requirements.length
      else out.stopped ??= `text_${made.skipped}`
    } catch (err) {
      if (!(err instanceof ApiError) || !STAYS.has(err.code)) throw err
      out.stopped = err.code
      break
    }
  }
  if (work.planned.length > 0 || work.stale.length > 0) {
    env.logger.info('The requirements of a finished change were suggested on its feature', {
      event: 'specs.finished_requirements.suggested',
      org_id: orgId,
      spec_id: specId,
      document_id: documentId,
      requirements: out.made,
      withdrawn: work.stale.length,
      ...(out.stopped ? { reason: out.stopped } : {}),
    })
  }
  return out
}
