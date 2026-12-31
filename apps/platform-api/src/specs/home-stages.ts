/**
 * The five numbers of a project's home (SHL-2): how much is written, agreed, done, tested and said. What each one counts is
 * said at `ProjectStages` of platform-client; the sentences for people are in docs/specs/getting-started.md.
 *
 * - One named query for each, in a transaction of the person: row-level security (`area_limit`) leaves out what somebody with a
 *   part of the project does not see, so a number never tells that something is hidden.
 * - No text is loaded. Whether a document is written and which criteria it has are facts of it (document-facts.ts); when one is
 *   behind its text, the facts are caught up and the numbers are read once more.
 * - Each number stands on its own: one that fails is `failed`, and the others are there (a savepoint for each).
 * - The list behind a number (`specs.projects.stage`) reads the same rows as the number, so they cannot differ.
 */
import type { Db, OrgTx, SqlFragment } from '@nexgile/db'
import { PROJECT_HOME_LIMITS, type ProjectStage, type ProjectStageList, type ProjectStageRow, type ProjectStageRows, type ProjectStages, type ProjectStageShow, type SPECS_HOME_ROUTES } from '@nexgile/platform-client'
import { waitsSql } from '../drift/differences/store.ts'
import type { FlagKey } from '../flags/registry.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { Logger } from '../observability/logger.ts'
import { criteriaTextOf } from '../testing/store.ts'
import { allowedSpecsActions, findLiveProject } from './authz.ts'
import { CATCH_UP_IN_REQUEST, catchUpDocumentFacts, factsBehind } from './document-facts.ts'
import { fullDepthOn } from './full-depth.ts'
import { withHashJoins } from './hash-joins.ts'
import { actorOf, projectResource, READS, traceProject } from './http.ts'
import { uuidArray } from './work-items/rules.ts'
import { ofToday } from './past-work/today.ts'

const TESTS_FLAG = 'specs.tests' satisfies FlagKey

const DAY_MS = 86_400_000

// ── the rows that are counted ───────────────────────────────────────────────

/** What every row of a list has: its document, whether it is done and whether something waits, and its place in the list. */
interface Row {
  documentId: string
  specId: string | null
  specSlug: string | null
  specName: string | null
  kind: ProjectStageRow['kind']
  name: string | null
  title: string
  criterionId: string | null
  done: boolean
  waiting: boolean
  /** `designs` only. */
  decided?: boolean
  sort: string
  position: number
}

/**
 * Specs, by their requirements or their bug report, and the features that are not retired. A flag is an open comment that says what
 * is wrong (its kind, RVW-1, on the index of 0425); a normal comment is none.
 * `n.criterion_ids` of a feature are none.
 */
const requirementRows = (tx: OrgTx, projectId: string): SqlFragment => tx.fragment`
  select n.*, null::text as "criterionId", 0 as position,
    exists (select 1 from spec_comment_threads t where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.document_id = n."documentId" and t.status = 'open' and t.kind is not null) as waiting
  from (
    select d.id as "documentId", s.id as "specId", s.slug as "specSlug", left(s.title, 200) as "specName", d.kind, null::text as name, left(d.title, 200) as title,
      coalesce(d.is_written, false) as done, ${factsBehind(tx)} as behind, lower(left(s.title, 200)) as sort
    from specs s join spec_documents d on d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id = s.id and d.kind = case s.type when 'bugfix' then 'bugfix' else 'requirements' end and d.deleted_at is null
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null
    union all
    select d.id, null, null, null, d.kind, d.name, left(d.title, 200), coalesce(d.is_written, false), ${factsBehind(tx)}, lower(left(d.title, 200))
    from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id is null and d.kind = 'feature' and d.deleted_at is null and d.retired_at is null
  ) n`

/** The documents that the code or another document contradicts (DFT-1): one of their passages is a side of a difference that waits for an answer. */
const differingDocuments = (tx: OrgTx, projectId: string): SqlFragment => tx.fragment`
  select x.document_id from drift_differences d join drift_difference_places x on x.org_id = d.org_id and x.difference_id = d.id
  where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and x.document_id is not null and x.gone_at is null and ${waitsSql(tx, projectId)}`

/**
 * The documents of which somebody said which side is right, and whose sides do not agree yet: the code or a text is still to change.
 * `isToChange`: the document's own text is, because it is not the side that is right and does not say the same as that one.
 */
