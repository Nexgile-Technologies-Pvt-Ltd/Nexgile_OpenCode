/**
 * The library of skills of an organisation (LIB-2, docs/agents/skills.md): how something is done, written once: a text, its files, and small
 * programs that run in a sealed box. It stands on the shared texts (`studio-texts.ts`): a skill is a shared text that can have files beside it,
 * with the same id, and `/projects/:projectId/texts` takes it into a project with all of them.
 *
 * What comes in waits. Somebody else than its writer looks at it and approves it, and before that no project can take it. What the look has
 * found and a person has to know (`STUDIO_SKILL_MARKED`) is named in the approval, so nobody approves it without having seen it.
 *
 * Under /api/v1/orgs/:orgId/studio, behind the switch `studio.gaps.lib`:
 *
 * GET    /skills                                    studio.skills.list      studio.project.view
 * POST   /skills                                    studio.skills.create    studio.package.edit
 * POST   /skills/look                               studio.skills.look      studio.package.edit
 * GET    /skills/:textId                            studio.skills.get       studio.project.view
 * PATCH  /skills/:textId                            studio.skills.change    studio.package.edit
 * POST   /skills/:textId/versions                   studio.skills.write     studio.package.edit
 * GET    /skills/:textId/versions/:version/file     studio.skills.file      studio.project.view
 * POST   /skills/:textId/versions/:version/decide   studio.skills.decide    studio.skill.approve
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_TEXT_READ, StudioMessage, StudioPerson, StudioProjectTitle, StudioUnitForNew, StudioUnitOfThing } from './studio-projects.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'
import { STUDIO_GIT_HOSTS, STUDIO_READY_LANGUAGES, STUDIO_SKILL_SOURCE_LIMITS, StudioSkillFollows, StudioSkillLicence, StudioSkillRef } from './studio-skill-sources.ts'
import { STUDIO_TEXT_LIMITS, StudioTextUse } from './studio-texts.ts'

export const STUDIO_SKILL_LIMITS = {
  /** Skills of an organisation, the shared texts among them. */
  skills: 1_000,
  /** Files of a skill with its text, and bytes of all of them, as `PACKAGE_LIMITS` of `@nexgile/agent-spec` says. */
  files: 201,
  bytes: 10 * 1024 * 1024,
  /** Characters of a path below the folder of the skill. */
  path: 150,
  /** Bytes of the files beside the texts, in all kept versions of all skills. */
  storedBytes: 1024 * 1024 * 1024,
  /** Projects that one skill names, when it is not for everybody. */
  projects: 500,
  /** Skills that are proposed for new projects: whoever makes one sees all of them. */
  proposed: 100,
  /** Skills that one folder of a repository shows. */
  found: 100,
  /** Characters of the folder in a repository, and of the name of a branch or a tag. */
  folder: 500,
  ref: 250,
  role: 64,
  zipName: 200,
  reason: 500,
  /** What was sent: 10 MB of files, as Base64 in JSON. */
  requestBytes: 16 * 1024 * 1024,
} as const
const L = STUDIO_SKILL_LIMITS

/** What a person has to have seen before a version can be approved: `MARKED_NOTICES` of `@nexgile/agent-spec/skills`, which has a sentence for each. */
export const STUDIO_SKILL_MARKED = ['secret', 'address', 'unseen_sign', 'unseen_text', 'coded', 'wrong_order', 'wants_all', 'program_elsewhere', 'other_kind', 'macro', 'no_licence', 'licence_forbids', 'commit_elsewhere'] as const
/** And what is good to know: `OTHER_NOTICES`. */
export const STUDIO_SKILL_NOTICES = [...STUDIO_SKILL_MARKED, 'not_for_the_box', 'not_in_the_box', 'needs_network', 'unreadable_program', 'gives_no_tools', 'file_missing', 'licence_unknown'] as const

const Count = z.number().int().min(0)
export const StudioSkillVersionNumber = z.number().int().min(1).max(STUDIO_TEXT_LIMITS.versionNumber)
const Version = StudioSkillVersionNumber
const line = (max: number) => z.string().trim().min(1).max(max).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).refine((text) => !/\p{Cc}/u.test(text), 'must not contain control characters')
const Path = z.string().min(1).max(L.path)
export const StudioSkillCommit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, 'must be the whole id of a commit')
const Commit = StudioSkillCommit
export const StudioSkillFolder = z.string().max(L.folder).regex(/^(?!\/)(?!.*\/$)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\\\u0000-\u001f]*$/, 'must be a folder of the repository, such as "skills/letters", or empty for all of it')
const Folder = StudioSkillFolder
/** A link to a repository, or to a folder, a branch, a tag, a commit or a file of it, as it stands in the browser. */
export const StudioSkillAddress = line(STUDIO_SKILL_SOURCE_LIMITS.address)

