/**
 * The ready skills (BLD-6, docs/agents/skills.md#ready-skills): know-how for tasks that every company has. They come with the service and not from the internet. Whoever takes one has a
 * copy: in a project, whose release still needs its second person, or in the library, where it waits for somebody to approve it. The head of the copy says which version it is of. When
 * the service brings a newer one, a person compares it and takes it. What they changed themselves stays.
 *
 * Under /api/v1/orgs/:orgId/studio, behind the switch `studio.gaps.lib`:
 *
 * GET    /ready-skills                                     studio.readySkills.list         studio.project.view
 * GET    /ready-skills/:readyId                            studio.readySkills.get          studio.project.view
 * POST   /ready-skills/:readyId/take                       studio.readySkills.take         studio.package.edit     into the library
 * POST   /ready-skills/:readyId/try                        studio.readySkills.try          studio.project.create   a small project to try it in
 * GET    /skills/:textId/ready                             studio.readySkills.newer        studio.package.edit     what is new for this skill of the library
 * POST   /skills/:textId/ready                             studio.readySkills.takeNewer    studio.package.edit
 * GET    /projects/:projectId/ready-skills                 studio.readySkills.inProject    studio.project.view     the copies there
 * GET    /projects/:projectId/ready-readers                studio.readySkills.readers      studio.project.view     its agents, and what they can do
 * POST   /projects/:projectId/ready-skills                 studio.readySkills.takeInto     studio.package.edit
 * GET    /projects/:projectId/ready-skills/:name           studio.readySkills.newerIn      studio.package.edit     what is new for this copy of the project
 * POST   /projects/:projectId/ready-skills/:name           studio.readySkills.takeNewerIn  studio.package.edit
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioMessage, StudioProject, StudioProjectTitle, StudioSaved, StudioUnitForNew } from './studio-projects.ts'
import { studioRead, studioWrite } from './studio-rights.ts'
import { STUDIO_OWN_CHANGES, STUDIO_READY_LANGUAGES } from './studio-skill-sources.ts'
import { STUDIO_NEWER_FILES, STUDIO_SIDES } from './studio-skill-source-routes.ts'
import { StudioSkill, StudioSkillFile, StudioSkillName, StudioSkillOwnerSaid, StudioSkillVersionNumber } from './studio-skills.ts'
import { STUDIO_TEXT_LIMITS } from './studio-texts.ts'

export const STUDIO_READY_LIMITS = {
  /** Copies that the page of a ready skill names, those of an older version first. */
  copies: 20,
} as const

export const STUDIO_READY_AREAS = ['files', 'letters', 'finance', 'it', 'research', 'people'] as const
export type StudioReadyArea = (typeof STUDIO_READY_AREAS)[number]
export const STUDIO_READY_WRITES = ['docx', 'xlsx', 'pptx', 'pdf'] as const

const Count = z.number().int().min(0)
const Language = z.enum(STUDIO_READY_LANGUAGES)
const ProjectVersion = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
/** `1.0`, `1.1`, `2.0`: compared as two numbers. */
export const StudioReadyVersion = z.string().regex(/^\d{1,3}\.\d{1,3}$/, 'must be a version such as "1.0"')
const Version = StudioReadyVersion
const ofLanguages = <T extends z.ZodType>(one: T) => z.strictObject({ en: one, de: one })

export const StudioReadySkill = z.strictObject({
  id: z.string(),
  version: Version,
  areas: z.array(z.enum(STUDIO_READY_AREAS)).min(1),
  /** `line`: what it does, in a few words. `when`: when somebody needs it. */
  words: ofLanguages(z.strictObject({ title: z.string(), line: z.string(), when: z.string() })),
  /** Further words with which people look for it. */
  search: z.string(),
  /** What an agent needs beside it, or it can only do a part of the work. */
  needs: z.strictObject({
    /** A model that sees, for scans and photos. */
    sees: z.boolean(),
    /** Tables that the agent may ask. */
    tables: z.boolean(),
    /** Something to look things up in: a knowledge base, documents or the web. */
    sources: z.boolean(),
    /** The agent has to be allowed to write files of these kinds. */
    writes: z.array(z.enum(STUDIO_READY_WRITES)),
  }),
  /** They run in the sealed box only. Without one, the skill says how to do it by hand. */
  programs: z.array(z.string()),
  cases: Count,
  /** How its cases ended with a real model, once with the skill and once without it. Null: nobody has measured this version yet. */
  measured: z.strictObject({ model: z.string(), judge: z.string(), day: z.string(), /** How often the cases ran together, and how many of these times the answer was right. */ of: Count, with: Count, without: Count }).nullable(),
  /** Copies that the person sees: in the library, in projects, and those of them that are of an older version. */
  library: Count,
  projects: Count,
  older: Count,
})
export type StudioReadySkill = z.infer<typeof StudioReadySkill>
/** In the order of the page. */
export const StudioReadySkills = z.strictObject({ skills: z.array(StudioReadySkill), /** All skills of the library that the person sees, those from elsewhere too. */ library: Count })
export type StudioReadySkills = z.infer<typeof StudioReadySkills>

