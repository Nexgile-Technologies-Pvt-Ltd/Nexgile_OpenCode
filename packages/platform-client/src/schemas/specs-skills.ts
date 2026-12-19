/**
 * Project skills of the Specs agent (SSK-1 step 3): documents of kind `skill` that tell the project's agent how the
 * team wants a kind of work done. They are made, renamed and read through SPC-08's project document routes
 * (`specs-project-docs.ts`, `kind: 'skill'`); these routes list them with their front matter and let Editors delete
 * them.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/skills               specs.skills.list    specs.document.read
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/skills/:documentId   specs.skills.delete  specs.document.edit (its name stays reserved 30 days)
 *
 * SSK-2: every project has three writing-rules skills (`source` `writing-rules/…`, `protected`), which its Editors edit
 * and rename but nobody deletes: the delete answers 409 `skill_protected`, here and on the project document route.
 *
 * A skill's `name` is its folder in a repository (`.nexgile/skills/<name>/SKILL.md`): unique among the project's
 * skills (409 `name_taken`), at most 200 skills a project (422 `limit_reached`, `skills_per_project`). Its front
 * matter holds `name`, `description` (what the agent reads to decide whether the skill fits, at most 1,024
 * characters) and `category` (where the skill is suggested); the list reads them, and says what would not work.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** Where a skill is suggested (`@nexgile/spec-model/skills` `SKILL_CATEGORIES`; a test keeps them equal). */
export const SKILL_CATEGORIES = ['general', 'knowledge', 'requirements', 'design', 'work_items', 'feedback', 'tests'] as const
export type SkillCategoryName = (typeof SKILL_CATEGORIES)[number]
export const SkillCategorySchema = z.enum(SKILL_CATEGORIES)

/** Characters of a skill's description (`MAX_SKILL_DESCRIPTION_CHARS`). */
export const SKILL_DESCRIPTION_MAX_CHARS = 1024

/** Most skills one project may hold (`MAX_SKILLS_PER_PROJECT`). */
export const MAX_SKILLS_PER_PROJECT = 200

/** Largest skill in UTF-8 bytes (`MAX_SKILL_BYTES`, the 256 KB of a steering file). */
export const SKILL_MAX_BYTES = 256 * 1024

/** What would not work in a skill's front matter (`@nexgile/spec-model/skills` `SKILL_ISSUES`). */
export const SKILL_ISSUES = ['description_required', 'description_too_long', 'category_unknown', 'front_matter_invalid'] as const
export const SkillIssueSchema = z.enum(SKILL_ISSUES)

export const SkillSummary = z.strictObject({
  id: Id,
  projectId: Id,
  /** Its folder in a repository, and what a chat names it by. */
  name: z.string().max(64),
  title: z.string().max(200),
  /** The front matter's description (null when there is none), cut to 4,096 characters. */
  description: z.string().max(4096).nullable(),
  category: SkillCategorySchema,
  issues: z.array(SkillIssueSchema).max(SKILL_ISSUES.length),
  /**
   * SSK-2: the skill Nexgile ships that this one is the project's copy of (`writing-rules/requirements`,
   * `writing-rules/design`, `writing-rules/work-items`), or null for the team's own.
   */
  source: z.string().max(101).nullable(),
  /** A writing-rules skill: edited and renamed like any other, never deleted (409 `skill_protected`). */
  protected: z.boolean(),
  revision: z.number().int().min(1),
  sizeBytes: z.number().int().min(0),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})

export const SkillList = z.strictObject({
  /** By category in `SKILL_CATEGORIES` order, then by title. */
  items: z.array(SkillSummary).max(MAX_SKILLS_PER_PROJECT),
})

export type SkillSummary = z.infer<typeof SkillSummary>
export type SkillList = z.infer<typeof SkillList>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const SkillParams = z.strictObject({ orgId: Id, projectId: Id, documentId: Id })

export const SPECS_SKILLS_ROUTES = {
  'specs.skills.list': defineRoute({
    id: 'specs.skills.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills',
    params: ProjectParams,
    response: SkillList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.skills.delete': defineRoute({
    id: 'specs.skills.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/:documentId',
    params: SkillParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
