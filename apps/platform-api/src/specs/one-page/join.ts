/**
 * DPH-7: joining a feature with its second page (docs/specs/features.md#one-page-for-each-feature). A project from before a feature had one page
 * has pairs (pairs.ts): a feature, and a spec of the same name that holds its requirements. When a person joins the two, the text of the spec
 * goes to the page of the feature (`@nexgile/spec-model/feature-pair`), and everything that belongs to it goes along (join-moves.ts). The spec is
 * put away as a deleted one is, its old address leads to the feature, and for 30 days one press puts everything back.
 *
 * Three steps, each of which can be the last one before the program stops; whoever presses again goes on with the same join (`feature_joins`):
 *
 * 1. the row is made, with state `writing`. One row for a spec and for a feature, so two people who press at once go on with the same one.
 * 2. the text is written into the live page as one change, after a version of the page as it was. The numbers that the platform gives, and
 *    where each requirement will stand, are written down before the text is: a second try gives no other numbers and writes nothing twice.
 * 3. in one transaction: the spec must still say what was written, everything moves, and the spec is put away. What somebody typed into it in
 *    the meantime is written first (step 2 once more).
 *
 * Taking back is the way round: everything that moved goes back in one transaction (`taking_back`), then the page gets its text of before,
 * after a version of the text that it had. So nothing that was written since then is lost, and it is said before the press.
 *
 * A person joins; no agent and no automation does. Nobody's approval goes along: the page is a draft until somebody approves it.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { pairedPage, planPair, quoteThere, type PlaceNow } from '@nexgile/spec-model/feature-pair'
import { ruleIdsOf } from '@nexgile/spec-model/feature-rule-ids'
import { requirementBlocksOf } from '@nexgile/spec-model/feature-rules'
import { writingLanguageOf } from '@nexgile/spec-model/writing-language'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { applyServerChange, notifyRightsChanged, ServerChangeStoredError, writeDocumentVersion, type DocumentMaterialized } from '../collab/index.ts'
import { runMaterializedHandlers } from '../collab/materialize.ts'
import { reconcileOrphans, type CommentsEnv } from '../comments.ts'
import { catchUpFacts } from '../document-facts.ts'
import { followDeletedDocuments } from '../demands/link-rows.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { numbersTaken } from '../finished-requirements.ts'
import { createProjectDoc, deleteProjectDoc, lockProject } from '../project-docs.ts'
import { projectWritingStandard } from '../templates.ts'
import { allocateRuleIds } from '../rule-ids.ts'
import { SPECS_RETENTION_DAYS, touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { freeDesignName } from '../feature-designs/updates.ts'
import { enqueueReconcile } from '../work-items/queue.ts'
import { headingsThere, moveBack, moveDocument, moveSpec, moveTalk, moveTests, searchFollows } from './join-moves.ts'
import { whyNot } from './join-reasons.ts'
import { pairsOf } from './pairs.ts'

export interface JoinEnv {
  db: Db
  specs: SpecsContext
  comments: CommentsEnv
  maxDocumentBytes: number
  logger: Logger
  /** Tests give their own, to stop between two steps. */
  after?: (step: 'begun' | 'written' | 'moved' | 'moved_back') => Promise<void>
}

/** The names of the versions that joining and taking back leave in the history of the page. */
export const BEFORE_JOIN_NAME = 'Before it was joined with its second page'
export const BEFORE_BACK_NAME = 'Before joining was taken back'
/** The last text of the second page, in the history of the page that it went to. */
export const SECOND_PAGE_NAME = 'The second page, when it was joined'

/** How often the text is written again because somebody types into the spec. */
const TRIES = 5

export interface JoinRow {
  id: string
  projectId: string
  featureId: string
  specId: string | null
  state: 'writing' | 'joined' | 'taking_back' | 'taken_back'
  ids: Record<string, PlaceNow>
  numbers: Record<string, string>
  beforeVersionId: string | null
  designId: string | null
  joinedAt: Date | null
}

const JOIN = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`id, project_id as "projectId", feature_id as "featureId", spec_id as "specId", state, ids, numbers, before_version_id as "beforeVersionId", design_id as "designId", joined_at as "joinedAt"`

const refused = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

