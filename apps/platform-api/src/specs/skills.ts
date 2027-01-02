/**
 * Project skills of the Specs agent (SSK-1 step 3): the list of a project's skills with their front matter, and an
 * Editor's delete. Skills are made and renamed through SPC-08's project document routes (`project-docs.ts`,
 * `kind: 'skill'`); their text is written only by live editing (SPC-02), like every document's.
 *
 * - The list reads each skill's front matter (`readSkillFrontMatter`: `name`, `description`, `category` only, other
 *   keys never) and what would not work in it (`skillIssues`), never its body. By category in `SKILL_CATEGORIES`
 *   order, then by title.
 * - The delete is `specs.document.edit` (Editors and above), where SPC-08's delete of other project documents is
 *   `specs.spec.delete` (Admins and above): a skill is the team's own instructions to its agent, written by the people
 *   who write its documents. Only a skill of the project in the path is deleted; any other document answers 404.
 * - SSK-2: the list says which skills are the project's writing rules (`source`, `protected`); their delete answers
 *   409 `skill_protected` (writing-rules.ts).
 * - SSK-2.2: the list says the kinds of writing each skill is tied to (`rules`, `skillRulesOf`: a writing-rules skill
 *   without a `rules` key holds its own kind's); the agent's turns enforce them (mcp/turn-rules.ts).
 * - SSK-3.1 (builtin-skills.ts): the list says the built-in version a copy holds and the newer one Nexgile ships; the
 *   built-in skills the project lacks, **Add built-in skill** (`specs.spec.create`, as making any project document),
 *   **Update** and **Keep mine** (`specs.document.edit`).
 * - EDT-8 (`skillRatings`): for Admins and Owners (`specs.project.manage`), the ratings people gave the threads an
 *   agent started when they resolved them (comments.ts), counted per skill of the answer that wrote them, for a month
 *   (UTC, by when the rating was given). Counts only: no thread, comment or person.
 * - LRN-2 (`skill-uses/`): how often each skill was used in the last twelve months, for everybody who may read them; and which copies
 *   somebody of the project changed (`changedHere`).
 * - SSK-4 (library-skills.ts): sharing through the organisation Skills Library. The list says the library skill a copy
 *   comes from (`library`) and its newer approved version (`newerVersion`, none while the library is off); **Publish
 *   to organisation** (`specs.document.edit`, the library's own publish rate), the library's Specs-agent skills the
 *   project lacks and **Add from library** (`specs.spec.create`), **Update from source**, **Merge with mine** and
 *   **Keep mine** (`specs.document.edit`). The library's kill switch turns all but Keep mine off (flags/registry.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { BuiltinSkillSummary, SkillRatingRow, SkillRatings, SkillSummary, SPECS_SKILLS_ROUTES } from '@nexgile/platform-client'
import type { RateLimitRule } from '../http/bind-routes.ts'
import type { BuiltinSkill } from '@nexgile/spec-model/skills/builtin'
import { readSkillFrontMatter, SKILL_CATEGORIES, skillIssues, skillRulesOf } from '@nexgile/spec-model/skills'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from './http.ts'
import { addBuiltinSkill, deletedSources, keepBuiltinVersion, missingBuiltinSkills, offeredVersionOf, updateBuiltinCopy } from './builtin-skills.ts'
import { updateBuiltinSkills } from './builtin-skills-all.ts'
import { commentsEnv } from './comments.ts'
import { readOnce } from './kept-readings.ts'
import { addLibrarySkill, keepLibraryVersion, libraryInfoOf, libraryOfferedVersion, libraryOffers, librarySkillIdOf, mergeLibraryCopy, publishProjectSkill, updateLibraryCopy, type LibraryCopyInfo } from './library-skills.ts'
import { deleteProjectDoc, listProjectDocs, requireProjectDoc, type ProjectDocRow } from './project-docs.ts'
import { suggestionsEnv } from './suggestions.ts'
import { versionsEnv } from './versions/routes.ts'
import { libraryActor, SKILLS_LIBRARY_FLAG } from '../skills-library/routes.ts'
import { changedCopies } from './skill-uses/changed.ts'
import { projectSkillUses, skillUses } from './skill-uses/read.ts'
import { isProtectedSkill } from './writing-rules.ts'
import { askBeforeSending, askEnv } from './restricted/ways-out.ts'
import { compareNames } from '../text-search/name-order.ts'

/** Characters of a description the list answers with (the front matter may hold more, which the checks say). */
const DESCRIPTION_MAX_CHARS = 4096

