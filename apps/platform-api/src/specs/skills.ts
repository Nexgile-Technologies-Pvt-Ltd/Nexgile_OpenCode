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
 * - SSK-3.1 (builtin-skills.ts): the list says the built-in version a copy holds and the newer one Nexgile ships; the
 *   built-in skills the project lacks, **Add built-in skill** (`specs.spec.create`, as making any project document),
 *   **Update** and **Keep mine** (`specs.document.edit`).
 */
import type { OrgTx } from '@nexgile/db'
import type { BuiltinSkillSummary, SkillSummary, SPECS_SKILLS_ROUTES } from '@nexgile/platform-client'
import type { BuiltinSkill } from '@nexgile/spec-model/skills/builtin'
import { readSkillFrontMatter, SKILL_CATEGORIES, skillIssues } from '@nexgile/spec-model/skills'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from './http.ts'
import { addBuiltinSkill, keepBuiltinVersion, missingBuiltinSkills, offeredVersionOf, updateBuiltinCopy } from './builtin-skills.ts'
import { deleteProjectDoc, listProjectDocs, requireProjectDoc, type ProjectDocRow } from './project-docs.ts'
import { versionsEnv } from './versions/routes.ts'
import { isProtectedSkill } from './writing-rules.ts'

/** Characters of a description the list answers with (the front matter may hold more, which the checks say). */
const DESCRIPTION_MAX_CHARS = 4096

/** What the list answers for a skill: its front matter's fields and what would not work in them, never its text. */
export function skillSummary(d: ProjectDocRow): SkillSummary {
  const fm = readSkillFrontMatter(d.markdown)
  return {
    id: d.id,
    projectId: d.projectId,
    name: d.name ?? '',
    title: d.title,
    description: fm.description === null ? null : [...fm.description].slice(0, DESCRIPTION_MAX_CHARS).join(''),
    category: fm.category,
    issues: skillIssues(fm),
    source: d.skillSource,
    protected: isProtectedSkill(d.skillSource),
    sourceVersion: d.skillSource === null ? null : (d.skillSourceVersion ?? 1),
    newerVersion: offeredVersionOf(d),
    revision: d.revision,
    sizeBytes: d.sizeBytes,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  }
}

/** The project's live skills, by category, then title. */
export async function listSkills(tx: OrgTx, projectId: string): Promise<SkillSummary[]> {
  const rows = await listProjectDocs(tx, projectId, 'skill')
  const order = new Map<string, number>(SKILL_CATEGORIES.map((c, i) => [c, i]))
  return rows.map(skillSummary).sort((a, b) => (order.get(a.category)! - order.get(b.category)!) || a.title.localeCompare(b.title, 'en') || (a.name < b.name ? -1 : 1))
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

export function skillHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.skills.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { items: await listSkills(orgScope(ctx).tx, params.projectId) }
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

    'specs.skills.builtinList': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { items: (await missingBuiltinSkills(orgScope(ctx).tx, params.projectId)).map(builtinSummary) }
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
  }
}