/** The two are no pair (any more): joined by somebody else, renamed, deleted or finished in between. */
const notAPair = () => refused('not_a_pair', 'These two are not a feature and its second page any more. Look at the list again.')

interface SpecDoc {
  id: string
  kind: 'requirements' | 'design' | 'tasks'
  title: string
  isWritten: boolean
}

const as = (actor: SpecsChangeActor, name: string) => ({ userId: actor.userId, name, privateAreas: 'platform' as const })

/** The join of this pair, made when there is none; refused with the reason when the two cannot be joined now. */
async function begin(tx: OrgTx, projectId: string, featureId: string, specId: string): Promise<JoinRow> {
  await lockProject(tx, projectId)
  const [open] = await tx.named('specs.one_page.join.open')<JoinRow>`
    select ${JOIN(tx)} from feature_joins where org_id = ${tx.orgId} and project_id = ${projectId} and feature_id = ${featureId} and spec_id = ${specId} and state <> 'taken_back' for update`
  if (open?.state === 'joined') return open
  if (open?.state === 'taking_back') throw refused('taking_back', 'Joining these two is being taken back. Finish that first.')
  // a join that was begun goes on under any name; a new one needs a pair
  const pair = open ? undefined : (await pairsOf(tx, projectId)).find((p) => p.featureId === featureId && p.specId === specId)
  if (!open && !pair) throw notAPair()
  for (const d of await documentsOfSpec(tx, specId)) await catchUpFacts(tx, { documentId: d.id })
  const [why] = await whyNot(tx, projectId, [{ featureId, specId }])
  if (!why || why.reasons.length > 0) throw refused(why?.reasons[0]?.reason ?? 'not_a_pair', 'These two cannot be joined now.', { reasons: why?.reasons ?? [] })
  if (open) return open
  const [made] = await tx.named('specs.one_page.join.begin')<JoinRow>`
    insert into feature_joins (id, org_id, project_id, feature_id, spec_id, spec_slug, spec_title, numbers)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${projectId}, ${featureId}, ${specId}, ${pair!.specSlug}, ${pair!.specTitle},
      -- the two were joined once, and it was taken back: the requirements get the numbers that they had
      coalesce((select o.numbers from feature_joins o where o.org_id = ${tx.orgId} and o.feature_id = ${featureId} and o.spec_id = ${specId} and o.state = 'taken_back' order by o.taken_back_at desc limit 1), '{}'::jsonb))
    returning ${JOIN(tx)}`
  return made!
}

async function documentsOfSpec(tx: OrgTx, specId: string): Promise<SpecDoc[]> {
  return tx.named('specs.one_page.join.spec_documents')<SpecDoc>`
    select id, kind, title, coalesce(is_written, true) as "isWritten" from spec_documents
    where org_id = ${tx.orgId} and spec_id = ${specId} and kind in ('requirements', 'design', 'tasks') and deleted_at is null order by created_at, id`
}

/** A change of a live text that is stored counts as made, also when its Markdown copy follows from another instance. */
async function change(...args: Parameters<typeof applyServerChange>): Promise<void> {
  try {
    await applyServerChange(...args)
  } catch (err) {
    if (!(err instanceof ServerChangeStoredError)) throw err
  }
}

const readJoin = async (tx: OrgTx, joinId: string, opts: { lock?: boolean } = {}): Promise<JoinRow | null> =>
  (opts.lock
    ? await tx.named('specs.one_page.join.lock')<JoinRow>`select ${JOIN(tx)} from feature_joins where org_id = ${tx.orgId} and id = ${joinId} for update`
    : await tx.named('specs.one_page.join.read')<JoinRow>`select ${JOIN(tx)} from feature_joins where org_id = ${tx.orgId} and id = ${joinId}`)[0] ?? null

const textOf = async (tx: OrgTx, documentId: string): Promise<{ markdown: string; title: string; lock: string } | null> =>
  (await tx.named('specs.one_page.join.text')<{ markdown: string; title: string; lock: string }>`
    select markdown, title, lock from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null and retired_at is null`)[0] ?? null

