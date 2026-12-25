/**
 * Studio's projects (STU-2, docs/agents/projects.md): a project holds one agent package, a set of text files. Every change of it is a
 * new version, and no version is ever overwritten.
 *
 * A save names the version it is based on. When somebody else saved in between, the server joins the two changes if they are of
 * different files, or of different entries and fields of one file, and says so (`StudioSaved.joined`). Otherwise it answers 409
 * `conflict` with `StudioSaveConflict` as its details, and changes nothing.
 *
 * Under /api/v1/orgs/:orgId/studio/projects:
 *
 * GET    /                                       studio.projects.list       studio.project.view
 * POST   /                                       studio.projects.create     studio.project.create
 * GET    /:projectId                             studio.projects.get        studio.project.view
 * PATCH  /:projectId                             studio.projects.update     studio.package.edit
 * DELETE /:projectId                             studio.projects.delete     studio.project.create
 * POST   /:projectId/bring-back                  studio.projects.bringBack  studio.project.create
 * GET    /:projectId/versions                    studio.versions.list       studio.project.view
 * POST   /:projectId/versions                    studio.versions.save       studio.package.edit
 * GET    /:projectId/versions/:version           studio.versions.get        studio.project.view
 * GET    /:projectId/versions/:version/files     studio.versions.files      studio.project.view
 * GET    /:projectId/versions/:version/file      studio.versions.file       studio.project.view
 * GET    /:projectId/versions/:version/package   studio.versions.package    studio.project.view
 * POST   /:projectId/versions/:version/restore   studio.versions.restore    studio.package.edit
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'

const MiB = 1024 * 1024

export const STUDIO_PROJECT_LIMITS = {
  /** Projects of an organisation that are not deleted. */
  projects: 500,
  /** Versions of one project. */
  versions: 5_000,
  /** Files of a package, bytes of one of them and of all together, as `PACKAGE_LIMITS` of `@nexgile/agent-spec` says. */
  files: 2_000,
  fileBytes: 1 * MiB,
  packageBytes: 20 * MiB,
  /** Bytes that all versions of a project may take together. A version stores only the files that it changed. */
  storedBytes: 500 * MiB,
  /** Bytes of a request with files: 20 MB of text, and what JSON adds to it. */
  requestBytes: 32 * MiB,
  /** Characters. */
  path: 255,
  title: 200,
  description: 2_000,
  message: 500,
  /** Places named in one answer of 409, and characters of a value in it. */
  conflicts: 100,
  conflictValueChars: 4_000,
  /** Days after which a deleted project is gone. Until then it can be brought back. */
  deletedDays: 30,
} as const
const L = STUDIO_PROJECT_LIMITS

const Count = z.number().int().min(0)
const VersionNumber = z.number().int().min(1).max(L.versions)
const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
    .refine((text) => !/\p{Cc}/u.test(text), 'must not contain control characters')

export const StudioProjectTitle = line(L.title).min(1)
export const StudioProjectDescription = z.string().trim().max(L.description).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
export const StudioMessage = line(L.message)

/** Somebody who changed something. `name` is null for a person who deleted their account. */
export const StudioPerson = z.strictObject({ id: Id, name: z.string().max(200).nullable() })
export type StudioPerson = z.infer<typeof StudioPerson>

export const StudioProject = z.strictObject({
  id: Id,
  title: z.string(),
  description: z.string(),
  /** The newest version. */
  version: VersionNumber,
  files: Count,
  sizeBytes: Count,
  createdAt: Timestamp,
  createdBy: StudioPerson.nullable(),
  /** When the project or its package last changed, and who made the newest version. */
  updatedAt: Timestamp,
  updatedBy: StudioPerson.nullable(),
  /** Null unless it was deleted. It can be brought back until `goneAt`. */
  deleted: z.strictObject({ at: Timestamp, by: StudioPerson.nullable(), goneAt: Timestamp }).nullable(),
})
export type StudioProject = z.infer<typeof StudioProject>

/** Who wrote a version: a person by hand, the assistant for a person who took its proposal, or the customer's own Git. */
export const STUDIO_MADE_BY = ['person', 'assistant', 'git'] as const
export type StudioMadeBy = (typeof STUDIO_MADE_BY)[number]

export const StudioVersion = z.strictObject({
  version: VersionNumber,
  madeBy: z.enum(STUDIO_MADE_BY),
  /** The person, or null for Git and for a deleted account. */
  author: StudioPerson.nullable(),
  at: Timestamp,
  message: z.string(),
  /** The version that the author had seen; null for the first one. Older than the one before when two changes were joined. */
  basedOn: VersionNumber.nullable(),
  joined: z.boolean(),
  /** The version whose files this one took again. */
  restoredFrom: VersionNumber.nullable(),
  files: Count,
  sizeBytes: Count,
  /** Files added, changed or deleted by this version. */
  changedFiles: Count,
})
export type StudioVersion = z.infer<typeof StudioVersion>