/** One place in one file. It never holds what was found there. */
export const StudioSkillNotice = z.strictObject({ code: z.enum(STUDIO_SKILL_NOTICES), file: z.string(), /** From 1. */ line: Count.optional(), what: z.string().optional() })
export type StudioSkillNotice = z.infer<typeof StudioSkillNotice>

/** Who answers for a skill: a person, or a role such as `finance-head`. */
export const StudioSkillOwner = z.union([z.strictObject({ person: StudioPerson }), z.strictObject({ role: z.string() })])
export type StudioSkillOwner = z.infer<typeof StudioSkillOwner>

/** Where a version came from. */
export const StudioSkillSource = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('hand') }),
  z.strictObject({ kind: z.literal('zip'), name: z.string() }),
  z.strictObject({ kind: z.literal('git'), /** `owner/name`, as it was called then. */ repository: z.string(), commit: z.string(), folder: z.string(), /** The page of the commit, when the host has one. */ url: z.string().nullable(),
    /** What the person chose there (BLD-7). Without it: nobody kept it. */
    ref: StudioSkillRef.optional(),
    /** The page of a repository that is not connected: it was read as everybody can read it. With the licence that was found. */
    address: z.string().optional(), licence: StudioSkillLicence.optional() }),
  /** One of the ready skills that come with the service (BLD-6), in one of its languages. */
  z.strictObject({ kind: z.literal('ready'), id: z.string(), version: z.string(), language: z.enum(STUDIO_READY_LANGUAGES) }),
])
export type StudioSkillSource = z.infer<typeof StudioSkillSource>

export const STUDIO_SKILL_AUDIENCES = ['everybody', 'projects'] as const

export const StudioSkillInfo = z.strictObject({
  id: Id,
  /** The name of its folder in every project, and what an agent calls it. It never changes. */
  name: z.string(),
  /** Those of the newest approved version, and before the first one of the version that waits. */
  title: z.string(),
  description: z.string(),
  /** The newest approved version. Null: nobody has approved one yet, and no project can take it. */
  version: Version.nullable(),
  /** A newer version that waits for somebody to look at it. */
  waiting: Version.nullable(),
  /** With the text. */
  files: Count,
  programs: Count,
  sizeBytes: Count,
  source: z.enum(['hand', 'zip', 'git', 'ready']),
  owner: StudioSkillOwner.nullable(),
  /** `projects`: only some projects may take it. */
  audience: z.enum(STUDIO_SKILL_AUDIENCES),
  writtenAt: Timestamp,
  /** Projects that have it, how many of them have an older version, and the oldest one among these. */
  projects: Count,
  older: Count,
  oldest: Version.nullable(),
  unit: StudioUnitOfThing.optional(),
  /** It is proposed for new projects, whose agents read it like this (LIB-3). */
  proposed: z.enum(STUDIO_TEXT_READ).optional(),
  /** The place in a repository where somebody looks once a day for a newer version (BLD-7). */
  follows: StudioSkillFollows.optional(),
  /** Its newest version is a copy of this ready skill (BLD-6). `newer`: the version that a person can take now. */
  ready: z.strictObject({ id: z.string(), version: z.string(), language: z.enum(STUDIO_READY_LANGUAGES), newer: z.string().nullable() }).optional(),
})
export type StudioSkillInfo = z.infer<typeof StudioSkillInfo>

export const StudioSkillList = z.strictObject({ skills: z.array(StudioSkillInfo), limit: Count, /** Projects that the person sees: a skill that all of them have says so. */ projects: Count, /** The ready skills that come with the service (BLD-6). Left out by one from before them. */ ready: Count.optional() })
export type StudioSkillList = z.infer<typeof StudioSkillList>

export const StudioSkillFile = z.strictObject({
  /** Seen from the folder of the skill. `SKILL.md` comes first. */
  path: z.string(),
  sizeBytes: Count,
  /** Of the bytes themselves. */
  sha256: z.string(),
  isProgram: z.boolean(),
  /** In which language the sealed box runs it. Null: it never runs. */
  runsIn: z.enum(['python', 'javascript']).nullable(),
})
export type StudioSkillFile = z.infer<typeof StudioSkillFile>

