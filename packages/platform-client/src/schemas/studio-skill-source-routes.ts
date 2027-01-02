/**
 * The routes of skills from a Git address (BLD-7, docs/agents/skills.md). What is at an address says `studio.skills.look` (`studio-skills.ts`). From
 * there several skills come in with one press, wait together, and are decided about together. Once a day somebody looks whether their source has a
 * newer version; a person compares it and takes it, and it waits again.
 *
 * Under /api/v1/orgs/:orgId/studio, behind the switch `studio.gaps.lib`:
 *
 * GET    /skill-addresses            studio.skills.addresses      studio.project.view
 * PUT    /skill-addresses            studio.skills.allow          org.update
 * POST   /skills/take                studio.skills.take           studio.package.edit
 * POST   /skills/decide              studio.skills.decideAll      studio.skill.approve
 * GET    /skills/:textId/together    studio.skills.together       studio.project.view
 * POST   /skills/:textId/look        studio.skills.lookAgain      studio.package.edit
 * GET    /skills/:textId/newer       studio.skills.newer          studio.package.edit
 * POST   /skills/:textId/newer       studio.skills.takeNewer      studio.package.edit
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { StudioMessage, StudioPerson, StudioProjectTitle, StudioUnitForNew } from './studio-projects.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'
import { STUDIO_OWN_CHANGES, STUDIO_SKILL_SOURCE_LIMITS as L, StudioSkillAddresses, StudioSkillAddressesNew, StudioSkillLicence, StudioSkillRef } from './studio-skill-sources.ts'
import { STUDIO_SKILL_APPROVALS, STUDIO_SKILL_LIMITS, STUDIO_SKILL_NOTICES, STUDIO_SKILL_STATES, StudioSkill, StudioSkillAddress, StudioSkillCommit, StudioSkillFolder, StudioSkillName, StudioSkillNotice, StudioSkillOwnerSaid, StudioSkillReason, StudioSkillVersionNumber as Version } from './studio-skills.ts'

const Count = z.number().int().min(0)

// ── several at once ──────────────────────────────────────────────────────────

export const StudioSkillsTake = z.strictObject({
  /** Where the look has found them: the address as it was given, or a connected repository. */
  from: z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('address'), address: StudioSkillAddress }), z.strictObject({ kind: z.literal('git'), repositoryId: Id })]),
  /** `ref` and `commit` of the look. */
  ref: StudioSkillRef,
  commit: StudioSkillCommit,
  skills: z.array(z.strictObject({
    folder: StudioSkillFolder,
    title: StudioProjectTitle,
    /** The name of its folder here. Without one, its own. 409 `name_taken` when another skill has it. */
    name: StudioSkillName.optional(),
    /** It becomes a version of this skill. `base`: the newest version that the person saw. */
    version: z.strictObject({ id: Id, base: Version }).optional(),
  })).min(1).max(L.atOnce).refine((skills) => new Set(skills.map(({ folder }) => folder)).size === skills.length, 'One folder stands there twice.'),
  /** Who answers for the new ones: without a word, whoever takes them in. */
  owner: StudioSkillOwnerSaid.optional(),
  note: StudioMessage.default(''),
  unitId: StudioUnitForNew,
})
export type StudioSkillsTake = z.input<typeof StudioSkillsTake>

/** In the order in which they were asked for. All of them come in, or none. */
export const StudioSkillsTaken = z.strictObject({ skills: z.array(z.strictObject({ folder: z.string(), id: Id, name: z.string(), version: Version, /** The library had it already, with the same files. */ wasThere: z.boolean() })) })
export type StudioSkillsTaken = z.infer<typeof StudioSkillsTaken>

export const StudioSkillsDecide = z.strictObject({
  decision: z.enum(['approve', 'refuse']),
  skills: z.array(z.strictObject({
    id: Id,
    version: Version,
    /** The kinds of notices that the person has seen in it. 409 `not_seen` when a marked one is missing. */
    seen: z.array(z.enum(STUDIO_SKILL_NOTICES)).max(STUDIO_SKILL_NOTICES.length).default([]),
  })).min(1).max(L.atOnce).refine((skills) => new Set(skills.map(({ id }) => id)).size === skills.length, 'One skill stands there twice.'),
  reason: StudioSkillReason,
}).refine(({ decision, reason }) => decision === 'approve' || reason !== '', { path: ['reason'], message: 'Say why, so that whoever wrote it can repair it.' })
export type StudioSkillsDecide = z.input<typeof StudioSkillsDecide>
export const StudioSkillsDecided = z.strictObject({ skills: z.array(z.strictObject({ id: Id, version: Version, state: z.enum(STUDIO_SKILL_STATES) })) })
export type StudioSkillsDecided = z.infer<typeof StudioSkillsDecided>

/** All that came in with this skill in one press and still waits, itself first. One that came alone stands alone. */
export const StudioSkillsTogether = z.strictObject({
  /** Null: it did not come from a repository. */
  from: z.strictObject({ repository: z.string(), url: z.string().nullable(), commit: z.string() }).nullable(),
  writtenBy: StudioPerson.nullable(),
  writtenAt: Timestamp,
  skills: z.array(z.strictObject({
    id: Id, name: z.string(), title: z.string(), description: z.string(), version: Version, /** The approved version that projects have until then. */ before: Version.nullable(),
    files: Count, programs: Count, sizeBytes: Count, notices: z.array(StudioSkillNotice), licence: StudioSkillLicence.nullable(), mayDecide: z.enum(STUDIO_SKILL_APPROVALS),
  })),
})
export type StudioSkillsTogether = z.infer<typeof StudioSkillsTogether>