/** The numbers that the requirements of the spec had on the page, when the two were joined before and it was taken back. */
async function numbersOfBefore(tx: OrgTx, featureId: string, specId: string): Promise<Set<string>> {
  const rows = await tx.named('specs.one_page.join.numbers_of_before')<{ id: string }>`
    select distinct upper(v.value ->> 'id') as id from feature_joins j cross join lateral jsonb_each(j.ids) as v(key, value)
    where j.org_id = ${tx.orgId} and j.feature_id = ${featureId} and j.spec_id = ${specId} and j.state = 'taken_back'`
  return new Set(rows.map((r) => r.id))
}

/** Step 2: the page says what the spec says. Answers with the text of the spec that was written; null when somebody else has finished the join. */
async function write(env: JoinEnv, orgId: string, actor: SpecsChangeActor, join: JoinRow, requirementsId: string): Promise<string | null> {
  // what somebody types there now is in the copy that is read below
  await change(orgId, requirementsId, { kind: 'system', ref: 'feature_join' }, () => {})
  let input: { requirements: string; ids: Record<string, PlaceNow>; numbers: Record<string, string>; taken: ReadonlySet<string>; given: ReadonlySet<string>; language: SpecLanguage } | null = null
  let isDone = false
  class Done extends Error {}
  const paired = (page: string, of: NonNullable<typeof input>) => {
    const begun = Object.keys(of.ids).length > 0
    const plan = planPair({ page, requirements: of.requirements, taken: of.taken, given: of.given, ...(begun ? { ids: of.ids } : {}) })
    return { plan, make: (numbers: Readonly<Record<string, string>>) => pairedPage(plan, plan.fresh.map((id) => numbers[id]!), of.language) }
  }
  try {
    await change(
      orgId,
      join.featureId,
      { kind: 'system', actorUserId: actor.userId, ref: 'feature_join' },
      ({ doc, adapter, kind }) => {
        const page = adapter.toMarkdown(doc, kind)
        const { markdown } = paired(page, input!).make(input!.numbers)
        if (markdown.trim() !== page.trim()) adapter.applyMarkdown(doc, markdown, kind, 'restore')
      },
      {
        before: () =>
          env.db.withOrg(
            orgId,
            async (tx) => {
              const now = await readJoin(tx, join.id, { lock: true })
              if (now?.state !== 'writing') {
                isDone = true
                throw new Done()
              }
              const [page, spec] = [await textOf(tx, join.featureId), await textOf(tx, requirementsId)]
              if (!page || !spec) throw notAPair()
              if (page.lock === 'approved') throw refused('page_approved', 'The page of the feature is approved.')
              const own = requirementBlocksOf(spec.markdown).flatMap((b) => b.ref ?? [])
              const given = await tx.named('specs.one_page.join.criteria_given')<{ ref: string }>`
                select distinct upper(ref) as ref from feature_rules where org_id = ${tx.orgId} and document_id = ${join.featureId} and kind = 'criterion' and ref is not null`
              const { language } = await projectWritingStandard(tx, join.projectId)
              const free = await numbersOfBefore(tx, join.featureId, join.specId!)
              const of = {
                requirements: spec.markdown,
                ids: now.ids,
                numbers: now.numbers,
                taken: await numbersTaken(tx, join.projectId, join.featureId, join.specId!, own.map((ref) => ref.toUpperCase()), { free }),
                given: new Set(given.flatMap((r) => (free.has(r.ref) ? [] : [r.ref]))),
                language: writingLanguageOf({ kind: 'feature', markdown: page.markdown }, [{ kind: 'requirements', markdown: spec.markdown }], language),
              }
              const { plan, make } = paired(page.markdown, of)
              const without = plan.fresh.filter((id) => !of.numbers[id])
              const ids = await allocateRuleIds(tx, { projectId: join.projectId, documentId: join.featureId, title: page.title }, [...ruleIdsOf(page.markdown), ...requirementBlocksOf(page.markdown).flatMap((b) => b.ref ?? [])], without.length)
              of.numbers = { ...of.numbers, ...Object.fromEntries(without.map((id, i) => [id, ids[i]!])) }
              const before = now.beforeVersionId ?? (await writeDocumentVersion(tx, join.featureId, { kind: 'auto', name: BEFORE_JOIN_NAME, createdBy: actor.userId }, { ...env.specs, maxDocumentBytes: env.maxDocumentBytes })).versionId
              await tx.named('specs.one_page.join.planned')`
                update feature_joins set numbers = ${of.numbers}::jsonb, ids = ${make(of.numbers).ids}::jsonb, before_version_id = ${before} where org_id = ${tx.orgId} and id = ${join.id}`
              input = of
            },
            as(actor, 'specs.one_page.join.plan'),
          ),
      },
    )
  } catch (err) {
    if (err instanceof Done) return null
    throw err
  }
  return isDone ? null : input!.requirements
}