const decidedDocuments = (tx: OrgTx, projectId: string, isToChange = false): SqlFragment => tx.fragment`
  select x.document_id from drift_differences d join drift_difference_places x on x.org_id = d.org_id and x.difference_id = d.id
    left join drift_difference_places y on y.org_id = d.org_id and y.difference_id = d.id and y.position = d.right_position
  where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and not d.before_merge and d.state in ('code_wrong', 'text_wrong') and x.document_id is not null and x.gone_at is null
    and (not ${isToChange}::boolean or (d.state = 'text_wrong' and x.position is distinct from d.right_position and (x.value is null or x.value is distinct from y.value)))`

/**
 * The designs that somebody began: of a spec, or of the whole system. One of a spec is agreed with the approval of its phase, one
 * of the system needs none. Both stop being agreed when a file that they name is not in the code any more (the link check), when
 * there is a difference between them and the code or another document that nobody decided, and when their text is the one to change.
 */
const designRows = (tx: OrgTx, projectId: string): SqlFragment => tx.fragment`
  select n."documentId", n."specId", n."specSlug", n."specName", n.kind, n.name, n.title, null::text as "criterionId", 0 as position,
    n.agreed and not n.waiting and not n.is_to_change as done, n.waiting, n.decided and not n.waiting as decided, n.behind, lower(coalesce(n."specName", n.title)) as sort
  from (
    select d.id as "documentId", s.id as "specId", s.slug as "specSlug", left(s.title, 200) as "specName", d.kind, d.name, left(d.title, 200) as title,
      d.spec_id is null or s.workflow -> 'approvals' -> 'design' is not null as agreed, coalesce(d.is_written, false) as begun, ${factsBehind(tx)} as behind,
      exists (select 1 from spec_document_links l where l.org_id = ${tx.orgId} and l.document_id = d.id and l.kind = 'code' and l.status = 'missing')
        or d.id in (${differingDocuments(tx, projectId)}) as waiting,
      d.id in (${decidedDocuments(tx, projectId)}) as decided, d.id in (${decidedDocuments(tx, projectId, true)}) as is_to_change
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind in ('design', 'system_design') and d.deleted_at is null and d.retired_at is null and (d.spec_id is null or s.deleted_at is null)
  ) n
  where n.begun or n.behind or (n."specId" is not null and n.agreed)`

/**
 * The criteria of the live specs, each with whether an active test case checks it. Those of a requirement that is "not now" are
 * left out, as the checks leave them out (SCP-11): nobody writes a test for them. A criterion's requirement is its id without the
 * last number (`2.3` is of `2`), and `~2` marks the second requirement with the same id. The map of the system (MAP-3) counts them too.
 */
export const criterionRows = (tx: OrgTx, projectId: string): SqlFragment => tx.fragment`
  select d.id as "documentId", s.id as "specId", s.slug as "specSlug", left(s.title, 200) as "specName", d.kind, null::text as name, left(d.title, 200) as title,
    k.id as "criterionId", k.at::int as position, tested.spec_id is not null as done, tested.spec_id is null as waiting, ${factsBehind(tx)} as behind, lower(left(s.title, 200)) as sort
  from specs s
  join spec_documents d on d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id = s.id and d.kind = case s.type when 'bugfix' then 'bugfix' else 'requirements' end and d.deleted_at is null
  cross join lateral unnest(d.criterion_ids) with ordinality k(id, at)
  left join (
    select distinct cc.spec_id, cc.criterion_id from test_cases c join test_case_criteria cc on cc.org_id = c.org_id and cc.case_id = c.id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.deleted_at is null and c.status = 'active'
  ) tested on tested.spec_id = s.id and tested.criterion_id = k.id
  where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null
    and not exists (
      select 1 from requirement_scope x where x.org_id = ${tx.orgId} and x.document_id = d.id and x.anchor_gone_at is null and x.importance = 'not_now'
        and split_part(x.anchor, '~', 1) in (k.id, regexp_replace(k.id, '\\.[0-9]+$', '')))`

/**
 * DPH-7: the criteria of the pages of features, where each feature has one page. A test that a person linked to it checks it. Those of a
 * requirement that is "not now" are left out here too. A large product has 50,000 of them, and few or none that wait: which ones do is
 * asked once, and not for each criterion again.
 */
