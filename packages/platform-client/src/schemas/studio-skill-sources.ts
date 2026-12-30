/**
 * Skills from any Git address (BLD-7, docs/agents/skills.md): which addresses an organisation allows, where a skill came from, and what the daily look
 * at that place has found. The routes are in `studio-skill-source-routes.ts` and `studio-skills.ts`.
 */
import { z } from 'zod'
import { BIDI_CONTROLS_MESSAGE, noBidiControls, Timestamp } from './common.ts'
import { StudioPerson } from './studio-projects.ts'

export const STUDIO_SKILL_SOURCE_LIMITS = {
  /** Characters of a link that a person pastes. */
  address: 2_000,
  /** Lines of the list of allowed addresses, and characters of each. */
  allowed: 100,
  allowedLine: 300,
  reason: 200,
  /** Skills that come in, or are decided about, with one press. */
  atOnce: 100,
  /** Characters of all texts that a comparison with a newer version sends. A file beyond that is named without its text. */
  shownCharacters: 4_000_000,
} as const
const L = STUDIO_SKILL_SOURCE_LIMITS

/** The languages of the ready skills (BLD-6). The agent answers in the language in which somebody writes to it. */
export const STUDIO_READY_LANGUAGES = ['en', 'de'] as const
export type StudioReadyLanguage = (typeof STUDIO_READY_LANGUAGES)[number]

const Count = z.number().int().min(0)
const line = (max: number) => z.string().trim().min(1).max(max).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).refine((text) => !/\p{Cc}/u.test(text), 'must not contain control characters')

// ── which addresses are allowed ──────────────────────────────────────────────

/** `none`: no repository but the connected ones. `list`: what stands below one of its lines. `all`: every address on the internet. */
export const STUDIO_ADDRESS_RULES = ['none', 'list', 'all'] as const
export type StudioAddressRule = (typeof STUDIO_ADDRESS_RULES)[number]

export const StudioSkillAddresses = z.strictObject({
  rule: z.enum(STUDIO_ADDRESS_RULES),
  /** A server, or what stands on it: `github.com/acme`, `git.acme.example`. Kept also while the rule is another one. */
  list: z.array(z.string()),
  /** Counts the changes. A change names the one that the person saw. */
  number: Count,
  reason: z.string(),
  changedBy: StudioPerson.nullable(),
  changedAt: Timestamp.nullable(),
  /** Whether the person may change it: an Owner or an Admin. */
  mayChange: z.boolean(),
})
export type StudioSkillAddresses = z.infer<typeof StudioSkillAddresses>

export const StudioSkillAddressesNew = z.strictObject({
  /** `number` as the page showed it. 409 `newer_version` when somebody changed it meanwhile. */
  base: Count,
  rule: z.enum(STUDIO_ADDRESS_RULES),
  list: z.array(line(L.allowedLine)).max(L.allowed).default([]),
  /** Why, for the audit log. */
  reason: line(L.reason),
}).refine(({ rule, list }) => rule !== 'list' || list.length > 0, { path: ['list'], message: 'Name at least one address, such as github.com/acme.' })
export type StudioSkillAddressesNew = z.input<typeof StudioSkillAddressesNew>

// ── where a skill came from ──────────────────────────────────────────────────

export const STUDIO_GIT_HOSTS = ['github', 'gitlab', 'bitbucket', 'azure_devops'] as const

/** `default`: the default branch, whatever it is called. A `commit` names no branch: a newer one is looked for on the default branch. */
export const STUDIO_SKILL_REFS = ['default', 'branch', 'tag', 'commit'] as const
export const StudioSkillRef = z.strictObject({ kind: z.enum(STUDIO_SKILL_REFS), /** Null: a default branch whose name nobody knows. */ name: z.string().max(250).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).nullable() })
export type StudioSkillRef = z.infer<typeof StudioSkillRef>

/** `free`, or with `conditions`, or its words `forbid` a company to use it; `unknown`: there is one that is not known here; `none`: there is none. A help, and no advice of a lawyer. */
export const STUDIO_LICENCE_KINDS = ['free', 'conditions', 'forbids', 'unknown', 'none'] as const
export const StudioSkillLicence = z.strictObject({ kind: z.enum(STUDIO_LICENCE_KINDS), /** `MIT`. Empty: it has no name that is known here. */ name: z.string(), /** Seen from the repository. Null: the head of the skill says it, or nothing does. */ file: z.string().nullable() })
export type StudioSkillLicence = z.infer<typeof StudioSkillLicence>

/**
 * Why there may be nothing newer, or why somebody should look twice:
 *
 * - `away`: the host does not answer, since `since`. `busy`: it asks us to wait. The next look tries again by itself.
 * - `gone`: there is no repository at this address that everybody may read, any more.
 * - `renamed`: it has another name now, `to`. `other_owner`: it belongs to somebody else now, `to`.
 * - `other_history`: the commit that was taken is not in it any more. Somebody wrote its history anew, or it is another repository with the same name.
 * - `no_ref`: the branch or the tag is gone. `no_folder`: the folder is gone, or it is no skill any more.
 * - `tag_moved`: the tag stands at another commit than before.
 * - `not_allowed`: the organisation does not allow this address any more, so nobody asks there.
 * - `not_connected`: the repository is not connected any more.
 * - `unreadable`: the newer version has a mistake, and cannot come in.
 */
export const STUDIO_SOURCE_PROBLEMS = ['away', 'busy', 'gone', 'renamed', 'other_owner', 'other_history', 'no_ref', 'no_folder', 'tag_moved', 'not_allowed', 'not_connected', 'unreadable'] as const
export type StudioSourceProblem = (typeof STUDIO_SOURCE_PROBLEMS)[number]

/** Whether something was changed here since: nothing, or in other places than the newer version, or in the same ones, where a person chooses. */
export const STUDIO_OWN_CHANGES = ['none', 'apart', 'against'] as const
export type StudioOwnChanges = (typeof STUDIO_OWN_CHANGES)[number]

/** What a skill follows, and what the last look there has found. */
export const StudioSkillFollows = z.strictObject({
  /** `acme/skills`. */
  repository: z.string(),
  /** Its page. */
  url: z.string().nullable(),
  host: z.enum(STUDIO_GIT_HOSTS).nullable(),
  /** It is a connected repository, and read as one. */
  isConnected: z.boolean(),
  ref: StudioSkillRef,
  folder: z.string(),
  /** When somebody could look there last. */
  lookedAt: Timestamp.nullable(),
  /** A newer version than the one that was taken. Nothing of it is in the library before a person takes it. */
  newer: z.strictObject({
    commit: z.string(),
    /** The tag that it has, when that is another one than before. */
    tag: z.string().nullable(),
    since: Timestamp,
    /** Files that are different, and lines in them that came or went. */
    files: Count,
    lines: Count,
    /** Null: the skill was changed here since the look, so nobody has compared the two yet. */
    own: z.enum(STUDIO_OWN_CHANGES).nullable(),
    /** Kinds of things that a person has to have seen, such as an order that hides. */
    marked: Count,
  }).nullable(),
  problem: z.strictObject({ code: z.enum(STUDIO_SOURCE_PROBLEMS), since: Timestamp, to: z.string().nullable() }).nullable(),
})
export type StudioSkillFollows = z.infer<typeof StudioSkillFollows>