export const StudioReadyCopy = z.strictObject({
  /** The name of its folder, which can be another one than that of the ready skill. */
  name: z.string(),
  readyId: z.string(),
  /** The version that it is a copy of, and the language of its text. */
  version: Version,
  language: Language,
  /** The version that a person can take now. Null: this one is the newest. */
  newer: Version.nullable(),
  /** Places that somebody changed here: passages, and files that are new or gone. Null: nobody has compared it for this answer. */
  own: Count.nullable(),
})
export type StudioReadyCopy = z.infer<typeof StudioReadyCopy>
export const StudioReadyPlace = StudioReadyCopy.extend({
  /** A skill of the library, or a project. With its id and its title. */
  in: z.enum(['library', 'project']),
  id: Id,
  title: z.string(),
  /** Whether the person may take the newer version there. */
  mayChange: z.boolean(),
})
export type StudioReadyPlace = z.infer<typeof StudioReadyPlace>

export const StudioReadyCase = z.strictObject({
  title: z.string(),
  /** What somebody says to the agent, in which language, and the files that they send along. */
  in: z.string(),
  says: z.string(),
  files: z.array(z.strictObject({ name: z.string(), text: z.string() })),
  /** What a good answer holds, what it must not hold, and what somebody who judges it asks. */
  has: z.array(z.string()),
  hasNot: z.array(z.string()),
  judge: z.array(z.string()),
})
export type StudioReadyCase = z.infer<typeof StudioReadyCase>
export const StudioReadySkillOne = z.strictObject({
  skill: StudioReadySkill,
  /** The newest version first. */
  changes: z.array(z.strictObject({ version: Version, what: z.string() })),
  /** `SKILL.md` first. */
  files: ofLanguages(z.array(StudioSkillFile.extend({ content: z.string() }))),
  cases: z.array(StudioReadyCase),
  /** The copies that the person sees, at most `STUDIO_READY_LIMITS.copies`: those of an older version first. */
  copies: z.array(StudioReadyPlace),
})
export type StudioReadySkillOne = z.infer<typeof StudioReadySkillOne>

export const StudioReadyTake = z.strictObject({
  /** The version that the person saw. 409 `newer_ready` when the service has another one by now. */
  version: Version,
  language: Language,
  /** Without one, the title of the ready skill in this language. */
  title: StudioProjectTitle.optional(),
  /** The name of its folder. Without one, that of the ready skill. 409 `name_taken` when another skill has it. */
  name: StudioSkillName.optional(),
  /** Who answers for it: without a word, whoever takes it. */
  owner: StudioSkillOwnerSaid.optional(),
  note: StudioMessage.default(''),
  unitId: StudioUnitForNew,
})
export type StudioReadyTake = z.input<typeof StudioReadyTake>

export const StudioReadyTry = z.strictObject({ language: Language })
export type StudioReadyTry = z.input<typeof StudioReadyTry>
/** A project that only the person sees. `wasThere`: they have tried this version before, and it is the same project. */
export const StudioReadyTrying = z.strictObject({ project: StudioProject, /** The agent that has the skill. */ agent: z.string(), wasThere: z.boolean() })
export type StudioReadyTrying = z.infer<typeof StudioReadyTrying>

const AgentId = z.string().min(1).max(64)
export const StudioReadyTakeInto = z.strictObject({
  readyId: z.string().min(1).max(64),
  version: Version,
  language: Language,
  /** The name of its folder there. 409 `name_taken` when the project has another skill with it. */
  name: StudioSkillName.optional(),
  /** The newest version of the project that the person saw. */
  base: ProjectVersion,
  /** Agents that read it when they need it from now on, and those that read it always. */
  agents: z.array(AgentId).max(STUDIO_TEXT_LIMITS.agents).default([]),
  always: z.array(AgentId).max(STUDIO_TEXT_LIMITS.agents).default([]),
  message: StudioMessage.default(''),
})
export type StudioReadyTakeInto = z.input<typeof StudioReadyTakeInto>

export const StudioReadyInProject = z.strictObject({
  /** The newest version of the project, which this answer is about. */
  version: ProjectVersion,
  /** By their names. `own` is there for those with a newer version. */
  copies: z.array(StudioReadyCopy),
})
export type StudioReadyInProject = z.infer<typeof StudioReadyInProject>
/** Who could read a skill in this project. */
export const StudioReadyReaders = z.strictObject({
  version: ProjectVersion,
  /** The names that the skills of the project have. */
  names: z.array(z.string()),
  /** By their titles. One whose file nobody can read is not there. `always` and `whenNeeded`: the skills that it reads. */
  agents: z.array(z.strictObject({ id: z.string(), title: z.string(), always: z.array(z.string()), whenNeeded: z.array(z.string()), /** The kinds of files that it may write. */ writes: z.array(z.enum(STUDIO_READY_WRITES)), /** Whether it can ask tables, and look things up in documents or on the web. */ tables: z.boolean(), sources: z.boolean(), /** False: it may call no tool (`max_tool_calls: 0`). Whoever gives it a skill that it has to open lets it do so. */ callsTools: z.boolean() })),
  mayChange: z.boolean(),
})
export type StudioReadyReaders = z.infer<typeof StudioReadyReaders>