const pageCriterionRows = (tx: OrgTx, projectId: string): SqlFragment => tx.fragment`
  select d.id as "documentId", null::uuid as "specId", null::text as "specSlug", null::text as "specName", d.kind, d.name, left(d.title, 200) as title,
    r.ref as "criterionId", r.position, tested.rule_id is not null as done, tested.rule_id is null as waiting, ${factsBehind(tx)} as behind, lower(left(d.title, 200)) as sort
  from spec_documents d
  join feature_rules r on r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.document_id = d.id and r.kind = 'criterion' and r.gone_at is null and r.ref is not null
  left join (
    select distinct t.rule_id from test_case_rules t join test_cases c on c.org_id = t.org_id and c.id = t.case_id and c.deleted_at is null and c.status = 'active'
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.status = 'accepted'
  ) tested on tested.rule_id = r.id
  where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id is null and d.kind = 'feature' and d.deleted_at is null and d.retired_at is null
    and (r.document_id, r.ref) not in (select x.document_id, x.anchor from requirement_scope x where ${notNow(tx, projectId)})
    and (r.requirement_id is null or r.requirement_id not in (
      select q.id from requirement_scope x join feature_rules q on q.org_id = x.org_id and q.document_id = x.document_id and q.ref = x.anchor where ${notNow(tx, projectId)}))`

const notNow = (tx: OrgTx, projectId: string): SqlFragment => tx.fragment`
  x.org_id = ${tx.orgId} and x.project_id = ${projectId} and x.anchor_gone_at is null and x.importance = 'not_now'`

/**
 * A project can have 50,000 criteria on the pages of its features, and right after an import PostgreSQL does not know of them: the read of the
 * tests then took over 15 seconds and was ended, and the home page had no number for them (WLK-5).
 */
const reading = <T>(tx: OrgTx, stage: ProjectStageList, onePage: boolean, read: () => Promise<T>): Promise<T> => (stage === 'tests' && onePage ? withHashJoins(tx, read) : read())

/** What each list has. `onePage`: features have one page each, whose criteria are tested as those of a spec (`specs.full_depth`). */
const rowsFor = (tx: OrgTx, stage: ProjectStageList, projectId: string, onePage: boolean): SqlFragment => {
  if (stage === 'requirements') return requirementRows(tx, projectId)
  if (stage === 'designs') return designRows(tx, projectId)
  return onePage ? tx.fragment`${criterionRows(tx, projectId)} union all ${pageCriterionRows(tx, projectId)}` : criterionRows(tx, projectId)
}

// ── the numbers ─────────────────────────────────────────────────────────────

interface Counted {
  total: number
  done: number
  waiting: number
  /** Documents whose facts are behind their text: the numbers are read again once they are caught up. */
  behind: number
  /** `designs` only. */
  decided?: number
}
const NONE: Counted = { total: 0, done: 0, waiting: 0, behind: 0 }

const countRows = async (tx: OrgTx, stage: ProjectStageList, projectId: string, onePage: boolean): Promise<Counted> => {
  const rows = rowsFor(tx, stage, projectId, onePage)
  const [counted] = await reading(tx, stage, onePage, () => tx.named(`specs.home.stage_${stage}`)<Counted>`
    select count(*)::int as total, count(*) filter (where r.done)::int as done, count(*) filter (where r.waiting)::int as waiting, count(*) filter (where r.behind)::int as behind
      ${stage === 'designs' ? tx.fragment`, count(*) filter (where r.decided)::int as decided` : tx.fragment``} from (${rows}) r`)
  return counted ?? NONE
}

const counts = ({ total, done, waiting, decided }: Counted) => (total === 0 ? ({ state: 'unused' } as const) : ({ state: 'counted', total, done, waiting, ...(decided ? { decided } : {}) } as const))

/** Every item of the project that is not canceled and whose spec is not deleted, as the list of work items shows them. */
async function workOf(tx: OrgTx, projectId: string): Promise<NonNullable<ProjectStages['work']>> {
  const [n] = await tx.named('specs.home.stage_work')<Counted & { inProgress: number }>`
    select count(*)::int as total, count(*) filter (where w.status = 'done')::int as done, count(*) filter (where w.status = 'blocked')::int as waiting,
      count(*) filter (where w.status = 'in_progress')::int as "inProgress"
    from work_items w
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.status <> 'canceled' and ${ofToday(tx)}
      and (w.spec_id is null or not exists (select 1 from specs s where s.org_id = w.org_id and s.id = w.spec_id and s.deleted_at is not null))`
  return n && n.total > 0 ? { state: 'counted', total: n.total, done: n.done, waiting: n.waiting, inProgress: n.inProgress } : { state: 'unused' }
}