/** Step 3. False when the spec says something else than what was written. */
async function move(env: JoinEnv, orgId: string, actor: SpecsChangeActor, joinId: string, written: string, tell: DocumentMaterialized[]): Promise<boolean> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const join = await readJoin(tx, joinId)
      if (!join) throw notAPair()
      await lockProject(tx, join.projectId)
      const now = await readJoin(tx, joinId, { lock: true })
      if (now?.state !== 'writing') return true
      const at = new Date(env.specs.now())
      const versions = { ...env.specs, maxDocumentBytes: env.maxDocumentBytes }
      // the locked and stored text of each, with what somebody typed until now; nothing more is stored there from here on
      for (const d of await documentsOfSpec(tx, now.specId!)) {
        const v = await writeDocumentVersion(tx, d.id, { kind: 'auto', ...(d.kind === 'requirements' ? { name: SECOND_PAGE_NAME } : {}), createdBy: actor.userId }, versions)
        if (v.materialized) tell.push(v.materialized)
        if (d.kind === 'requirements' && (await textOf(tx, d.id))?.markdown !== written) throw new Changed()
        await catchUpFacts(tx, { documentId: d.id })
      }
      const documents = await documentsOfSpec(tx, now.specId!)
      const [why] = await whyNot(tx, now.projectId, [{ featureId: now.featureId, specId: now.specId! }])
      if (!why || why.reasons.length > 0) throw refused(why?.reasons[0]?.reason ?? 'not_a_pair', 'These two cannot be joined now.', { reasons: why?.reasons ?? [] })
      const moving = { joinId, projectId: now.projectId }
      const page = await writeDocumentVersion(tx, now.featureId, { kind: 'auto', createdBy: actor.userId }, versions)
      if (page.materialized) tell.push(page.materialized)
      await syncFeatureRules(tx, now.featureId, at, { force: true })
      let designId: string | null = null
      for (const d of documents) {
        if (d.kind === 'requirements') await moveDocument(tx, { ...moving, from: d.id, to: now.featureId, ids: now.ids, headings: headingsThere(written, (await textOf(tx, now.featureId))!.markdown, now.ids) })
        else if (d.kind === 'design' && d.isWritten) {
          const [feature] = await tx.named('specs.one_page.join.feature')<{ name: string; title: string }>`select name, title from spec_documents where org_id = ${tx.orgId} and id = ${now.featureId}`
          const { markdown } = (await textOf(tx, d.id))!
          const design = await createProjectDoc(tx, env.specs, actor, now.projectId, { kind: 'system_design', scope: 'feature', featureId: now.featureId, name: await freeDesignName(tx, now.projectId, feature!.name), title: feature!.title, compose: () => markdown })
          designId = design.id
          await moveDocument(tx, { ...moving, from: d.id, to: designId, ids: {} })
        } else await moveTalk(tx, { ...moving, from: d.id, to: now.featureId, ids: {} })
      }
      const spec = { ...moving, from: now.specId!, to: now.featureId, ids: now.ids }
      await moveSpec(tx, spec, actor.userId, at)
      await moveTests(tx, spec, actor.userId, at)
      await searchFollows(tx, joinId)
      await followQuotes(tx, joinId, now.featureId, now.ids)
      // the texts too: what is typed there in this moment is refused, and stays with whoever typed it
      await tx.named('specs.one_page.join.put_away')`update spec_documents set deleted_at = ${at} where org_id = ${tx.orgId} and spec_id = ${now.specId} and deleted_at is null`
      await tx.named('specs.one_page.join.put_spec_away')`update specs set deleted_at = ${at}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${now.specId}`
      await tx.named('specs.one_page.join.joined')`
        update feature_joins set state = 'joined', joined_by = ${actor.userId}::uuid, joined_at = ${at}, design_id = ${designId}::uuid where org_id = ${tx.orgId} and id = ${joinId}`
      await recordSpecsEvent(tx, env.specs, {
        projectId: now.projectId,
        verb: 'specs.feature.joined',
        objectType: 'spec_document',
        objectId: now.featureId,
        documentId: now.featureId,
        ...eventActor(actor),
        data: { project_id: now.projectId, spec_id: now.specId! },
        meta: actor.meta,
      })
      await notifyRightsChanged(tx, now.projectId)
      await touchProject(tx, now.projectId, at)
      return true
    },
    as(actor, 'specs.one_page.join.move'),
  ).catch((err: unknown) => {
    if (err instanceof Changed) return false
    throw err
  })
}