/** What would be different in a copy with the newest version of its ready skill. */
export const StudioReadyNewer = z.strictObject({
  readyId: z.string(),
  language: Language,
  /** The version that the copy is of, the newest one, and what is new in each since then. */
  version: Version,
  newest: Version,
  changes: z.array(z.strictObject({ version: Version, what: z.string() })),
  /** The number of the version of the library or of the project that it was compared with. Whoever takes it names this one. */
  base: Count,
  title: z.string(),
  files: STUDIO_NEWER_FILES,
  own: z.enum(STUDIO_OWN_CHANGES),
})
export type StudioReadyNewer = z.infer<typeof StudioReadyNewer>

const newerTaken = {
  /** The version that was compared. 409 `newer_ready` when the service has another one by now. */
  newest: Version,
  /** Whose places count in the files with `against`. 409 `own_changes` with their paths when one is missing. */
  choices: STUDIO_SIDES,
}
export const StudioReadyTakeNewer = z.strictObject({ ...newerTaken, /** 409 `newer_version` when somebody wrote another version of the skill meanwhile. */ base: StudioSkillVersionNumber, note: StudioMessage.default('') })
export type StudioReadyTakeNewer = z.input<typeof StudioReadyTakeNewer>
export const StudioReadyTakeNewerIn = z.strictObject({ ...newerTaken, /** 409 `newer_version` when somebody saved another version of the project meanwhile. */ base: ProjectVersion, message: StudioMessage.default('') })
export type StudioReadyTakeNewerIn = z.input<typeof StudioReadyTakeNewerIn>

const STUDIO = '/api/v1/orgs/:orgId/studio'
const READY = `${STUDIO}/ready-skills/:readyId` as const
const OF_SKILL = `${STUDIO}/skills/:textId/ready` as const
const OF_PROJECT = `${STUDIO}/projects/:projectId/ready-skills` as const
const ofOrg = z.strictObject({ orgId: Id })
const ofReady = z.strictObject({ orgId: Id, readyId: z.string().min(1).max(64) })
const ofSkill = z.strictObject({ orgId: Id, textId: Id })
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofCopy = ofProject.extend({ name: z.string().min(1).max(64) })

export const STUDIO_READY_SKILL_ROUTES = {
  'studio.readySkills.list': defineRoute({ ...studioRead, id: 'studio.readySkills.list', method: 'GET', path: `${STUDIO}/ready-skills`, params: ofOrg, response: StudioReadySkills }),
  'studio.readySkills.get': defineRoute({ ...studioRead, id: 'studio.readySkills.get', method: 'GET', path: READY, params: ofReady, response: StudioReadySkillOne }),
  'studio.readySkills.take': defineRoute({ ...studioWrite, id: 'studio.readySkills.take', method: 'POST', path: `${READY}/take`, params: ofReady, body: StudioReadyTake, response: StudioSkill, status: 201, idempotency: 'supported' }),
  'studio.readySkills.try': defineRoute({ ...studioWrite, id: 'studio.readySkills.try', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${READY}/try`, params: ofReady, body: StudioReadyTry, response: StudioReadyTrying, status: 201, idempotency: 'supported' }),
  'studio.readySkills.newer': defineRoute({ ...studioWrite, id: 'studio.readySkills.newer', method: 'GET', path: OF_SKILL, params: ofSkill, response: StudioReadyNewer }),
  'studio.readySkills.takeNewer': defineRoute({ ...studioWrite, id: 'studio.readySkills.takeNewer', method: 'POST', path: OF_SKILL, params: ofSkill, body: StudioReadyTakeNewer, response: StudioSkill, idempotency: 'supported' }),
  'studio.readySkills.inProject': defineRoute({ ...studioRead, id: 'studio.readySkills.inProject', method: 'GET', path: OF_PROJECT, params: ofProject, response: StudioReadyInProject }),
  'studio.readySkills.readers': defineRoute({ ...studioRead, id: 'studio.readySkills.readers', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${STUDIO}/projects/:projectId/ready-readers`, params: ofProject, response: StudioReadyReaders }),
  'studio.readySkills.takeInto': defineRoute({ ...studioWrite, id: 'studio.readySkills.takeInto', ...STUDIO_PACKAGE_WORK, method: 'POST', path: OF_PROJECT, params: ofProject, body: StudioReadyTakeInto, response: StudioSaved, idempotency: 'supported' }),
  'studio.readySkills.newerIn': defineRoute({ ...studioWrite, id: 'studio.readySkills.newerIn', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${OF_PROJECT}/:name`, params: ofCopy, response: StudioReadyNewer }),
  'studio.readySkills.takeNewerIn': defineRoute({ ...studioWrite, id: 'studio.readySkills.takeNewerIn', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${OF_PROJECT}/:name`, params: ofCopy, body: StudioReadyTakeNewerIn, response: StudioSaved, idempotency: 'supported' }),
} as const
