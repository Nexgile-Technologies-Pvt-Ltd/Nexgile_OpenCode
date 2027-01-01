/**
 * The shared texts of Studio (#1771, docs/agents/shared-texts.md): what holds for the whole organisation, such as how it writes to customers,
 * kept once. A project takes a text over as a skill, `skills/<name>/SKILL.md`, in the version of that day. A newer version changes no
 * project: its page says that there is one, and a person takes it. So a release holds the text as it was when it was signed.
 *
 * Which version a project has is what its file says, not what somebody wrote down: a project that goes back to an old version of its own, or
 * gets its files from Git, is told apart from one that changed the text itself.
 *
 * Under /api/v1/orgs/:orgId/studio:
 *
 * GET    /texts                             studio.texts.list        studio.project.view
 * POST   /texts                             studio.texts.create      studio.package.edit
 * GET    /texts/:textId                     studio.texts.get         studio.project.view
 * POST   /texts/:textId/versions            studio.texts.write       studio.package.edit
 * GET    /texts/:textId/versions/:version   studio.texts.version     studio.project.view
 * DELETE /texts/:textId                     studio.texts.delete      studio.package.edit
 * GET    /projects/:projectId/texts         studio.texts.ofProject   studio.project.view
 * POST   /projects/:projectId/texts/take    studio.texts.take        studio.package.edit
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioMessage, StudioPerson, StudioProjectTitle, StudioSaved, STUDIO_TEXT_READ, StudioUnitForNew, StudioUnitOfThing } from './studio-projects.ts'
import { studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_TEXT_LIMITS = {
  /** Texts of an organisation: as many as a package can have skills. */
  texts: 100,
  /** Characters of a text. A model reads all of it whenever it needs it. */
  text: 50_000,
  /** Characters of the sentence that says when to read it. */
  description: 2_000,
  /** Versions of a text that are kept, beside those that a project has. */
  versions: 30,
  /** The number of the newest version. */
  versionNumber: 10_000,
  /** Agents that one request lets read a text. */
  agents: 200,
} as const
const L = STUDIO_TEXT_LIMITS

const Count = z.number().int().min(0)
const TextVersion = z.number().int().min(1).max(L.versionNumber)
const ProjectVersion = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
const words = (max: number) => z.string().trim().min(1).max(max).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)

export const StudioTextInfo = z.strictObject({
  id: Id,
  /** The name of its folder in every project, and what an agent calls it. It never changes. */
  name: z.string(),
  title: z.string(),
  /** When an agent reads it. The model decides by this sentence. */
  description: z.string(),
  /** The newest one, or with approvals (LIB-2, `studio-skills.ts`) the newest approved one, and before the first approval the one that waits. */
  version: TextVersion,
  /** A version that waits for somebody to approve it. No project can take it yet. */
  waiting: TextVersion.optional(),
  characters: Count,
  /** What is new in it, in the words of who wrote it. */
  note: z.string(),
  writtenBy: StudioPerson.nullable(),
  writtenAt: Timestamp,
  /** Projects that have it, and how many of them have an older version. */
  projects: Count,
  older: Count,
  unit: StudioUnitOfThing.optional(),
  /** The organisation proposes it for new projects (LIB-3), and says how their agents read it. A person decides for each project. */
  proposed: z.enum(STUDIO_TEXT_READ).optional(),
})
export type StudioTextInfo = z.infer<typeof StudioTextInfo>

export const StudioTextList = z.strictObject({ texts: z.array(StudioTextInfo), limit: Count })
export type StudioTextList = z.infer<typeof StudioTextList>

/** A project that has a text. `changed`: somebody wrote something else into it there. */
export const StudioTextUse = z.strictObject({
  project: z.strictObject({ id: Id, title: z.string() }),
  /** The version that it has, or that it had when the text was changed there. */
  version: TextVersion,
  changed: z.boolean(),
})
export type StudioTextUse = z.infer<typeof StudioTextUse>

export const StudioTextVersion = z.strictObject({ version: TextVersion, title: z.string(), characters: Count, note: z.string(), writtenBy: StudioPerson.nullable(), writtenAt: Timestamp })
export type StudioTextVersion = z.infer<typeof StudioTextVersion>

export const StudioText = z.strictObject({
  text: StudioTextInfo,
  /** The newest version, in Markdown. */
  body: z.string(),
  /** The newest one first. */
  versions: z.array(StudioTextVersion),
  /** By their titles, those with an older version first. */
  uses: z.array(StudioTextUse),
  /** More projects that have it and that the person does not see, because they are only for their own people. Only for who may delete it, else 0. */
  unseen: Count,
})
export type StudioText = z.infer<typeof StudioText>

/** One version as it was. */
export const StudioTextAt = z.strictObject({ version: TextVersion, title: z.string(), description: z.string(), body: z.string() })
export type StudioTextAt = z.infer<typeof StudioTextAt>

const Written = {
  title: StudioProjectTitle,
  description: words(L.description),
  /** Markdown. Its line breaks at the beginning and the end do not count. */
  body: words(L.text),
  note: StudioMessage.default(''),
}
export const StudioTextNew = z.strictObject({ ...Written, unitId: StudioUnitForNew })
export type StudioTextNew = z.input<typeof StudioTextNew>