export const STUDIO_SKILL_STATES = ['open', 'waits', 'refused'] as const
export const StudioSkillVersion = z.strictObject({
  version: Version,
  /** `open`: approved, or written before approvals began. */
  state: z.enum(STUDIO_SKILL_STATES),
  title: z.string(),
  /** What is new in it, in the words of who wrote it. */
  note: z.string(),
  files: Count,
  sizeBytes: Count,
  source: StudioSkillSource,
  writtenBy: StudioPerson.nullable(),
  writtenAt: Timestamp,
  decidedBy: StudioPerson.nullable(),
  decidedAt: Timestamp.nullable(),
  /** Why it was refused, or what was said with the approval. */
  reason: z.string(),
})
export type StudioSkillVersion = z.infer<typeof StudioSkillVersion>

export const STUDIO_SKILL_APPROVALS = ['yes', 'own_work', 'no_right', 'overtaken', 'decided'] as const
export const StudioSkill = z.strictObject({
  skill: StudioSkillInfo,
  /** The version that was asked for, or the newest one that is approved or waits. */
  shown: StudioSkillVersion.extend({
    description: z.string(),
    list: z.array(StudioSkillFile),
    /** The whole `SKILL.md`. */
    text: z.string(),
    notices: z.array(StudioSkillNotice),
    /**
     * Whether the person can approve or refuse it. `own_work`: they wrote something in it that nobody has approved, so somebody else decides.
     * `overtaken`: a newer version is there.
     */
    mayDecide: z.enum(STUDIO_SKILL_APPROVALS),
  }),
  /** The newest one first. */
  versions: z.array(StudioSkillVersion),
  /** By their titles, those with an older version first. */
  uses: z.array(StudioTextUse),
  /** More projects that have it and that the person does not see, because they are only for their own people. Only for who may delete it, else 0. */
  unseen: Count,
  /** The projects that may take it, when only some may: those that the person sees. */
  shares: z.array(z.strictObject({ id: Id, title: z.string() })),
  /** Whether the person may write a version, say who answers for it, and share it. */
  mayChange: z.boolean(),
})
export type StudioSkill = z.infer<typeof StudioSkill>

export const StudioSkillFileContent = z.strictObject({
  path: z.string(),
  /** The text, or the bytes as Base64 behind `data:application/octet-stream;base64,` (`wordsOf` of `@nexgile/agent-spec/files`). */
  content: z.string(),
  sha256: z.string(),
  sizeBytes: Count,
})
export type StudioSkillFileContent = z.infer<typeof StudioSkillFileContent>

const Files = z.array(z.strictObject({ path: Path, content: z.string() })).max(L.files)
/** What comes in. */
export const StudioSkillGiven = z.discriminatedUnion('kind', [
  /** By hand: the files that are new or changed, and the paths that go. `SKILL.md` is one of them. The rest stays as it is in the version `from`. */
  z.strictObject({ kind: z.literal('hand'), files: Files, deleted: z.array(Path).max(L.files).default([]) }),
  /** The whole folder of a skill, from a zip or as one file. `name`: how the file is called. */
  z.strictObject({ kind: z.literal('zip'), name: line(L.zipName), files: Files.min(1) }),
  /** A folder of a connected repository, as it is at this commit. */
  z.strictObject({ kind: z.literal('git'), repositoryId: Id, commit: Commit, folder: Folder, /** What the look was for (BLD-7): a newer version is looked for there. Without it, on the default branch. */ ref: StudioSkillRef.optional() }),
])
export type StudioSkillGiven = z.input<typeof StudioSkillGiven>

export const StudioSkillOwnerSaid = z.union([z.strictObject({ personId: Id }), z.strictObject({ role: line(L.role) })])
const OwnerSaid = StudioSkillOwnerSaid
/** The name of the folder: small letters, digits and "-". */
export const StudioSkillName = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/, 'must be small letters, digits and "-", and begin with a letter')
const Name = StudioSkillName

export const StudioSkillNew = z.strictObject({
  title: StudioProjectTitle,
  /** The name of its folder. Without one, that of what came in, or one made from the title. 409 `name_taken` when another skill has it. */
  name: Name.optional(),
  given: StudioSkillGiven,
  /** Who answers for it: without a word, whoever takes it in. */
  owner: OwnerSaid.optional(),
  note: StudioMessage.default(''),
  unitId: StudioUnitForNew,
})
export type StudioSkillNew = z.input<typeof StudioSkillNew>