export const STUDIO_FILE_CHANGES = ['added', 'changed', 'deleted'] as const
export const StudioFileChange = z.strictObject({ path: z.string(), change: z.enum(STUDIO_FILE_CHANGES) })
export type StudioFileChange = z.infer<typeof StudioFileChange>
export const StudioVersionDetail = z.strictObject({ version: StudioVersion, changes: z.array(StudioFileChange).max(2 * L.files) })
export type StudioVersionDetail = z.infer<typeof StudioVersionDetail>

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)

export const StudioFileInfo = z.strictObject({
  path: z.string(),
  sizeBytes: Count,
  sha256: Sha256,
  /** The version that wrote this content. */
  since: VersionNumber,
})
export type StudioFileInfo = z.infer<typeof StudioFileInfo>
export const StudioFile = StudioFileInfo.extend({ content: z.string() })
export type StudioFile = z.infer<typeof StudioFile>

export const StudioFileList = z.strictObject({ version: VersionNumber, files: z.array(StudioFileInfo).max(L.files) })
export type StudioFileList = z.infer<typeof StudioFileList>
/** All files of one version with their content, in the order of their paths. */
export const StudioPackage = z.strictObject({ version: VersionNumber, files: z.array(StudioFile).max(L.files) })
export type StudioPackage = z.infer<typeof StudioPackage>

/** A path is checked by the server, which names every file that is wrong (`StudioFileProblem`). */
const Path = z.string().min(1).max(1_000)
export const StudioFileInput = z.strictObject({ path: Path, content: z.string() })
export type StudioFileInput = z.infer<typeof StudioFileInput>

export const StudioProjectCreate = z.strictObject({
  title: StudioProjectTitle,
  description: StudioProjectDescription.default(''),
  /** The files of version 1. An empty package is a valid beginning. */
  files: z.array(StudioFileInput).max(L.files).default([]),
  message: StudioMessage.default(''),
})
export type StudioProjectCreate = z.input<typeof StudioProjectCreate>

export const StudioProjectUpdate = z
  .strictObject({ title: StudioProjectTitle.optional(), description: StudioProjectDescription.optional() })
  .refine((body) => body.title !== undefined || body.description !== undefined, 'name something to change')
export type StudioProjectUpdate = z.input<typeof StudioProjectUpdate>

/** One change: only the files that are new, have another content, or are deleted. */
export const StudioSave = z.strictObject({
  /** The version that the change was made on. */
  base: VersionNumber,
  /** What changed, in one sentence. */
  message: StudioMessage.default(''),
  files: z.array(StudioFileInput).max(L.files).default([]),
  deleted: z.array(Path).max(L.files).default([]),
})
export type StudioSave = z.input<typeof StudioSave>

export const StudioSaved = z.strictObject({
  /** False when nothing was different from the newest version: `version` is that one, and none was made. */
  saved: z.boolean(),
  version: StudioVersion,
  /** Set when others saved after `base`: their versions, and the files that hold both changes now. */
  joined: z.strictObject({ from: VersionNumber, to: VersionNumber, files: z.array(z.string()).max(L.files) }).nullable(),
})
export type StudioSaved = z.infer<typeof StudioSaved>

export const StudioRestore = z.strictObject({
  /** The newest version that the person saw. A newer one answers 409, because restoring would take back a change that they do not know. */
  base: VersionNumber,
  message: StudioMessage.default(''),
})
export type StudioRestore = z.input<typeof StudioRestore>

/** `value`: both changed it. `file`: the changes of this file cannot be joined at all, so a person chooses one of the two. */
export const STUDIO_CONFLICT_KINDS = ['value', 'deleted_by_them', 'deleted_by_me', 'order', 'comment', 'file'] as const
export const StudioConflict = z.strictObject({
  file: z.string(),
  /** Where in the file: the ids and fields down to the place, or the first line of a paragraph. Empty for the whole file. */
  path: z.array(z.string()),
  what: z.enum(STUDIO_CONFLICT_KINDS),
  /** What stood there before, what the newest version says and what was sent. A missing one was not there. */
  base: z.unknown().optional(),
  theirs: z.unknown().optional(),
  mine: z.unknown().optional(),
  /** Set when a value was too long to send: read the file in both versions. */
  long: z.literal(true).optional(),
})
export type StudioConflict = z.infer<typeof StudioConflict>

/** `details` of 409 `conflict`. */
export const StudioSaveConflict = z.strictObject({
  reason: z.enum(['same_place_changed', 'newer_version']),
  base: VersionNumber,
  currentVersion: VersionNumber,
  conflicts: z.array(StudioConflict).max(L.conflicts),
  /** All of them, also those that the list has no room for. */
  total: Count,
})
export type StudioSaveConflict = z.infer<typeof StudioSaveConflict>

