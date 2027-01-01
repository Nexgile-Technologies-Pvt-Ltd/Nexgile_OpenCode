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
 * SSK-3.1: the built-in skills (the writing rules and `builtin/<name>`) are copied into each new project. A copy says
 * its `sourceVersion` and, when Nexgile ships a higher one the team did not choose to keep, `newerVersion`.
 *
 * GET    …/spec-projects/:projectId/skills/builtin                        specs.skills.builtinList    specs.document.read  (the ones the project lacks)
 * POST   …/spec-projects/:projectId/skills/builtin                        specs.skills.addBuiltin     specs.spec.create    (Add built-in skill; 409 `skill_present`)
 * POST   …/spec-projects/:projectId/skills/builtin/update                 specs.skills.updateBuiltins specs.spec.create    (Bring skills up to date: every copy that nobody changed, and the missing ones)
 * POST   …/spec-projects/:projectId/skills/:documentId/builtin/update     specs.skills.updateBuiltin  specs.document.edit  (Update: the shipped text as a new version)
 * POST   …/spec-projects/:projectId/skills/:documentId/builtin/keep       specs.skills.keepBuiltin    specs.document.edit  (Keep mine: no notice until a higher version)
 *
 * EDT-8: how useful people found the comments of the agent that used each skill, for a month (UTC), from the ratings
 * given when they resolved the threads the agent started (`specs-comments.ts`):
 *
 * GET    …/spec-projects/:projectId/skills/ratings?month=YYYY-MM          specs.skills.ratings        specs.project.manage (Admins and Owners)
 *
 * LRN-2: how often each skill was used in the last twelve months (UTC), as numbers without a name (docs/specs/skills.md#how-often-a-skill-is-used):
 *
 * GET    …/spec-projects/:projectId/skills/uses                           specs.skills.uses           specs.document.read
 * GET    …/spec-projects/:projectId/skills/:documentId/uses               specs.skills.usesOf         specs.document.read
 *
 * A skill's `name` is its folder in a repository (`.nexgile/skills/<name>/SKILL.md`): unique among the project's
 * skills (409 `name_taken`), at most 200 skills a project (422 `limit_reached`, `skills_per_project`). Its front
 * matter holds `name`, `description` (what the agent reads to decide whether the skill fits, at most 1,024
 * characters) and `category` (where the skill is suggested); the list reads them, and says what would not work.
 *
 * SSK-2.2: `rules` (`rules: [design.write]`) ties a skill to kinds of writing: the Specs agent writes that kind only
 * after it read the skill's current version in the same turn (the MCP tool error `rules_not_read`). The list says the
 * rules each skill holds (a writing-rules skill without a `rules` key holds its own kind's).
 *
 * SSK-4: a skill is shared through the organisation Skills Library (`skills-library.ts`) as a Specs-agent skill
 * (`specs_agent`). **Publish to organisation** makes a new version of the library skill of the copy's source, or of
 * the skill's name (made by the first publish), through the library's checks and review; a copy taken with **Add from
 * library** records its source (`source` `library/<skill id>`, `library`) and the version it holds. When the library
 * has a newer approved version the team did not keep, `newerVersion` says it: **Update from source** takes it whole
 * (the text before stays in the history), **Merge with mine** offers its differences from the version the copy holds
 * as agent suggestions (each passage both changed with a comment too), **Keep mine** hides the notice until the next.
 * Coding-agent skills of the library are never offered here.
 *
 * POST   …/spec-projects/:projectId/skills/:documentId/publish            specs.skills.publish            specs.document.edit
 * GET    …/spec-projects/:projectId/skills/library                        specs.skills.libraryList        specs.document.read  (the approved Specs-agent skills the project lacks)
 * POST   …/spec-projects/:projectId/skills/library                        specs.skills.addFromLibrary     specs.spec.create    (409 `skill_present`)
 * POST   …/spec-projects/:projectId/skills/:documentId/library/update     specs.skills.updateFromLibrary  specs.document.edit
 * POST   …/spec-projects/:projectId/skills/:documentId/library/merge      specs.skills.mergeLibrary       specs.document.edit
 * POST   …/spec-projects/:projectId/skills/:documentId/library/keep       specs.skills.keepLibrary        specs.document.edit
 *
 * The library's kill switch (`specs.skills_library`) turns all but Keep mine off (403 `feature_disabled`), and the
 * list then offers no library version.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { LIBRARY_SKILL_STATES, LibrarySkill, LibrarySkillVersion } from '../skills-library.ts'
import { Id, Timestamp } from './common.ts'
import { AcceptRestrictedQuery } from './specs-restricted.ts'
import { SPEC_DOCUMENT_NAME_CHARS, SpecDocumentKindSchema } from './specs.ts'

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
export const SKILL_ISSUES = ['description_required', 'description_too_long', 'category_unknown', 'front_matter_invalid', 'rules_unknown'] as const
export const SkillIssueSchema = z.enum(SKILL_ISSUES)

/** SSK-2.2: the kinds of writing a skill's `rules` may tie it to (`@nexgile/spec-model/skills` `SKILL_RULE_ACTIONS`; a test keeps them equal). */
export const SKILL_RULE_ACTIONS = ['requirements.write', 'design.write', 'work_items.write', 'knowledge.write', 'tests.write', 'feedback.write'] as const
export type SkillRuleActionName = (typeof SKILL_RULE_ACTIONS)[number]
export const SkillRuleActionSchema = z.enum(SKILL_RULE_ACTIONS)

export const SkillSummary = z.strictObject({
  id: Id,
  projectId: Id,
  /** Its folder in a repository, and what a chat names it by. */
  name: z.string().max(64),
  /** What it was called before, the last one at the end: an automation that names it so follows it on. */
  formerNames: z.array(z.string().max(64)).max(20).optional(),
  title: z.string().max(200),
  /** The front matter's description (null when there is none), cut to 4,096 characters. */
  description: z.string().max(4096).nullable(),
  category: SkillCategorySchema,
  issues: z.array(SkillIssueSchema).max(SKILL_ISSUES.length),
  /** SSK-2.2: the kinds of writing the skill is tied to, in `SKILL_RULE_ACTIONS` order (empty: none). */
  rules: z.array(SkillRuleActionSchema).max(SKILL_RULE_ACTIONS.length),
  /**
   * SSK-2: the skill Nexgile ships that this one is the project's copy of (`writing-rules/requirements`,
   * `writing-rules/design`, `writing-rules/work-items`), or null for the team's own.
   */
  source: z.string().max(101).nullable(),
  /** A writing-rules skill: edited and renamed like any other, never deleted (409 `skill_protected`). */
  protected: z.boolean(),
  /** SSK-3.1: the built-in version the copy holds (1 for a copy made before versions); null for the team's own. */
  sourceVersion: z.number().int().min(1).nullable(),
  /**
   * SSK-3.1: the higher version Nexgile ships and the team did not keep (**A newer version is available**), or null.
   * SSK-4: for a copy of a library skill, its newest approved version when higher (none while the skill is deprecated
   * or the library is turned off).
   */
  newerVersion: z.number().int().min(1).nullable(),
  /** SSK-4: the organisation library skill a copy comes from (`source` `library/<skillId>`), or null. */
  library: z
    .strictObject({
      skillId: Id,
      name: z.string().max(64),
      state: z.enum(LIBRARY_SKILL_STATES),
    })
    .nullable(),
  /** LRN-2: a copy whose text somebody of the project changed. */
  changedHere: z.boolean().optional(),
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

/** SSK-3.1: a built-in skill as **Add built-in skill** offers it. */
export const BuiltinSkillSummary = z.strictObject({
  source: z.string().max(101),
  name: z.string().max(64),
  title: z.string().max(200),
  description: z.string().max(4096),
  category: SkillCategorySchema,
  version: z.number().int().min(1),
  protected: z.boolean(),
  /** The team deleted its copy in the last 30 days. */
  deleted: z.literal(true).optional(),
})

export const BuiltinSkillList = z.strictObject({
  /** The built-in skills the project has no copy of, in the catalogue's order. */
  items: z.array(BuiltinSkillSummary).max(MAX_SKILLS_PER_PROJECT),
})

export const AddBuiltinSkillBody = z.strictObject({ source: z.string().min(3).max(101) })
/** The document's revision the person saw (409 `stale_revision` when it changed meanwhile). */
export const UpdateBuiltinSkillBody = z.strictObject({ revision: z.number().int().min(1) })
/** **Bring skills up to date**: the copies to update, each at the revision the person saw, and the sources of the skills to add. */
export const UpdateBuiltinSkillsBody = z
  .strictObject({
    update: z.array(z.strictObject({ id: Id, revision: z.number().int().min(1) })).max(MAX_SKILLS_PER_PROJECT),
    add: z.array(z.string().min(3).max(101)).max(MAX_SKILLS_PER_PROJECT),
  })
  .refine((body) => body.update.length + body.add.length > 0, 'Name at least one skill.')
/** `left`: what stays as it is, because somebody changed, kept or deleted it meanwhile or a suggestion for it waits, and what somebody else added. */
export const UpdatedBuiltinSkills = z.strictObject({ updated: z.number().int().min(0), added: z.number().int().min(0), left: z.number().int().min(0) })
/** The version the notice offered. */
export const KeepBuiltinSkillBody = z.strictObject({ version: z.number().int().min(1).max(1_000_000_000) })

export type BuiltinSkillSummary = z.infer<typeof BuiltinSkillSummary>
export type BuiltinSkillList = z.infer<typeof BuiltinSkillList>
export type UpdateBuiltinSkillsBody = z.infer<typeof UpdateBuiltinSkillsBody>
export type UpdatedBuiltinSkills = z.infer<typeof UpdatedBuiltinSkills>

/** SSK-4: the source of a copy of a library skill (`library/<skill id>`). */
export const LIBRARY_SKILL_SOURCE_PREFIX = 'library/'

/** SSK-4: a Specs-agent skill of the organisation library as **Add from library** offers it (its newest approved version). */
export const LibrarySkillOffer = z.strictObject({
  skillId: Id,
  name: z.string().max(64),
  description: z.string().max(1024).nullable(),
  version: z.number().int().min(1),
  publishedAt: Timestamp,
})

export const LibrarySkillOffers = z.strictObject({
  /** The active Specs-agent skills with an approved version that the project has no copy of, by name. */
  items: z.array(LibrarySkillOffer).max(1000),
})

export const AddLibrarySkillBody = z.strictObject({ skillId: Id })

/** The text that stood there when the person was asked (409 `stale_revision` when somebody else changed it meanwhile). */
export const PublishSkillBody = z.strictObject({ revision: z.number().int().min(1).optional() })

/** SSK-4: what **Publish to organisation** made: the library skill and its new version, and the project's skill. */
export const PublishSkillResult = z.strictObject({
  skill: SkillSummary,
  librarySkill: LibrarySkill,
  version: LibrarySkillVersion,
})

/** The library version the notice offered (409 `skill_up_to_date` when the copy holds it, or the team kept it). */
export const MergeLibrarySkillBody = z.strictObject({ version: z.number().int().min(1).max(1_000_000_000) })

/** SSK-4: what **Merge with mine** offered: the library version merged, and its suggestions on the copy. */
export const MergeLibrarySkillResult = z.strictObject({
  skill: SkillSummary,
  /** The library version the copy now holds. */
  version: z.number().int().min(1),
  /** Suggestions made (the conflicting ones included). */
  suggestions: z.number().int().min(0),
  /** Passages both the library and the project changed: each one's suggestion has a comment. */
  conflicts: z.number().int().min(0),
  /** Differences not offered: the passage changed in the document meanwhile, or the document's limits. */
  skipped: z.number().int().min(0),
})

export type LibrarySkillOffer = z.infer<typeof LibrarySkillOffer>
export type LibrarySkillOffers = z.infer<typeof LibrarySkillOffers>
export type PublishSkillResult = z.infer<typeof PublishSkillResult>
export type MergeLibrarySkillResult = z.infer<typeof MergeLibrarySkillResult>

/** EDT-8: a month, `YYYY-MM` (UTC). */
export const RatingMonth = z.string().regex(/^(20[2-9]\d)-(0[1-9]|1[0-2])$/)

export const SkillRatingsQuery = z.strictObject({
  /** The month to count (UTC); the current one when absent. */
  month: RatingMonth.optional(),
})

/** EDT-8: the ratings of one skill's comments in the month; `skill` null for comments whose answer used no skill. */
export const SkillRatingRow = z.strictObject({
  skill: z
    .strictObject({
      id: Id,
      /** Null once the skill's document is gone. */
      name: z.string().max(64).nullable(),
      title: z.string().max(200).nullable(),
      deleted: z.boolean(),
    })
    .nullable(),
  up: z.number().int().min(0),
  down: z.number().int().min(0),
})

export const SkillRatings = z.strictObject({
  month: RatingMonth,
  /** Most rated first, then by title; the row without a skill last. A comment of an answer that used two skills counts for both. */
  items: z.array(SkillRatingRow).max(MAX_SKILLS_PER_PROJECT * 5 + 1),
  /** Each rated thread once. */
  total: z.strictObject({ up: z.number().int().min(0), down: z.number().int().min(0) }),
})

export type SkillRatingRow = z.infer<typeof SkillRatingRow>
export type SkillRatings = z.infer<typeof SkillRatings>

const Count = z.number().int().min(0)

/** LRN-2: the months that are counted, the current one among them. */
export const SKILL_USE_MONTHS = 12

export const SKILL_USE_ROWS = MAX_SKILLS_PER_PROJECT * 5

/** LRN-2: what the project holds that one of its skills would work on, for the suggestion of a skill that nobody uses. */
export const SKILL_USE_FACTS = ['linked_pages', 'specs_without_tests', 'new_feedback', 'open_themes', 'open_items', 'items_without_phase'] as const
export type SkillUseFact = (typeof SKILL_USE_FACTS)[number]

/** LRN-2: how often one skill was used. `up` and `down`: the ratings of the agent's comments in the same months. */
export const SkillUseRow = z.strictObject({
  skill: z.strictObject({
    id: Id,
    /** Null once the skill is deleted for good. */
    name: z.string().max(64).nullable(),
    title: z.string().max(200).nullable(),
    deleted: z.boolean(),
  }),
  /** One number for each of `months`. */
  uses: z.array(Count).length(SKILL_USE_MONTHS),
  /** How many different people asked for it in the current month. */
  people: Count,
  up: Count,
  down: Count,
})

export const SkillUseList = z.strictObject({
  /** Oldest first, the current one last (UTC). */
  months: z.array(RatingMonth).length(SKILL_USE_MONTHS),
  /** Every skill of the project, then those of these months that are deleted. */
  items: z.array(SkillUseRow).max(SKILL_USE_ROWS),
  /** A skill that nobody used in these months, with what the project has for it. */
  suggestion: z.strictObject({ skillId: Id, fact: z.enum(SKILL_USE_FACTS), count: z.number().int().min(1) }).nullable(),
})

/** LRN-2: a month of one skill: in answers to people, in runs of automations, in other work of agents, in test runs. */
export const SkillUseMonth = z.strictObject({ month: RatingMonth, chat: Count, automation: Count, job: Count, test: Count, people: Count })

/** Characters of a reason that is answered: its first line, without Markdown. */
export const SKILL_REASON_MAX_CHARS = 400

export const SkillUses = z.strictObject({
  months: z.array(SkillUseMonth).length(SKILL_USE_MONTHS),
  /** The automations whose runs used it, most uses first. */
  automations: z.array(z.strictObject({ id: Id, name: z.string(), uses: z.number().int().min(1) })).max(20),
  ratings: z.strictObject({
    up: Count,
    down: Count,
    /** What people wrote with a rating, newest first. */
    reasons: z
      .array(
        z.strictObject({
          threadId: Id,
          document: z.strictObject({
            documentId: Id,
            kind: SpecDocumentKindSchema,
            /** Of a document of the project itself. */
            name: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
            title: z.string(),
            specSlug: z.string().max(200).nullable(),
          }),
          rating: z.enum(['up', 'down']),
          text: z.string().min(1).max(2 * SKILL_REASON_MAX_CHARS),
          at: Timestamp,
        }),
      )
      .max(20),
  }),
})

export type SkillUseRow = z.infer<typeof SkillUseRow>
export type SkillUseList = z.infer<typeof SkillUseList>
export type SkillUseMonth = z.infer<typeof SkillUseMonth>
export type SkillUses = z.infer<typeof SkillUses>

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
  'specs.skills.ratings': defineRoute({
    id: 'specs.skills.ratings',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/ratings',
    params: ProjectParams,
    query: SkillRatingsQuery,
    response: SkillRatings,
    auth: 'session',
    scope: 'org',
  }),
  'specs.skills.uses': defineRoute({
    id: 'specs.skills.uses',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/uses',
    params: ProjectParams,
    response: SkillUseList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.skills.usesOf': defineRoute({
    id: 'specs.skills.usesOf',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/:documentId/uses',
    params: SkillParams,
    response: SkillUses,
    auth: 'session',
    scope: 'org',
  }),
  'specs.skills.builtinList': defineRoute({
    id: 'specs.skills.builtinList',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/builtin',
    params: ProjectParams,
    response: BuiltinSkillList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.skills.addBuiltin': defineRoute({
    id: 'specs.skills.addBuiltin',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/builtin',
    params: ProjectParams,
    body: AddBuiltinSkillBody,
    response: SkillSummary,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.skills.updateBuiltins': defineRoute({
    id: 'specs.skills.updateBuiltins',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/builtin/update',
    params: ProjectParams,
    body: UpdateBuiltinSkillsBody,
    response: UpdatedBuiltinSkills,
    auth: 'session',
    scope: 'org',
  }),
  'specs.skills.updateBuiltin': defineRoute({
    id: 'specs.skills.updateBuiltin',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/:documentId/builtin/update',
    params: SkillParams,
    body: UpdateBuiltinSkillBody,
    response: SkillSummary,
    auth: 'session',
    scope: 'org',
  }),
  'specs.skills.keepBuiltin': defineRoute({
    id: 'specs.skills.keepBuiltin',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/:documentId/builtin/keep',
    params: SkillParams,
    body: KeepBuiltinSkillBody,
    response: SkillSummary,
    auth: 'session',
    scope: 'org',
  }),
  'specs.skills.publish': defineRoute({
    id: 'specs.skills.publish',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/:documentId/publish',
    params: SkillParams,
    query: AcceptRestrictedQuery,
    body: PublishSkillBody.optional(),
    response: PublishSkillResult,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.skills.libraryList': defineRoute({
    id: 'specs.skills.libraryList',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/library',
    params: ProjectParams,
    response: LibrarySkillOffers,
    auth: 'session',
    scope: 'org',
  }),
  'specs.skills.addFromLibrary': defineRoute({
    id: 'specs.skills.addFromLibrary',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/library',
    params: ProjectParams,
    body: AddLibrarySkillBody,
    response: SkillSummary,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.skills.updateFromLibrary': defineRoute({
    id: 'specs.skills.updateFromLibrary',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/:documentId/library/update',
    params: SkillParams,
    body: UpdateBuiltinSkillBody,
    response: SkillSummary,
    auth: 'session',
    scope: 'org',
  }),
  'specs.skills.mergeLibrary': defineRoute({
    id: 'specs.skills.mergeLibrary',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/:documentId/library/merge',
    params: SkillParams,
    body: MergeLibrarySkillBody,
    response: MergeLibrarySkillResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.skills.keepLibrary': defineRoute({
    id: 'specs.skills.keepLibrary',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skills/:documentId/library/keep',
    params: SkillParams,
    body: KeepBuiltinSkillBody,
    response: SkillSummary,
    auth: 'session',
    scope: 'org',
  }),
} as const