export const StudioSkillWrite = z.strictObject({
  /** The newest version that the person saw, whatever became of it. 409 `newer_version` when somebody wrote another one meanwhile. */
  base: Version,
  /** The version that was changed by hand: without a word, `base`. */
  from: Version.optional(),
  /** Without one, the title stays. */
  title: StudioProjectTitle.optional(),
  given: StudioSkillGiven,
  note: StudioMessage.default(''),
})
export type StudioSkillWrite = z.input<typeof StudioSkillWrite>

/** A refusal says why. */
export const StudioSkillReason = z.string().trim().max(L.reason).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).default('')
export const StudioSkillDecide = z.strictObject({
  decision: z.enum(['approve', 'refuse']),
  /** The kinds of notices that the person has seen. 409 `not_seen` when a marked one is missing. */
  seen: z.array(z.enum(STUDIO_SKILL_NOTICES)).max(STUDIO_SKILL_NOTICES.length).default([]),
  reason: StudioSkillReason,
}).refine(({ decision, reason }) => decision === 'approve' || reason !== '', { path: ['reason'], message: 'Say why, so that whoever wrote it can repair it.' })
export type StudioSkillDecide = z.input<typeof StudioSkillDecide>

export const StudioSkillChange = z.strictObject({
  /** Null: nobody answers for it. */
  owner: OwnerSaid.nullable().optional(),
  /** Which projects may take it from now on. Those that have it keep it. */
  audience: z.enum(STUDIO_SKILL_AUDIENCES).optional(),
  /** All projects that may, when only some may. Those that the person does not see stay as they are. */
  projects: z.array(Id).max(L.projects).optional(),
  /** Proposes it for new projects, and says how their agents read it (LIB-3). Null: no more. Only one that is for everybody can be proposed: 409 `not_for_everybody`. At most `STUDIO_SKILL_LIMITS.proposed`. */
  proposed: z.enum(STUDIO_TEXT_READ).nullable().optional(),
  /**
   * About the repository that it came from (BLD-7). `leave`: this newer version is not for us, and the next one is said again. `stop`: nobody looks
   * there any more. `move`: the repository has another name now, and it is the right one.
   */
  source: z.discriminatedUnion('do', [z.strictObject({ do: z.literal('leave'), commit: Commit }), z.strictObject({ do: z.literal('stop') }), z.strictObject({ do: z.literal('move') })]).optional(),
}).refine((said) => Object.values(said).some((one) => one !== undefined), 'Say what changes.')
export type StudioSkillChange = z.input<typeof StudioSkillChange>

/** Either a connected repository, or an address (BLD-7), which says the branch and the folder itself. */
export const StudioSkillLookFor = z.strictObject({
  repositoryId: Id.optional(),
  /** A branch, a tag or the whole id of a commit. Without one, the default branch. */
  ref: line(L.ref).optional(),
  folder: Folder.default(''),
  address: StudioSkillAddress.optional(),
}).superRefine(({ repositoryId, address, ref, folder }, ctx) => {
  if ((repositoryId === undefined) === (address === undefined)) ctx.addIssue({ code: 'custom', path: ['address'], message: 'Name either a connected repository or an address.' })
  else if (address !== undefined && ref !== undefined) ctx.addIssue({ code: 'custom', path: ['ref'], message: 'The address says the branch, the tag or the commit itself.' })
  else if (address !== undefined && folder !== '') ctx.addIssue({ code: 'custom', path: ['folder'], message: 'The address says the folder itself.' })
})
export type StudioSkillLookFor = z.input<typeof StudioSkillLookFor>

/** What is different from the folder as it came: `SkillNote` of `@nexgile/agent-spec/skills`. */
export const StudioSkillNote = z.discriminatedUnion('code', [
  z.strictObject({ code: z.enum(['field_left', 'field_written']), field: z.string() }),
  z.strictObject({ code: z.literal('head_written') }),
  z.strictObject({ code: z.literal('renamed'), from: z.string(), to: z.string() }),
  z.strictObject({ code: z.enum(['link_left', 'inner_skill']), file: z.string() }),
])
export type StudioSkillNote = z.infer<typeof StudioSkillNote>