/** SSK-4: a copy's library skill as the list reads it, and whether the library is on for the person. */
export interface SkillLibraryView {
  info: LibraryCopyInfo | undefined
  libraryOn: boolean
  /** LRN-2: its text is not the one it was copied with. */
  isChanged?: boolean
}

const frontMatterOf = readOnce(readSkillFrontMatter)

/** What the list answers for a skill: its front matter's fields and what would not work in them, never its text. */
export function skillSummary(d: ProjectDocRow, lib?: SkillLibraryView): SkillSummary {
  const fm = frontMatterOf(d.markdown)
  return {
    id: d.id,
    projectId: d.projectId,
    name: d.name ?? '',
    ...(d.formerNames.length > 0 ? { formerNames: d.formerNames } : {}),
    title: d.title,
    description: fm.description === null ? null : [...fm.description].slice(0, DESCRIPTION_MAX_CHARS).join(''),
    category: fm.category,
    issues: skillIssues(fm),
    rules: skillRulesOf(fm, d.skillSource),
    source: d.skillSource,
    protected: isProtectedSkill(d.skillSource),
    sourceVersion: d.skillSource === null ? null : (d.skillSourceVersion ?? 1),
    newerVersion: lib?.info ? libraryOfferedVersion(d, lib.info, lib.libraryOn) : offeredVersionOf(d),
    ...(lib?.isChanged === undefined ? {} : { changedHere: lib.isChanged }),
    library: lib?.info ? { skillId: lib.info.skillId, name: lib.info.name, state: lib.info.state } : null,
    revision: d.revision,
    sizeBytes: d.sizeBytes,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  }
}

/** The library skills of copies among `rows` (SSK-4). */
async function libraryViews(tx: OrgTx, rows: readonly ProjectDocRow[], libraryOn: boolean): Promise<(d: ProjectDocRow) => SkillLibraryView> {
  const infos = await libraryInfoOf(tx, rows.flatMap((d) => librarySkillIdOf(d.skillSource) ?? []))
  const changed = await changedCopies(tx, rows)
  return (d) => ({ info: infos.get(librarySkillIdOf(d.skillSource) ?? ''), libraryOn, isChanged: changed.get(d.id) })
}

/** One skill's summary with its library skill (SSK-4). */
export async function summaryOf(tx: OrgTx, d: ProjectDocRow, libraryOn: boolean): Promise<SkillSummary> {
  return skillSummary(d, (await libraryViews(tx, [d], libraryOn))(d))
}

/** The project's live skills, by category, then title. `libraryOn`: whether newer library versions are offered (SSK-4). */
export async function listSkills(tx: OrgTx, projectId: string, libraryOn = false): Promise<SkillSummary[]> {
  const rows = await listProjectDocs(tx, projectId, 'skill')
  const order = new Map<string, number>(SKILL_CATEGORIES.map((c, i) => [c, i]))
  const view = await libraryViews(tx, rows, libraryOn)
  return rows.map((d) => skillSummary(d, view(d))).sort((a, b) => (order.get(a.category)! - order.get(b.category)!) || compareNames(a.title, b.title) || (a.name < b.name ? -1 : 1))
}

/** EDT-8: rows of the ratings answer at most (skills, deleted ones included, and the row without a skill). */
const RATING_ROWS_MAX = 1000

