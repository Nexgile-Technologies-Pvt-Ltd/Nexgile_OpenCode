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
 */
import type { OrgTx } from '@nexgile/db'
import type { SkillSummary, SPECS_SKILLS_ROUTES } from '@nexgile/platform-client'
import { readSkillFrontMatter, SKILL_CATEGORIES, skillIssues } from '@nexgile/spec-model/skills'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from './http.ts'
import { deleteProjectDoc, listProjectDocs, type ProjectDocRow } from './project-docs.ts'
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
  }
}