/** Somebody typed into the spec after its text was written into the page. */
class Changed extends Error {}

/** The words of a comment name the requirement by the number that it has on the page. */
async function followQuotes(tx: OrgTx, joinId: string, documentId: string, ids: Readonly<Record<string, PlaceNow>>, isBack = false): Promise<void> {
  if (!Object.values(ids).some((now) => now.was !== undefined)) return
  const threads = await tx.named('specs.one_page.join.quotes')<{ id: string; quote: { exact: string; prefix?: string; suffix?: string } }>`
    select t.id, t.anchor->'quote' as quote from spec_comment_threads t join feature_join_rows l on l.org_id = t.org_id and l.join_id = ${joinId} and l.place = 'spec_comment_threads' and l.row_id = t.id
    where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and t.anchor->>'type' = 'range' and jsonb_typeof(t.anchor->'quote') = 'object'`
  const changed = threads.flatMap(({ id, quote }) => {
    const next = Object.fromEntries(Object.entries(quote).map(([key, words]) => [key, typeof words === 'string' ? quoteThere(words, ids, isBack) : words]))
    return JSON.stringify(next) === JSON.stringify(quote) ? [] : [{ id, quote: next }]
  })
  if (changed.length === 0) return
  await tx.named('specs.one_page.join.follow_quotes')`
    update spec_comment_threads t set anchor = t.anchor || jsonb_build_object('quote', r.quote)
    from jsonb_to_recordset((${{ v: changed }}::jsonb) -> 'v') as r(id uuid, quote jsonb) where t.org_id = ${tx.orgId} and t.id = r.id`
}

/** The comments that moved stand at their words again, and whoever reads the page in another window sees them there. */
async function placeComments(env: JoinEnv, orgId: string, documentIds: ReadonlyArray<{ documentId: string; specId: string | null }>): Promise<void> {
  for (const of of documentIds) {
    await reconcileOrphans(env.comments, { orgId, ...of }).catch((err: unknown) =>
      env.logger.warn('Comments of a joined page were not placed', { event: 'specs.one_page.join.comments_failed', document_id: of.documentId, err }),
    )
  }
}

export interface Joined {
  joinId: string
  featureId: string
  /** False: somebody else had joined the two already. */
  isNew: boolean
}

/** Joins a feature with its second page, or goes on with a join that stopped in the middle. */
export async function joinPair(env: JoinEnv, orgId: string, actor: SpecsChangeActor, of: { projectId: string; featureId: string; specId: string }): Promise<Joined> {
  // on the caller's own rights: whoever may read one of the two only is not told of the other
  const seen = await env.db.withOrg(orgId, (tx) => tx.named('specs.one_page.join.seen')`
    select 1 from spec_documents f join specs s on s.org_id = f.org_id and s.project_id = f.project_id and s.id = ${of.specId}
    where f.org_id = ${tx.orgId} and f.project_id = ${of.projectId} and f.id = ${of.featureId} and f.kind = 'feature'`, { userId: actor.userId, name: 'specs.one_page.join.seen' })
  if (seen.length === 0) throw new ApiError('not_found')
  const join = await env.db.withOrg(orgId, (tx) => begin(tx, of.projectId, of.featureId, of.specId), as(actor, 'specs.one_page.join.begin'))
  const answer = { joinId: join.id, featureId: join.featureId }
  if (join.state === 'joined') return { ...answer, isNew: false }
  await env.after?.('begun')
  const requirements = (await env.db.withOrg(orgId, (tx) => documentsOfSpec(tx, of.specId), as(actor, 'specs.one_page.join.documents'))).find((d) => d.kind === 'requirements')
  if (!requirements) throw notAPair()
  const tell: DocumentMaterialized[] = []
  for (let i = 0; ; i++) {
    const written = await write(env, orgId, actor, join, requirements.id)
    if (written === null) return { ...answer, isNew: false }
    await env.after?.('written')
    if (await move(env, orgId, actor, join.id, written, tell)) break
    if (i + 1 >= TRIES) throw refused('being_written', 'Somebody is writing in the second page. Try again when they are done.')
  }
  await env.after?.('moved')
  const after = await env.db.withOrg(orgId, (tx) => readJoin(tx, join.id), as(actor, 'specs.one_page.join.after'))
  await placeComments(env, orgId, [join.featureId, after?.designId].flatMap((documentId) => (documentId ? [{ documentId, specId: null }] : [])))
  await tellPages(env, orgId, tell)
  env.logger.info('A feature was joined with its second page', { event: 'specs.one_page.joined', document_id: join.featureId })
  return { ...answer, isNew: true }
}