/** EDT-8: the month a date falls in, `YYYY-MM` (UTC). */
export function ratingMonthOf(at: Date): string {
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`
}

/**
 * EDT-8: the ratings given in a month (UTC) to the threads an agent started in the project's documents, per skill of
 * the answer that wrote each thread (a thread of an answer with two skills counts for both; one with none counts in
 * the row without a skill), with each thread once in the total.
 */
export async function skillRatings(tx: OrgTx, projectId: string, month: string): Promise<SkillRatings> {
  const [year, mon] = month.split('-').map(Number) as [number, number]
  const from = new Date(Date.UTC(year, mon - 1, 1))
  const to = new Date(Date.UTC(year, mon, 1))
  const rows = await tx.named('specs.skills.ratings')<{ skillId: string | null; up: number; down: number }>`
    select s.skill_id as "skillId",
      count(*) filter (where t.agent_rating = 'up')::int as up, count(*) filter (where t.agent_rating = 'down')::int as down
    from spec_comment_threads t
    cross join lateral unnest(case when cardinality(t.rated_skill_ids) = 0 then array[null]::uuid[] else t.rated_skill_ids end) as s(skill_id)
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.agent_rating is not null and t.rated_at >= ${from} and t.rated_at < ${to}
    group by s.skill_id`
  const totals = await tx.named('specs.skills.ratings_total')<{ up: number; down: number }>`
    select count(*) filter (where agent_rating = 'up')::int as up, count(*) filter (where agent_rating = 'down')::int as down
    from spec_comment_threads
    where org_id = ${tx.orgId} and project_id = ${projectId} and agent_rating is not null and rated_at >= ${from} and rated_at < ${to}`
  const ids = rows.flatMap((r) => (r.skillId ? [r.skillId] : []))
  const docs = ids.length
    ? await tx.named('specs.skills.ratings_names')<{ id: string; name: string | null; title: string; deleted: boolean }>`
        select id, name, title, deleted_at is not null as deleted from spec_documents
        where org_id = ${tx.orgId} and id = any(${`{${ids.join(',')}}`}::uuid[]) and kind = 'skill'`
    : []
  const byId = new Map(docs.map((d) => [d.id, d]))
  const items: SkillRatingRow[] = rows.map((r) => {
    if (!r.skillId) return { skill: null, up: r.up, down: r.down }
    const d = byId.get(r.skillId)
    return { skill: { id: r.skillId, name: d?.name ?? null, title: d?.title ?? null, deleted: !d || d.deleted }, up: r.up, down: r.down }
  })
  items.sort((a, b) => (a.skill === null ? 1 : 0) - (b.skill === null ? 1 : 0) || b.up + b.down - (a.up + a.down) || compareNames(a.skill?.title, b.skill?.title) || (a.skill?.id ?? '').localeCompare(b.skill?.id ?? ''))
  return { month, items: items.slice(0, RATING_ROWS_MAX), total: { up: totals[0]?.up ?? 0, down: totals[0]?.down ?? 0 } }
}

const builtinSummary = (s: BuiltinSkill): BuiltinSkillSummary => ({
  source: s.source,
  name: s.name,
  title: s.title,
  description: s.description,
  category: s.category,
  version: s.version,
  protected: s.protected,
})

type R = typeof SPECS_SKILLS_ROUTES

/** SSK-4: **Publish to organisation**, per person, as the library's own publish (skills-library/routes.ts). */
const LIBRARY_PUBLISHES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 3600 }

export function skillHandlers(deps: AppDeps): Handlers<R> {
  const libraryOn = (orgId: string, userId: string) => deps.flags.isEnabled(SKILLS_LIBRARY_FLAG, { orgId, userId })
  /** A skill's summary after a change that ran in transactions of its own. */
  const readSummary = (orgId: string, documentId: string, userId: string, name: string) =>
    deps.db.withOrg(orgId, async (tx) => summaryOf(tx, await requireProjectDoc(tx, documentId), libraryOn(orgId, userId)), { userId, name })

  return {
    'specs.skills.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { items: await listSkills(orgScope(ctx).tx, params.projectId, libraryOn(params.orgId, actorOf(ctx).userId)) }
      },
    },

    'specs.skills.delete': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await deleteProjectDoc(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.documentId, { skillOf: params.projectId })
        return undefined
      },
    },

    'specs.skills.ratings': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        return skillRatings(orgScope(ctx).tx, params.projectId, query.month ?? ratingMonthOf(new Date(deps.now())))
      },
    },

    'specs.skills.uses': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return projectSkillUses(orgScope(ctx).tx, params.projectId, new Date(deps.now()))
      },
    },

    'specs.skills.usesOf': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const doc = await requireProjectDoc(tx, params.documentId)
        if (doc.kind !== 'skill' || doc.projectId !== params.projectId) throw new ApiError('not_found')
        return skillUses(tx, params.projectId, { id: doc.id, source: doc.skillSource }, new Date(deps.now()))
      },
    },

    'specs.skills.builtinList': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const missing = await missingBuiltinSkills(tx, params.projectId)
        const deleted = await deletedSources(tx, params.projectId, missing.map((s) => s.source))
        return { items: missing.map((s) => ({ ...builtinSummary(s), ...(deleted.has(s.source) ? { deleted: true as const } : {}) })) }
      },
    },

    'specs.skills.addBuiltin': {
      authz: { action: 'specs.spec.create', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return skillSummary(await addBuiltinSkill(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, body.source))
      },
    },

    'specs.skills.updateBuiltins': {
      // in transactions of its own around SPC-02's server changes, as the update of one
      authz: { action: 'specs.spec.create', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => updateBuiltinSkills({ ...versionsEnv(deps), specs: specsContext(deps, ctx) }, actorOf(ctx), params.orgId, params.projectId, body),
    },

    'specs.skills.updateBuiltin': {
      // the update runs in transactions of its own around SPC-06's restore (SPC-02's server change)
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const env = { ...versionsEnv(deps), specs: specsContext(deps, ctx) }
        await updateBuiltinCopy(env, actorOf(ctx), params.orgId, params.projectId, params.documentId, body.revision)
        return deps.db.withOrg(params.orgId, async (tx) => skillSummary(await requireProjectDoc(tx, params.documentId)), { userId: actorOf(ctx).userId, name: 'specs.builtin_skills.update.read' })
      },
    },

    'specs.skills.keepBuiltin': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return skillSummary(await keepBuiltinVersion(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.documentId, body.version))
      },
    },

    'specs.skills.publish': {
      // the library's publish stores the bundle and runs its scan outside a transaction (skills-library/service.ts)
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: LIBRARY_PUBLISHES,
      audit: { none: 'writes its own skills.version_published and specs.skill.published audit rows in the transactions of the change' },
      async handle(ctx, { params, query, body }) {
        const actor = actorOf(ctx)
        await deps.db.withOrg(
          params.orgId,
          (tx) => askBeforeSending(tx, askEnv(deps), actor, 'skill', params.projectId, { documentIds: [params.documentId] }, query.acceptRestricted),
          { userId: actor.userId, name: 'specs.library_skills.publish_ask' },
        )
        const library = {
          db: deps.db,
          objects: deps.objects,
          audit: deps.auditSink,
          notifier: deps.notifier,
          metrics: { publish: deps.metrics.skillsLibraryPublish, bundleBytes: deps.metrics.skillsLibraryBundleBytes },
          log: ctx.log,
        }
        const { result } = await publishProjectSkill({ db: deps.db, library, specs: specsContext(deps, ctx), versions: versionsEnv(deps) }, { specs: actor, library: libraryActor(ctx) }, params.orgId, params.projectId, params.documentId, body?.revision)
        const skill = await readSummary(params.orgId, params.documentId, actor.userId, 'specs.library_skills.publish.read_back')
        return { skill, librarySkill: result.skill, version: result.version }
      },
    },

    'specs.skills.libraryList': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { items: await libraryOffers(orgScope(ctx).tx, params.projectId) }
      },
    },

    'specs.skills.addFromLibrary': {
      // the version's bundle is read from storage between the checks and the insert
      authz: { action: 'specs.spec.create', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const doc = await addLibrarySkill({ db: deps.db, objects: deps.objects, specs: specsContext(deps, ctx) }, actor, params.orgId, params.projectId, body.skillId)
        return readSummary(params.orgId, doc.id, actor.userId, 'specs.library_skills.add.read_back')
      },
    },

    'specs.skills.updateFromLibrary': {
      // as Update of a built-in copy: transactions of its own around SPC-06's restore
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const env = { ...versionsEnv(deps), specs: specsContext(deps, ctx), objects: deps.objects }
        await updateLibraryCopy(env, actor, params.orgId, params.projectId, params.documentId, body.revision)
        return readSummary(params.orgId, params.documentId, actor.userId, 'specs.library_skills.update.read_back')
      },
    },

    'specs.skills.mergeLibrary': {
      // each suggestion and comment is written in a transaction of its own, as the agent's are
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const env = { db: deps.db, objects: deps.objects, specs: specsContext(deps, ctx), suggestions: suggestionsEnv(deps), comments: commentsEnv(deps), logger: ctx.log }
        const outcome = await mergeLibraryCopy(env, actor, params.orgId, params.projectId, params.documentId, body.version)
        const skill = await readSummary(params.orgId, params.documentId, actor.userId, 'specs.library_skills.merge.read_back')
        return { skill, ...outcome }
      },
    },

    'specs.skills.keepLibrary': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const tx = orgScope(ctx).tx
        return summaryOf(tx, await keepLibraryVersion(tx, specsContext(deps, ctx), actor, params.projectId, params.documentId, body.version), libraryOn(params.orgId, actor.userId))
      },
    },
  }
}