/** What came since `since`; a project that never got any feedback does not use it. */
async function feedbackOf(tx: OrgTx, projectId: string, since: Date): Promise<NonNullable<ProjectStages['feedback']>> {
  const [n] = await tx.named('specs.home.stage_feedback')<Counted & { growing: number; used: boolean }>`
    select count(f.id)::int as total, count(f.id) filter (where f.status <> 'new')::int as done, count(f.id) filter (where f.status = 'new')::int as waiting,
      count(distinct t.id)::int as growing,
      exists (select 1 from feedback_items a where a.org_id = ${tx.orgId} and a.project_id = ${projectId}) as used
    from feedback_items f left join feedback_themes t on t.org_id = f.org_id and t.id = f.theme_id and t.status in ('open', 'planned')
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.created_at >= ${since}`
  return n?.used ? { state: 'counted', total: n.total, done: n.done, waiting: n.waiting, growing: n.growing } : { state: 'unused' }
}

/** What the person may have numbers of. */
export interface StageReader {
  userId: string
  /** The Tests module is on for them. */
  tests: boolean
  /** A role on the whole project: somebody with a part of it, and a guest, have no feedback. */
  feedback: boolean
  /** `specs.full_depth`: a feature has one page, with criteria of its own. */
  onePage?: boolean
}

export interface StagesEnv {
  db: Pick<Db, 'withOrg'>
  now(): number
  logger: Pick<Logger, 'warn'>
  /** Tests only: throws for the number that should fail. */
  beforeStage?(stage: ProjectStage): void
}

/** When "this week" began: seven days before now, the same moment in every time zone. */
export const weekStart = (now: number): Date => new Date(now - PROJECT_HOME_LIMITS.stageDays * DAY_MS)

async function readStages(env: StagesEnv, tx: OrgTx, projectId: string, reader: StageReader): Promise<{ stages: ProjectStages; behind: number }> {
  let behind = 0
  const one = async <T>(stage: ProjectStage, read: () => Promise<T>): Promise<T | { state: 'failed' }> => {
    await tx.named('specs.home.stage_begin')`savepoint home_stage`
    try {
      env.beforeStage?.(stage)
      return await read()
    } catch (err) {
      await tx.named('specs.home.stage_undo')`rollback to savepoint home_stage`
      env.logger.warn('A number of a project home could not be counted', { event: 'specs.home.stage_failed', stage, project_id: projectId, err })
      return { state: 'failed' }
    }
  }
  const documents = (stage: ProjectStageList) =>
    one(stage, async () => {
      const n = await countRows(tx, stage, projectId, reader.onePage === true)
      behind += n.behind
      return counts(n)
    })
  const stages: ProjectStages = {
    requirements: await documents('requirements'),
    designs: await documents('designs'),
    work: await one('work', () => workOf(tx, projectId)),
    tests: reader.tests ? await documents('tests') : { state: 'unused' },
    feedback: reader.feedback ? await one('feedback', () => feedbackOf(tx, projectId, weekStart(env.now()))) : null,
  }
  return { stages, behind }
}

/** The five numbers for one person. */
export async function projectStages(env: StagesEnv, orgId: string, projectId: string, reader: StageReader): Promise<ProjectStages> {
  const read = () => env.db.withOrg(orgId, (tx) => readStages(env, tx, projectId, reader), { userId: reader.userId, name: 'specs.projects.home.stages' })
  const first = await read()
  if (first.behind === 0) return first.stages
  await catchUpDocumentFacts(env.db, orgId, { projectId }, CATCH_UP_IN_REQUEST)
  return (await read()).stages
}

// ── the list behind a number ────────────────────────────────────────────────