export const StudioTextWrite = z.strictObject({
  /** The newest version that the person saw, also one that waits. 409 `newer_version` when somebody wrote another one meanwhile. */
  base: TextVersion,
  ...Written,
})
export type StudioTextWrite = z.input<typeof StudioTextWrite>

/** `details` of 400 `validation_failed` when a password or a key stands in a text: every project would get it. */
export const StudioTextSecret = z.strictObject({ reason: z.literal('secret'), field: z.enum(['title', 'description', 'body']), /** From 1. */ line: Count })
export type StudioTextSecret = z.infer<typeof StudioTextSecret>

export const StudioProjectText = z.strictObject({
  text: StudioTextInfo.pick({ id: true, name: true, title: true, description: true, version: true, note: true, writtenAt: true, proposed: true }),
  /** Null: the project does not have it. */
  has: z.strictObject({ version: TextVersion, changed: z.boolean() }).nullable(),
  /** The project has a skill of its own with this name. Taking the text asks first. */
  isNameTaken: z.boolean(),
  /** The project has it, and it is shared with others only now: no newer version comes from there. */
  isForOthers: z.literal(true).optional(),
})
export type StudioProjectText = z.infer<typeof StudioProjectText>

export const StudioProjectTexts = z.strictObject({ texts: z.array(StudioProjectText), /** Of the project. */ version: ProjectVersion })
export type StudioProjectTexts = z.infer<typeof StudioProjectTexts>

export const STUDIO_TEXT_CONFLICTS = ['ask', 'keep', 'replace'] as const
export const StudioTextTake = z.strictObject({
  textId: Id,
  /** The version of the text: the newest one that the person saw. */
  version: TextVersion,
  /** The newest version of the project that the person saw. */
  base: ProjectVersion,
  /** Agents of the project that read it from now on. Those that read it already stay as they are. */
  agents: z.array(z.string().min(1).max(64)).max(L.agents).default([]),
  /** Agents that read it always from now on, after what they always read already (LIB-3). One that read it when it needed it is moved. */
  always: z.array(z.string().min(1).max(64)).max(L.agents).default([]),
  /**
   * Where the project has changed the text itself, or has a skill of its own with this name. `ask` puts both changes together where they are
   * in different places, and else refuses: 409 `same_place_changed` (`StudioSaveConflict`) or `name_taken`. `keep`: where both changed the same
   * place, the text stays as it is here. `replace`: the shared text takes the place of what stands here.
   */
  conflicts: z.enum(STUDIO_TEXT_CONFLICTS).default('ask'),
  message: StudioMessage.default(''),
})
export type StudioTextTake = z.input<typeof StudioTextTake>

const TEXTS = '/api/v1/orgs/:orgId/studio/texts'
const TEXT = `${TEXTS}/:textId` as const
const OF_PROJECT = '/api/v1/orgs/:orgId/studio/projects/:projectId/texts'
const ofOrg = z.strictObject({ orgId: Id })
const ofText = z.strictObject({ orgId: Id, textId: Id })
const ofProject = z.strictObject({ orgId: Id, projectId: Id })

export const STUDIO_TEXT_ROUTES = {
  'studio.texts.list': defineRoute({ ...studioRead, id: 'studio.texts.list', method: 'GET', path: TEXTS, params: ofOrg, response: StudioTextList }),
  'studio.texts.create': defineRoute({ ...studioWrite, id: 'studio.texts.create', method: 'POST', path: TEXTS, params: ofOrg, body: StudioTextNew, response: StudioText, status: 201, idempotency: 'supported' }),
  'studio.texts.get': defineRoute({ ...studioRead, id: 'studio.texts.get', method: 'GET', path: TEXT, params: ofText, response: StudioText }),
  'studio.texts.write': defineRoute({ ...studioWrite, id: 'studio.texts.write', method: 'POST', path: `${TEXT}/versions`, params: ofText, body: StudioTextWrite, response: StudioText, idempotency: 'supported' }),
  'studio.texts.version': defineRoute({ ...studioRead, id: 'studio.texts.version', method: 'GET', path: `${TEXT}/versions/:version`, params: z.strictObject({ orgId: Id, textId: Id, version: z.coerce.number().int().min(1).max(L.versionNumber) }), response: StudioTextAt }),
  'studio.texts.delete': defineRoute({ ...studioWrite, id: 'studio.texts.delete', method: 'DELETE', repeatable: true, path: TEXT, params: ofText, response: z.undefined(), status: 204 }),
  'studio.texts.ofProject': defineRoute({ ...studioRead, id: 'studio.texts.ofProject', method: 'GET', path: OF_PROJECT, params: ofProject, response: StudioProjectTexts }),
  'studio.texts.take': defineRoute({ ...studioWrite, id: 'studio.texts.take', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${OF_PROJECT}/take`, params: ofProject, body: StudioTextTake, response: StudioSaved, idempotency: 'supported' }),
} as const