/**
 * Why a file is refused: its name (`path`), sent `twice` in one change, `not_text`, over 1 MB (`too_large`), or text that is no YAML of a
 * package (`not_readable`, with its line). A file that can be read and says something wrong is a draft, and is saved.
 */
export const STUDIO_FILE_PROBLEMS = ['path', 'twice', 'not_text', 'too_large', 'not_readable'] as const
/** One entry of `details.files` of 400 `validation_failed`. */
export const StudioFileProblem = z.strictObject({
  file: z.string(),
  code: z.enum(STUDIO_FILE_PROBLEMS),
  message: z.string(),
  line: Count.optional(),
  column: Count.optional(),
})
export type StudioFileProblem = z.infer<typeof StudioFileProblem>

/** `?deleted=true`: the deleted ones that can still be brought back. */
export const StudioProjectsQuery = z.strictObject({ deleted: z.enum(['true', 'false']).default('false') })
export const StudioProjectList = z.strictObject({ projects: z.array(StudioProject).max(L.projects), limit: Count })
export type StudioProjectList = z.infer<typeof StudioProjectList>

export const StudioVersionsQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Only versions before this one: the last one of the page before. */
  before: z.coerce.number().int().min(1).optional(),
})
export const StudioVersionList = z.strictObject({ versions: z.array(StudioVersion).max(100), more: z.boolean() })
export type StudioVersionList = z.infer<typeof StudioVersionList>

const PROJECTS = '/api/v1/orgs/:orgId/studio/projects'
const PROJECT = `${PROJECTS}/:projectId` as const
const VERSION = `${PROJECT}/versions/:version` as const
const ofOrg = z.strictObject({ orgId: Id })
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofVersion = z.strictObject({ orgId: Id, projectId: Id, version: z.coerce.number().int().min(1).max(L.versions) })
const own = { auth: 'session', scope: 'org' } as const

export const STUDIO_PROJECT_ROUTES = {
  'studio.projects.list': defineRoute({ ...own, id: 'studio.projects.list', method: 'GET', path: PROJECTS, params: ofOrg, query: StudioProjectsQuery, response: StudioProjectList }),
  'studio.projects.create': defineRoute({
    ...own, id: 'studio.projects.create', method: 'POST', path: PROJECTS, params: ofOrg, body: StudioProjectCreate, response: StudioProject, status: 201, idempotency: 'supported', maxBodyBytes: L.requestBytes,
  }),
  'studio.projects.get': defineRoute({ ...own, id: 'studio.projects.get', method: 'GET', path: PROJECT, params: ofProject, response: StudioProject }),
  'studio.projects.update': defineRoute({ ...own, id: 'studio.projects.update', method: 'PATCH', path: PROJECT, params: ofProject, body: StudioProjectUpdate, response: StudioProject }),
  'studio.projects.delete': defineRoute({ ...own, id: 'studio.projects.delete', method: 'DELETE', path: PROJECT, params: ofProject, response: z.undefined(), status: 204 }),
  'studio.projects.bringBack': defineRoute({ ...own, id: 'studio.projects.bringBack', method: 'POST', path: `${PROJECT}/bring-back`, params: ofProject, response: StudioProject }),
  'studio.versions.list': defineRoute({ ...own, id: 'studio.versions.list', method: 'GET', path: `${PROJECT}/versions`, params: ofProject, query: StudioVersionsQuery, response: StudioVersionList }),
  'studio.versions.save': defineRoute({
    ...own, id: 'studio.versions.save', method: 'POST', path: `${PROJECT}/versions`, params: ofProject, body: StudioSave, response: StudioSaved, idempotency: 'supported', maxBodyBytes: L.requestBytes,
  }),
  'studio.versions.get': defineRoute({ ...own, id: 'studio.versions.get', method: 'GET', path: VERSION, params: ofVersion, response: StudioVersionDetail }),
  'studio.versions.files': defineRoute({ ...own, id: 'studio.versions.files', method: 'GET', path: `${VERSION}/files`, params: ofVersion, response: StudioFileList }),
  'studio.versions.file': defineRoute({ ...own, id: 'studio.versions.file', method: 'GET', path: `${VERSION}/file`, params: ofVersion, query: z.strictObject({ path: Path }), response: StudioFile }),
  'studio.versions.package': defineRoute({ ...own, id: 'studio.versions.package', method: 'GET', path: `${VERSION}/package`, params: ofVersion, response: StudioPackage }),
  'studio.versions.restore': defineRoute({ ...own, id: 'studio.versions.restore', method: 'POST', path: `${VERSION}/restore`, params: ofVersion, body: StudioRestore, response: StudioSaved, idempotency: 'supported' }),
} as const