export const StudioSkillFound = z.strictObject({
  /** Where it stands in the repository. */
  folder: z.string(),
  name: z.string(),
  description: z.string(),
  list: z.array(StudioSkillFile),
  sizeBytes: Count,
  notes: z.array(StudioSkillNote),
  notices: z.array(StudioSkillNotice),
  /** Why it cannot come in. Empty: it can. */
  mistakes: z.array(z.strictObject({ file: z.string(), message: z.string(), line: Count.optional() })),
  /** The library has a skill with this name already. `same`: with the same bytes. `newest`: the number that a new version of it is based on. */
  has: z.strictObject({ id: Id, title: z.string(), newest: Version, same: z.boolean() }).nullable(),
  /** Null: a connected repository, whose licence the organisation knows itself. */
  licence: StudioSkillLicence.nullable(),
  /** When something in its folder changed last. `isOlder`: before this moment, and nobody read further back. Null: the host does not say it. */
  changed: z.strictObject({ at: Timestamp, isOlder: z.boolean() }).nullable(),
})
export type StudioSkillFound = z.infer<typeof StudioSkillFound>
export const StudioSkillsFound = z.strictObject({
  /** The commit that was looked at. What comes in is taken from this one. */
  commit: z.string(),
  url: z.string().nullable(),
  /** Where they stand. `id`: it is connected, also when somebody gave its address. */
  repository: z.strictObject({ id: Id.nullable(), name: z.string(), url: z.string().nullable(), host: z.enum(STUDIO_GIT_HOSTS).nullable(), /** How it was called when the link was made, when it has another name now. */ before: z.string().nullable() }),
  ref: StudioSkillRef,
  /** The folder that was looked through. Of a link to a file it is the one with the skill. */
  folder: z.string(),
  skills: z.array(StudioSkillFound),
  /** There are more, and only the first ones are shown. */
  isMore: z.boolean(),
})
export type StudioSkillsFound = z.infer<typeof StudioSkillsFound>

const SKILLS = '/api/v1/orgs/:orgId/studio/skills'
const SKILL = `${SKILLS}/:textId` as const
const VERSION = `${SKILL}/versions/:version` as const
const ofOrg = z.strictObject({ orgId: Id })
const ofSkill = z.strictObject({ orgId: Id, textId: Id })
const ofVersion = ofSkill.extend({ version: z.coerce.number().int().min(1).max(STUDIO_TEXT_LIMITS.versionNumber) })

export const STUDIO_SKILL_ROUTES = {
  'studio.skills.list': defineRoute({ ...studioRead, id: 'studio.skills.list', method: 'GET', path: SKILLS, params: ofOrg, response: StudioSkillList }),
  'studio.skills.create': defineRoute({
    ...studioWrite, id: 'studio.skills.create', method: 'POST', path: SKILLS, params: ofOrg, body: StudioSkillNew, response: StudioSkill, status: 201, idempotency: 'supported', maxBodyBytes: L.requestBytes,
  }),
  'studio.skills.look': defineRoute({ ...studioWrite, id: 'studio.skills.look', method: 'POST', repeatable: true, path: `${SKILLS}/look`, params: ofOrg, body: StudioSkillLookFor, response: StudioSkillsFound }),
  'studio.skills.get': defineRoute({
    ...studioRead, id: 'studio.skills.get', method: 'GET', path: SKILL, params: ofSkill, query: z.strictObject({ version: z.coerce.number().int().min(1).max(STUDIO_TEXT_LIMITS.versionNumber).optional() }), response: StudioSkill,
  }),
  'studio.skills.change': defineRoute({ ...studioWrite, id: 'studio.skills.change', method: 'PATCH', idempotency: 'supported', path: SKILL, params: ofSkill, body: StudioSkillChange, response: StudioSkill }),
  'studio.skills.write': defineRoute({
    ...studioWrite, id: 'studio.skills.write', method: 'POST', path: `${SKILL}/versions`, params: ofSkill, body: StudioSkillWrite, response: StudioSkill, idempotency: 'supported', maxBodyBytes: L.requestBytes,
  }),
  'studio.skills.file': defineRoute({ ...studioRead, id: 'studio.skills.file', method: 'GET', path: `${VERSION}/file`, params: ofVersion, query: z.strictObject({ path: Path }), response: StudioSkillFileContent }),
  'studio.skills.decide': defineRoute({ ...studioPeople('skills'), id: 'studio.skills.decide', method: 'POST', path: `${VERSION}/decide`, params: ofVersion, body: StudioSkillDecide, response: StudioSkill, idempotency: 'supported' }),
} as const