/** Where a page ends: the row's place in the order of the list. */
type After = readonly [sort: string, documentId: string, position: number]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const encode = (row: Row) => Buffer.from(JSON.stringify([row.sort, row.documentId, row.position] satisfies After), 'utf8').toString('base64url')
function decode(cursor: string | undefined): After | null {
  if (cursor === undefined) return null
  try {
    const [sort, documentId, position] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[]
    if (typeof sort === 'string' && !sort.includes('\0') && typeof documentId === 'string' && UUID.test(documentId) && Number.isInteger(position) && Math.abs(position as number) < 2 ** 31) return [sort, documentId, position as number]
  } catch {
    // answered below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
}

/** What the criteria of pages of features say, by `<document>/<number>`. */
async function pageCriteria(tx: OrgTx, documentIds: readonly string[], refs: readonly string[]): Promise<Map<string, string>> {
  const rows = await tx.named('specs.home.stage_page_criteria')<{ documentId: string; ref: string; text: string }>`
    select document_id as "documentId", ref, left(text, 500) as text from feature_rules
    where org_id = ${tx.orgId} and document_id = any(${uuidArray([...new Set(documentIds)])}::uuid[]) and ref = any(array(select jsonb_array_elements_text(${JSON.stringify(refs)}::text::jsonb))) and gone_at is null`
  return new Map(rows.map((r) => [`${r.documentId}/${r.ref}`, r.text]))
}

/** One page of the rows that a number counts, by name. */
export async function stageRows(tx: OrgTx, projectId: string, stage: ProjectStageList, input: { show: ProjectStageShow; limit: number; cursor?: string | undefined }, onePage = false): Promise<ProjectStageRows> {
  const after = decode(input.cursor)
  const n = await countRows(tx, stage, projectId, onePage)
  const { show } = input
  const rows = await reading(tx, stage, onePage, () => tx.named(`specs.home.stage_list_${stage}`)<Row>`
    select r."documentId", r."specId", r."specSlug", r."specName", r.kind, r.name, r.title, r."criterionId", r.done, r.waiting, r.sort, r.position ${stage === 'designs' ? tx.fragment`, r.decided` : tx.fragment``}
    from (${rowsFor(tx, stage, projectId, onePage)}) r
    where (${show === 'all'}::boolean or (${show === 'done'}::boolean and r.done) or (${show === 'open'}::boolean and not r.done) or (${show === 'waiting'}::boolean and r.waiting))
      and (${after === null}::boolean or (r.sort, r."documentId", r.position) > (${after?.[0] ?? ''}::text, ${after?.[1] ?? null}::uuid, ${after?.[2] ?? 0}::int))
    order by r.sort, r."documentId", r.position
    limit ${input.limit + 1}`)
  const page = rows.slice(0, input.limit)
  // the words of the criteria, only for the specs and the features of this page
  const words = stage === 'tests' ? await criteriaTextOf(tx, [...new Set(page.flatMap((r) => r.specId ?? []))]) : null
  const ofPages = page.filter((r) => r.criterionId !== null && r.specId === null)
  const pageWords = ofPages.length > 0 ? await pageCriteria(tx, ofPages.map((r) => r.documentId), ofPages.map((r) => r.criterionId!)) : null
  const last = page.at(-1)
  return {
    counts: { all: n.total, done: n.done, open: n.total - n.done, waiting: n.waiting },
    items: page.map(({ sort: _sort, position: _position, criterionId, decided, ...row }) => ({
      ...row,
      ...(decided ? { decided } : {}),
      criterion: criterionId === null ? null : { id: criterionId.slice(0, 200), text: (row.specId === null ? pageWords?.get(`${row.documentId}/${criterionId}`) : words?.get(row.specId)?.get(criterionId))?.slice(0, 500) ?? null },
    })),
    nextCursor: last && rows.length > page.length ? encode(last) : null,
  }
}

export function homeStageHandlers(deps: AppDeps): Handlers<Pick<typeof SPECS_HOME_ROUTES, 'specs.projects.stage'>> {
  return {
    'specs.projects.stage': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const actor = actorOf(ctx)
        const at = { orgId: params.orgId, userId: actor.userId }
        if (params.stage === 'tests' && !deps.flags.isEnabled(TESTS_FLAG, at)) throw new ApiError('feature_disabled', undefined, { details: { flag: TESTS_FLAG } })
        const read = () =>
          deps.db.withOrg(
            params.orgId,
            async (tx) => {
              const project = await findLiveProject(tx, params.projectId)
              if (!project || !(await allowedSpecsActions(tx, actor, project)).role) throw new ApiError('not_found')
              const behind = await tx.named('specs.home.stage_behind')<{ one: number }>`
                select 1 as one from spec_documents d where d.org_id = ${tx.orgId} and d.project_id = ${project.id} and ${factsBehind(tx)} limit 1`
              return { isBehind: behind.length > 0, page: await stageRows(tx, project.id, params.stage, query, fullDepthOn(deps.flags, params.orgId, actor.userId)) }
            },
            { userId: actor.userId, name: 'specs.projects.stage.read' },
          )
        const first = await read()
        if (!first.isBehind) return first.page
        await catchUpDocumentFacts(deps.db, params.orgId, { projectId: params.projectId }, CATCH_UP_IN_REQUEST)
        return (await read()).page
      },
    },
  }
}

/** What the home's handler asks. */
export function stageReader(deps: AppDeps, orgId: string, userId: string, of: { areas?: boolean | undefined; guest?: boolean | undefined }): StageReader {
  return { userId, tests: deps.flags.isEnabled(TESTS_FLAG, { orgId, userId }), feedback: !of.areas && !of.guest, onePage: fullDepthOn(deps.flags, orgId, userId) }
}