// ── a newer version ──────────────────────────────────────────────────────────

export const STUDIO_NEWER_CHANGES = ['new', 'gone', 'changed'] as const
/** The files of a newer version beside those that are here: only what would be different, `SKILL.md` first. */
export const STUDIO_NEWER_FILES = z.array(z.strictObject({
  path: z.string(),
  change: z.enum(STUDIO_NEWER_CHANGES),
  /** Lines that come and go. 0 of both: it is no text. */
  added: Count,
  removed: Count,
  /** `against`: somebody changed the same places here, and chooses: the new ones, or the own ones, with all else that is new. */
  own: z.enum(STUDIO_OWN_CHANGES),
  isProgram: z.boolean(),
  /** As it is here, as it would be, and with `against` as it would be with the own places. Null: there is none, or it has no room in this answer (`isLong`). */
  before: z.string().nullable(),
  after: z.string().nullable(),
  kept: z.string().nullable(),
  isLong: z.boolean(),
}))
/** Whose places count in a file that somebody changed here as well. */
export const STUDIO_SIDES = z.array(z.strictObject({ path: z.string().min(1).max(STUDIO_SKILL_LIMITS.path), side: z.enum(['new', 'own']) })).max(STUDIO_SKILL_LIMITS.files).default([])

export const StudioSkillNewer = z.strictObject({
  commit: z.string(),
  url: z.string().nullable(),
  ref: StudioSkillRef,
  since: Timestamp,
  /** The version of the library that it is compared with, and the newest number, which `takeNewer` names. */
  version: Version,
  base: Version,
  /** Only what would be different, `SKILL.md` first. */
  files: STUDIO_NEWER_FILES,
  own: z.enum(STUDIO_OWN_CHANGES),
  /** What a look at the newer version finds, in all of its files. */
  notices: z.array(StudioSkillNotice),
  /** Null: a connected repository. */
  licence: StudioSkillLicence.nullable(),
  licenceBefore: StudioSkillLicence.nullable(),
})
export type StudioSkillNewer = z.infer<typeof StudioSkillNewer>

export const StudioSkillTakeNewer = z.strictObject({
  base: Version,
  /** The commit that was compared. 409 `newer_source` when a still newer one is known. */
  commit: StudioSkillCommit,
  /** Whose places count in the files with `against`. 409 `own_changes` with their paths when one is missing. */
  choices: STUDIO_SIDES,
  note: StudioMessage.default(''),
})
export type StudioSkillTakeNewer = z.input<typeof StudioSkillTakeNewer>

const STUDIO = '/api/v1/orgs/:orgId/studio'
const SKILL = `${STUDIO}/skills/:textId` as const
const ofOrg = z.strictObject({ orgId: Id })
const ofSkill = z.strictObject({ orgId: Id, textId: Id })

export const STUDIO_SKILL_SOURCE_ROUTES = {
  'studio.skills.addresses': defineRoute({ ...studioRead, id: 'studio.skills.addresses', method: 'GET', path: `${STUDIO}/skill-addresses`, params: ofOrg, response: StudioSkillAddresses }),
  'studio.skills.allow': defineRoute({ ...studioPeople('settings'), id: 'studio.skills.allow', method: 'PUT', repeatable: true, path: `${STUDIO}/skill-addresses`, params: ofOrg, body: StudioSkillAddressesNew, response: StudioSkillAddresses }),
  'studio.skills.take': defineRoute({ ...studioWrite, id: 'studio.skills.take', method: 'POST', path: `${STUDIO}/skills/take`, params: ofOrg, body: StudioSkillsTake, response: StudioSkillsTaken, idempotency: 'supported' }),
  'studio.skills.decideAll': defineRoute({ ...studioPeople('skills'), id: 'studio.skills.decideAll', method: 'POST', path: `${STUDIO}/skills/decide`, params: ofOrg, body: StudioSkillsDecide, response: StudioSkillsDecided, idempotency: 'supported' }),
  'studio.skills.together': defineRoute({ ...studioRead, id: 'studio.skills.together', method: 'GET', path: `${SKILL}/together`, params: ofSkill, response: StudioSkillsTogether }),
  'studio.skills.lookAgain': defineRoute({ ...studioWrite, id: 'studio.skills.lookAgain', method: 'POST', repeatable: true, path: `${SKILL}/look`, params: ofSkill, response: StudioSkill }),
  'studio.skills.newer': defineRoute({ ...studioWrite, id: 'studio.skills.newer', method: 'GET', path: `${SKILL}/newer`, params: ofSkill, response: StudioSkillNewer }),
  'studio.skills.takeNewer': defineRoute({ ...studioWrite, id: 'studio.skills.takeNewer', method: 'POST', path: `${SKILL}/newer`, params: ofSkill, body: StudioSkillTakeNewer, response: StudioSkill, idempotency: 'supported' }),
} as const