/** What follows a new text of a page (its rules, facts, search), for texts that were written in a transaction of ours. */
async function tellPages(env: JoinEnv, orgId: string, pages: readonly DocumentMaterialized[]): Promise<void> {
  const live = await env.db.withOrg(orgId, (tx) => tx.named('specs.one_page.join.live')<{ id: string }>`select id from spec_documents where org_id = ${tx.orgId} and id = any(${`{${pages.map((p) => p.documentId).join(',')}}`}::uuid[]) and deleted_at is null`, { name: 'specs.one_page.join.live' })
  for (const page of pages) if (live.some((d) => d.id === page.documentId)) await runMaterializedHandlers(page, env.logger)
}

// ── taking it back ─────────────────────────────────────────────────────────

/** Until when a join can be taken back: as long as a deleted spec is kept. */
export const takeBackUntil = (joinedAt: Date): Date => new Date(joinedAt.getTime() + SPECS_RETENTION_DAYS * 86_400_000)

/** Puts everything back as it was before the join. A second press goes on, or finds it done. */
export async function takeJoinBack(env: JoinEnv, orgId: string, actor: SpecsChangeActor, projectId: string, joinId: string): Promise<{ featureId: string; specSlug: string; isNew: boolean }> {
  const seen = await env.db.withOrg(orgId, (tx) => tx.named('specs.one_page.join.seen_joined')`
    select 1 from feature_joins j join spec_documents f on f.org_id = j.org_id and f.id = j.feature_id where j.org_id = ${tx.orgId} and j.project_id = ${projectId} and j.id = ${joinId}`, { userId: actor.userId, name: 'specs.one_page.join.seen_joined' })
  if (seen.length === 0) throw new ApiError('not_found')
  const at = new Date(env.specs.now())
  const { join, specSlug, documents } = await env.db.withOrg(
    orgId,
    async (tx) => {
      await lockProject(tx, projectId)
      const join = await readJoin(tx, joinId, { lock: true })
      if (!join || join.projectId !== projectId) throw new ApiError('not_found')
      const [{ slug: specSlug }] = (await tx.named('specs.one_page.join.slug')<{ slug: string }>`select spec_slug as slug from feature_joins where org_id = ${tx.orgId} and id = ${joinId}`) as [{ slug: string }]
      if (join.state === 'taken_back') return { join, specSlug, documents: [] }
      if (!join.specId || (join.joinedAt && takeBackUntil(join.joinedAt).getTime() <= at.getTime())) throw refused('too_late', `Joining can be taken back for ${SPECS_RETENTION_DAYS} days.`)
      const page = await textOf(tx, join.featureId)
      if (!page) throw new ApiError('not_found')
      if (page.lock === 'approved') throw refused('page_approved', 'The page of the feature is approved. Take the approval back first.')
      const documents = await tx.named('specs.one_page.join.put_back_documents')<{ id: string }>`select id from spec_documents where org_id = ${tx.orgId} and spec_id = ${join.specId} order by id`
      const goBack = () => tx.named('specs.one_page.join.taking_back')`update feature_joins set state = 'taking_back', taken_back_by = ${actor.userId}::uuid where org_id = ${tx.orgId} and id = ${joinId}`
      if (join.state === 'taking_back') return { join, specSlug, documents }
      // it stopped in the middle: only the text of the page may have changed
      if (join.state === 'writing') {
        await goBack()
        return { join, specSlug, documents: [] }
      }
      const [taken] = await tx.named('specs.one_page.join.slug_taken')<{ title: string }>`
        select title from specs where org_id = ${tx.orgId} and project_id = ${projectId} and slug = ${specSlug} and deleted_at is null`
      if (taken) throw refused('slug_taken', 'A newer spec of the project has the name of the second page.', { slug: specSlug })
      await tx.named('specs.one_page.join.put_spec_back')`update specs set deleted_at = null, updated_at = ${at} where org_id = ${tx.orgId} and id = ${join.specId}`
      // what was deleted before the join stays deleted
      await tx.named('specs.one_page.join.put_back')`update spec_documents set deleted_at = null where org_id = ${tx.orgId} and spec_id = ${join.specId} and deleted_at = ${join.joinedAt}`
      await followQuotes(tx, joinId, join.featureId, join.ids, true)
      await moveBack(tx, joinId)
      if (join.designId) await deleteProjectDoc(tx, env.specs, actor, join.designId)
      await followDeletedDocuments(tx, env.specs, eventActor(actor), { specId: join.specId }, false)
      // what was done since then is ticked in its list of tasks
      await enqueueReconcile(tx, join.specId, { itemId: join.specId, version: Math.floor(at.getTime() / 1000) })
      await goBack()
      await recordSpecsEvent(tx, env.specs, {
        projectId,
        verb: 'specs.feature.join_taken_back',
        objectType: 'spec_document',
        objectId: join.featureId,
        documentId: join.featureId,
        specId: join.specId,
        ...eventActor(actor),
        data: { project_id: projectId, spec_id: join.specId },
        meta: actor.meta,
      })
      await notifyRightsChanged(tx, projectId)
      await touchProject(tx, projectId, at)
      return { join: { ...join, state: 'taking_back' as const }, specSlug, documents }
    },
    as(actor, 'specs.one_page.join.take_back'),
  )
  const answer = { featureId: join.featureId, specSlug }
  if (join.state === 'taken_back') return { ...answer, isNew: false }
  await env.after?.('moved_back')
  const before = await env.db.withOrg(
    orgId,
    async (tx) => (await tx.named('specs.one_page.join.before')<{ markdown: string }>`select markdown from spec_document_versions where org_id = ${tx.orgId} and id = ${join.beforeVersionId}`)[0]?.markdown,
    as(actor, 'specs.one_page.join.before'),
  )
  class Done extends Error {}
  try {
    await change(
      orgId,
      join.featureId,
      { kind: 'restore', actorUserId: actor.userId, ref: 'feature_join' },
      ({ doc, adapter, kind }) => {
        if (before !== undefined && adapter.toMarkdown(doc, kind) !== before) adapter.applyMarkdown(doc, before, kind, 'restore')
      },
      {
        before: () =>
          env.db.withOrg(
            orgId,
            async (tx) => {
              if ((await readJoin(tx, joinId, { lock: true }))?.state !== 'taking_back') throw new Done()
              await writeDocumentVersion(tx, join.featureId, { kind: 'auto', name: BEFORE_BACK_NAME, createdBy: actor.userId }, { ...env.specs, maxDocumentBytes: env.maxDocumentBytes })
            },
            as(actor, 'specs.one_page.join.before_back'),
          ),
      },
    )
  } catch (err) {
    if (!(err instanceof Done)) throw err
  }
  await env.db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('specs.one_page.join.taken_back')`update feature_joins set state = 'taken_back', taken_back_at = ${at} where org_id = ${tx.orgId} and id = ${joinId} and state = 'taking_back'`
      await syncFeatureRules(tx, join.featureId, at, { force: true })
    },
    as(actor, 'specs.one_page.join.finish_back'),
  )
  await placeComments(env, orgId, [...documents.map((d) => ({ documentId: d.id, specId: join.specId })), { documentId: join.featureId, specId: null }])
  env.logger.info('Joining a feature with its second page was taken back', { event: 'specs.one_page.taken_back', document_id: join.featureId })
  return { ...answer, isNew: true }
}
