/**
 * Studio's projects (STU-2, docs/agents/projects.md): a project holds one agent package, a set of text files. Every change of it is a
 * new version, and no save ever overwrites one.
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
 * GET    /:projectId/sittings                    studio.versions.sittings   studio.project.view
 * POST   /:projectId/versions                    studio.versions.save       studio.package.edit
 * GET    /:projectId/versions/:version           studio.versions.get        studio.project.view
 * GET    /:projectId/versions/:version/files     studio.versions.files      studio.project.view
 * GET    /:projectId/versions/:version/file      studio.versions.file       studio.project.view
 * GET    /:projectId/versions/:version/package   studio.versions.package    studio.project.view
 * POST   /:projectId/versions/:version/restore   studio.versions.restore    studio.package.edit
 * GET    /:projectId/compare                     studio.versions.compare    studio.project.view
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { studioRead, studioWrite } from './studio-rights.ts'

const MiB = 1024 * 1024

export const STUDIO_PROJECT_LIMITS = {
  /** Projects of an organisation that are not deleted. */
  projects: 500,
  /** Versions of one project. Before it has them all, those from the middle of old sittings are put together. */
  versions: 5_000,
  /** The highest number of a version. Numbers count on when versions are put together. */
  versionNumber: 1_000_000,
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
const VersionNumber = z.number().int().min(1).max(L.versionNumber)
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

/** Somebody who changed something. `name` is null for a person who has left the organisation or deleted their account. */
export const StudioPerson = z.strictObject({
  id: Id,
  name: z.string().max(200).nullable(),
  /** The name of the API token through which they did it (OPN-1). Left out: they did it themselves, or it is not said here. */
  token: z.string().max(80).optional(),
})
export type StudioPerson = z.infer<typeof StudioPerson>

/**
 * Who sees a project (ORG-1, schemas/studio-access.ts): everybody in the organisation, whose role says what they may do there, or only the
 * people and groups that it names.
 */
export const STUDIO_PROJECT_ACCESS = ['everyone', 'people'] as const
export type StudioProjectAccessKind = (typeof STUDIO_PROJECT_ACCESS)[number]
/**
 * What somebody may do in a project, as far as their role in the organisation allows it. Each has the ones before it: look at it, change
 * it, approve in its business map and its releases, and say who sees it (and connect it with Git and delete it).
 */
export const STUDIO_PROJECT_RIGHTS = ['look', 'change', 'release', 'manage'] as const
export type StudioProjectRight = (typeof STUDIO_PROJECT_RIGHTS)[number]
/** Whether `has` holds `needed`: each right has the ones before it. */
export const studioRightHolds = (has: StudioProjectRight, needed: StudioProjectRight): boolean => STUDIO_PROJECT_RIGHTS.indexOf(has) >= STUDIO_PROJECT_RIGHTS.indexOf(needed)

/** The right on a project that an action on it needs, besides the role in the organisation that allows it. */
const NEEDS: Readonly<Record<string, StudioProjectRight>> = {
  'studio.project.view': 'look',
  'studio.package.edit': 'change',
  'studio.entry.approve': 'release',
  'studio.release.approve': 'release',
  // it signs a release and takes one back
  'studio.runtime.manage': 'release',
  'studio.git.manage': 'manage',
  'studio.project.share': 'manage',
  'studio.project.lock': 'release',
}
/** Whether the right on a project is enough for an action on it. An action that nobody thought of here is refused. */
export function studioRightAllows({ access = 'everyone', may = 'manage' }: { access?: StudioProjectAccessKind | undefined; may?: StudioProjectRight | undefined }, action: string): boolean {
  // to delete a project of some people is for whoever manages it; one that is for everybody is deleted by who may make one, as ever
  const needed = action === 'studio.project.create' ? (access === 'people' ? 'manage' : 'change') : NEEDS[action]
  return needed !== undefined && studioRightHolds(may, needed)
}

/** A unit of the organisation (ORG-3, schemas/studio-units.ts) to which something belongs. */
export const StudioUnitRef = z.strictObject({ id: Id, name: z.string() })
export type StudioUnitRef = z.infer<typeof StudioUnitRef>
/** The unit of a project. `name` null: the person who asks has a right on the project and no place in its unit. */
export const StudioUnitOfProject = z.strictObject({ id: Id, name: z.string().nullable() })
export type StudioUnitOfProject = z.infer<typeof StudioUnitOfProject>
/** The unit of a Runtime, a shared text or an entry of the app store, with the right of the person who asks on such things there. Left out: it belongs to the whole organisation. */
export const StudioUnitOfThing = z.strictObject({ id: Id, name: z.string(), may: z.enum(STUDIO_PROJECT_RIGHTS) })
export type StudioUnitOfThing = z.infer<typeof StudioUnitOfThing>
/**
 * The unit to which something new belongs, or null for the whole organisation. Left out: the only unit in which the person works. 400
 * `which_unit` when that does not say it.
 */
export const StudioUnitForNew = Id.nullable().optional()

/** A lock on a project or on a part of it (ORG-4, schemas/studio-locks.ts). */
export const STUDIO_LOCK_LIMITS = {
  /** Locks of one project that hold at the same time, and those that have ended which it still shows. */
  open: 50,
  ended: 200,
  /** The record of the organisation keeps it, whose texts are at most this long. */
  reason: 200,
  words: 200,
  /** Days until which a lock can last. One without an end lasts until somebody unlocks. */
  days: 366,
} as const

export const STUDIO_LOCK_PARTS = ['project', 'folder', 'file'] as const
export type StudioLockPart = (typeof STUDIO_LOCK_PARTS)[number]
/** What a lock on `path` is about. */
export const studioLockPart = (path: string): StudioLockPart => (path === '' ? 'project' : path.endsWith('/') ? 'folder' : 'file')

/** Whether a lock on `path` holds `file`. A path is empty for the whole project, ends with a slash for a folder, and else is a file. */
export const studioLockHolds = (path: string, file: string): boolean => path === '' || path === file || (path.endsWith('/') && file.startsWith(path))

export const StudioLock = z.strictObject({
  id: Id,
  /** Empty: the whole project. With a slash at its end: a folder. */
  path: z.string(),
  reason: z.string(),
  /** The newest version when it was locked. */
  version: VersionNumber,
  by: StudioPerson.nullable(),
  at: Timestamp,
  /** When it ends by itself. */
  until: Timestamp.nullable(),
  /** Null while it holds. `by` is null when its time was over. */
  ended: z.strictObject({ at: Timestamp, by: StudioPerson.nullable(), byItself: z.boolean() }).nullable(),
})
export type StudioLock = z.infer<typeof StudioLock>

/** `details` of 409 `conflict` when something would change what is locked. */
export const StudioLocked = z.strictObject({
  reason: z.literal('locked'),
  lock: StudioLock,
  /** The files of the change that it holds, the first few, and how many there are. Empty when the change is about the whole project. */
  files: z.array(z.string()).max(20),
  total: Count,
})
export type StudioLocked = z.infer<typeof StudioLocked>

/** The branch of a project that has more than one, for the pages of the project. */
export const StudioBranchOfProject = z.strictObject({
  name: z.string(),
  /** The project of the main branch, which is this one when `isMain` says so. */
  main: Id,
  isMain: z.boolean(),
  /** Branches of the project that are not deleted. */
  count: Count,
  /** As in `StudioBranch`. */
  protected: z.boolean(),
  mayRelease: z.boolean(),
  mayChange: z.boolean(),
})
export type StudioBranchOfProject = z.infer<typeof StudioBranchOfProject>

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
  /** Who sees it. Left out by a server from before ORG-1: everybody. */
  access: z.enum(STUDIO_PROJECT_ACCESS).optional(),
  /** What the person who asks may do in it, as far as their role allows it. Left out as `access` is: all that the role allows. */
  may: z.enum(STUDIO_PROJECT_RIGHTS).optional(),
  /** The unit that it belongs to (ORG-3). Left out: the whole organisation. */
  unit: StudioUnitOfProject.optional(),
  /** What is locked in it (ORG-4). Only the answer about one project has it, and only while something is locked. */
  locks: z.array(StudioLock).max(STUDIO_LOCK_LIMITS.open).optional(),
  /** Which branch this is (BLD-8, schemas/studio-branches.ts). Left out: the project has one branch. Only the answer about one project has it. */
  branch: StudioBranchOfProject.optional(),
  /** Notes on its pictures that nobody has closed (FLW-8). Only the list of projects says it, and only when there is one. */
  openNotes: Count.optional(),
})
export type StudioProject = z.infer<typeof StudioProject>

/**
 * Who wrote a version: a person by hand, the assistant for a person who took its proposal, or the customer's own Git. `review`: a person
 * approved entries of the business map that others wrote (ONT-6), so nobody changed what the package says.
 */
export const STUDIO_MADE_BY = ['person', 'assistant', 'git', 'review'] as const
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
  /** The version before it that the project still has; null for the first one. */
  previous: VersionNumber.nullable(),
  /** How many versions it stands for: more than 1 after older ones were put into it, because the project had no room. */
  standsFor: z.number().int().min(1),
  /** Not all of these are by `author`: what other people changed was put into it too. */
  withOthers: z.boolean(),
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

/** When the agents of a project read a text: at every call of their model, before their own instructions (LIB-3), or when they need it. */
export const STUDIO_TEXT_READ = ['always', 'when_needed'] as const
export type StudioTextRead = (typeof STUDIO_TEXT_READ)[number]

export const StudioProjectCreate = z
  .strictObject({
    title: StudioProjectTitle,
    description: StudioProjectDescription.default(''),
    /** The files of version 1. An empty package is a valid beginning. */
    files: z.array(StudioFileInput).max(L.files).default([]),
    message: StudioMessage.default(''),
    /** Begins with the files of this version of another project instead. Those who changed them since its last release count as writers here too. */
    from: z.strictObject({ projectId: Id, version: VersionNumber }).optional(),
    /**
     * Who sees it from its first moment. Left out: as the organisation says (`studio.access.settings`). A copy of a project that only some
     * people see is for its maker alone at first, whatever stands here.
     */
    access: z.enum(STUDIO_PROJECT_ACCESS).optional(),
    /**
     * The unit that it belongs to (ORG-3), or null for the whole organisation. Left out: the only unit in which the person may change
     * projects, or the organisation when there is none. With several, 400 `which_unit` asks for it. A copy belongs where the first one does.
     */
    unitId: Id.nullable().optional(),
    /**
     * Shared texts and skills of the organisation that come with it (LIB-3), each in the newest version that projects can take, and read by all of
     * its first agents. 409 `newer_text` when somebody wrote a newer one meanwhile, `name_taken` when a file of the project has its name, and as in
     * `studio.texts.take` for one that is not for this project.
     */
    texts: z.array(z.strictObject({ textId: Id, version: z.number().int().min(1).max(10_000), read: z.enum(STUDIO_TEXT_READ).default('when_needed') })).max(100).default([]),
  })
  .refine((body) => body.from === undefined || body.files.length === 0, 'give the files or the project to begin with, not both')
  .refine((body) => body.from === undefined || body.texts.length === 0, { path: ['texts'], message: 'a copy has the texts of the other project already' })
export type StudioProjectCreate = z.input<typeof StudioProjectCreate>

export const StudioProjectUpdate = z
  .strictObject({
    title: StudioProjectTitle.optional(), description: StudioProjectDescription.optional(),
    /** What the person saw of what they change. When somebody else has changed it since, nothing happens: 409 `changed_meanwhile`, with what stands there `now`. */
    was: z.strictObject({ title: z.string().max(L.title).optional(), description: z.string().max(L.description).optional() }).optional(),
  })
  .refine((body) => body.title !== undefined || body.description !== undefined, 'name something to change')
export type StudioProjectUpdate = z.input<typeof StudioProjectUpdate>

/** One change: only the files that are new, have another content, or are deleted. */
export const StudioSave = z.strictObject({
  /** The version that the change was made on. */
  base: VersionNumber,
  /** What changed, in one sentence. */
  message: StudioMessage.default(''),
  /** A person wrote `message` for this version: it ends its line in the list of sittings, and it never goes into another version. */
  named: z.boolean().default(false),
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

export const StudioProjectsQuery = z.strictObject({
  /** `true`: the deleted ones that can still be brought back. */
  deleted: z.enum(['true', 'false']).default('false'),
  /** The projects of one page: all of them when it is left out. */
  limit: z.coerce.number().int().min(1).max(L.projects).default(L.projects),
  /** `nextCursor` of the page before. */
  cursor: z.string().max(200).optional(),
})
/** The last changed ones first. `limit`: how many an organisation can have. `nextCursor`: null on the last page. */
export const StudioProjectList = z.strictObject({ projects: z.array(StudioProject).max(L.projects), limit: Count, nextCursor: z.string().nullable().default(null) })
export type StudioProjectList = z.infer<typeof StudioProjectList>

export const StudioVersionsQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(500).default(50),
  /** Only versions before this one: the last one of the page before. */
  before: z.coerce.number().int().min(1).max(L.versionNumber).optional(),
})
export const StudioVersionList = z.strictObject({ versions: z.array(StudioVersion).max(500), more: z.boolean() })
export type StudioVersionList = z.infer<typeof StudioVersionList>

/**
 * What names a version, so that it has a line of its own: a release, a test report, the state of the project's folder in Git or something
 * that came from there. `lock`: it was the newest one when something was locked. `comparison`: somebody compared it with another version. It ends its line then, and what came after it begins the next.
 */
export const STUDIO_VERSION_MARKS = ['release', 'tests', 'git', 'lock', 'comparison'] as const
export type StudioVersionMark = (typeof STUDIO_VERSION_MARKS)[number]

/** The changes that one person made in one go: the same person in the same way, a few minutes between two of them, and nobody else's. */
export const StudioSitting = z.strictObject({
  /** The newest version of the sitting, and the number of the oldest one. */
  last: StudioVersion,
  first: VersionNumber,
  /** The version before the sitting; null when it began the project. */
  before: VersionNumber.nullable(),
  startedAt: Timestamp,
  /** The versions of the sitting that the project has, and the changes that were saved in it: more when some were put together. */
  versions: Count,
  changes: Count,
  /** What names `last`. */
  marks: z.array(z.enum(STUDIO_VERSION_MARKS)),
})
export type StudioSitting = z.infer<typeof StudioSitting>

export const StudioSittingsQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Only sittings before this version: the `first` of the last one of the page before. */
  before: z.coerce.number().int().min(1).max(L.versionNumber).optional(),
})
export const StudioSittingList = z.strictObject({ sittings: z.array(StudioSitting).max(100), more: z.boolean() })
export type StudioSittingList = z.infer<typeof StudioSittingList>

/** `details` of 404 for a version that was put together with others: `into` is the one that has its changes now. */
export const StudioVersionPutTogether = z.strictObject({ reason: z.literal('put_together'), into: VersionNumber })
export type StudioVersionPutTogether = z.infer<typeof StudioVersionPutTogether>

// ── what is different between two versions (STU-7) ───────────────────────────

export const STUDIO_COMPARISON_LIMITS = {
  /** Changes in one answer, the riskier ones first. `total` counts all. */
  changes: 2_000,
  /** Characters of one value. */
  valueChars: 4_000,
  /** Of a text up to this length both sides are sent, and of a longer one the words that are different. */
  shortText: 160,
  /** Versions that are named for one change. */
  makers: 20,
  /** Agents, workflows and tests that are named for one change. */
  touched: 20,
  /** Notes on the pictures that are named, and the characters of each. */
  notes: 50,
  noteChars: 300,
} as const
const C = STUDIO_COMPARISON_LIMITS

/** As `describeChanges` of `@nexgile/agent-spec/changes` says (docs/agents/changes.md). `unclear` belongs beside `riskier`. */
export const STUDIO_RISKS = ['riskier', 'unclear', 'neutral', 'safer'] as const
export type StudioRisk = (typeof STUDIO_RISKS)[number]
export const STUDIO_CHANGE_KINDS = ['added', 'removed', 'changed', 'moved', 'renamed'] as const
export type StudioChangeKind = (typeof STUDIO_CHANGE_KINDS)[number]

/** `gap`: words that are the same on both sides and were left out. */
export const StudioTextPiece = z.strictObject({ kind: z.enum(['same', 'removed', 'added', 'gap']), text: z.string() })
export type StudioTextPiece = z.infer<typeof StudioTextPiece>

/** The words of a source of an entry of the business map. */
export const StudioQuote = z.strictObject({
  kind: z.string(),
  ref: z.string(),
  place: z.string().optional(),
  /** Null: this person may not open the source. */
  text: z.string().nullable(),
})
export type StudioQuote = z.infer<typeof StudioQuote>

/** One thing that means something else in the newer version. `key` and `kind` choose the sentence. */
export const StudioChange = z.strictObject({
  key: z.string(),
  kind: z.enum(STUDIO_CHANGE_KINDS),
  risk: z.enum(STUDIO_RISKS),
  file: z.string(),
  /** The kind of the file: `actions`, `workflows`. */
  part: z.string(),
  id: z.string().optional(),
  title: z.string().optional(),
  /** Inside the file, from the outside to the inside: the step, then the field of its form. */
  inside: z.array(z.strictObject({ what: z.string(), id: z.string().optional(), title: z.string().optional() })),
  before: z.unknown().optional(),
  after: z.unknown().optional(),
  /** Of a long text, instead of the two values. */
  words: z.array(StudioTextPiece).optional(),
  /** For a change of the source of an entry. */
  quotes: z.strictObject({ before: z.array(StudioQuote), after: z.array(StudioQuote) }).optional(),
  /** The values or the words are longer than what stands here. */
  cut: z.literal(true).optional(),
  /** The line in the file, on each side. */
  line: z.strictObject({ before: Count.optional(), after: Count.optional() }),
  /** The versions that made this change, the newest first. `sure` is false when it was one or several of these. */
  by: z.array(VersionNumber).max(C.makers),
  sure: z.boolean(),
  /** Its place in `touched`. */
  touches: Count,
})
export type StudioChange = z.infer<typeof StudioChange>

const Users = z.strictObject({ total: Count, first: z.array(z.strictObject({ id: z.string(), title: z.string().optional() })).max(C.touched) })
/** What uses the thing that is different, also through something else. */
export const StudioTouched = z.strictObject({ agents: Users, workflows: Users, tests: Users })
export type StudioTouched = z.infer<typeof StudioTouched>

export const STUDIO_NOTE_CHANGES = ['written', 'answered', 'closed', 'opened', 'changed', 'deleted'] as const
export type StudioNoteChangeKind = (typeof STUDIO_NOTE_CHANGES)[number]
/** What was done with a note on a picture (FLW-8). It is no change of what the package does. */
export const StudioNoteChange = z.strictObject({
  what: z.enum(STUDIO_NOTE_CHANGES),
  id: z.string(),
  workflow: z.string(),
  /** Null: it stands at a free place of the picture. */
  step: z.string().nullable(),
  /** Who wrote it, answered it or closed it. Null: the files do not say it. */
  by: z.string().nullable(),
  /** The beginning of the note, or of the last answer, in Markdown. */
  text: z.string(),
})
export type StudioNoteChange = z.infer<typeof StudioNoteChange>

/** `raised`: an older format, compared as if it had the newest one. `unknown`: a format that this version of the app does not know. */
export const STUDIO_SIDE_FORMATS = ['current', 'raised', 'unknown'] as const
export type StudioSideFormat = (typeof STUDIO_SIDE_FORMATS)[number]

/**
 * `from` may be newer than `to`: then it says what would change by going back. Without `from`, `to` is compared with nothing. With `of`,
 * `from` is a version of that other branch of the project (BLD-8).
 */
export const StudioCompareQuery = z.strictObject({
  of: Id.optional(),
  from: z.coerce.number().int().min(1).max(L.versionNumber).optional(),
  to: z.coerce.number().int().min(1).max(L.versionNumber),
})
export const StudioComparison = z.strictObject({
  from: VersionNumber.nullable(),
  to: VersionNumber,
  /** Where `from` is a version of another branch: which one, and that version. `versions` are those of the branch of `to` alone. */
  of: z.strictObject({ id: Id, name: z.string(), version: StudioVersion }).optional(),
  /** `from`, `to`, and every version that a change names, the newest first. */
  versions: z.array(StudioVersion),
  /** `riskier`, `unclear`, `neutral`, `safer`; within one of them actions first, then what else can do something. */
  changes: z.array(StudioChange).max(C.changes),
  /** How many of each risk there are, also those that the list has no room for. */
  total: z.strictObject({ riskier: Count, unclear: Count, neutral: Count, safer: Count }),
  /** Files that say the same in another way: comments, spaces, the order of fields. */
  form: z.array(z.string()),
  /** Files with a mistake on a side, so that nobody can say what changed in them. */
  unreadable: z.array(z.strictObject({ file: z.string(), before: z.boolean(), after: z.boolean() })),
  touched: z.array(StudioTouched),
  format: z.strictObject({ before: z.enum(STUDIO_SIDE_FORMATS).nullable(), after: z.enum(STUDIO_SIDE_FORMATS) }),
  /** Not there when nobody did anything with a note. `total` counts also those that the list has no room for. */
  notes: z.strictObject({ total: Count, changes: z.array(StudioNoteChange).max(C.notes) }).optional(),
})
export type StudioComparison = z.infer<typeof StudioComparison>

// ── a project as one file (FLW-8) ────────────────────────────────────────────

/** How a project is saved as one file. Both hold the same files. */
export const STUDIO_FILE_KINDS = ['zip', 'tar.gz'] as const
export type StudioFileKind = (typeof STUDIO_FILE_KINDS)[number]
/** Why no file is made: something in these files looks like a key or a password. `total` counts all of them. */
export const StudioFileSecrets = z.strictObject({ reason: z.literal('secret'), files: z.array(z.strictObject({ path: z.string(), line: Count })).max(20), total: Count })
export type StudioFileSecrets = z.infer<typeof StudioFileSecrets>

const PROJECTS = '/api/v1/orgs/:orgId/studio/projects'
const PROJECT = `${PROJECTS}/:projectId` as const
const VERSION = `${PROJECT}/versions/:version` as const
const ofOrg = z.strictObject({ orgId: Id })
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofVersion = z.strictObject({ orgId: Id, projectId: Id, version: z.coerce.number().int().min(1).max(L.versionNumber) })
/**
 * Of a route that reads whole packages. It waits up to 10 seconds for a place and works up to 25 with the package, and saves then. The browser
 * waits 5 seconds longer, and hears what came of it. The other routes of Studio keep the 15 seconds of the client.
 */
export const STUDIO_PACKAGE_WORK = { answerSeconds: 50 } as const

export const STUDIO_PROJECT_ROUTES = {
  'studio.projects.list': defineRoute({ ...studioRead, id: 'studio.projects.list', method: 'GET', path: PROJECTS, params: ofOrg, query: StudioProjectsQuery, response: StudioProjectList }),
  'studio.projects.create': defineRoute({
    ...studioWrite, id: 'studio.projects.create', ...STUDIO_PACKAGE_WORK, method: 'POST', path: PROJECTS, params: ofOrg, body: StudioProjectCreate, response: StudioProject, status: 201, idempotency: 'supported', maxBodyBytes: L.requestBytes,
  }),
  'studio.projects.get': defineRoute({ ...studioRead, id: 'studio.projects.get', method: 'GET', path: PROJECT, params: ofProject, response: StudioProject }),
  'studio.projects.update': defineRoute({ ...studioWrite, id: 'studio.projects.update', method: 'PATCH', repeatable: true, path: PROJECT, params: ofProject, body: StudioProjectUpdate, response: StudioProject }),
  'studio.projects.delete': defineRoute({ ...studioWrite, id: 'studio.projects.delete', method: 'DELETE', repeatable: true, path: PROJECT, params: ofProject, response: z.undefined(), status: 204 }),
  'studio.projects.bringBack': defineRoute({ ...studioWrite, id: 'studio.projects.bringBack', method: 'POST', repeatable: true, path: `${PROJECT}/bring-back`, params: ofProject, response: StudioProject }),
  'studio.versions.list': defineRoute({ ...studioRead, id: 'studio.versions.list', method: 'GET', path: `${PROJECT}/versions`, params: ofProject, query: StudioVersionsQuery, response: StudioVersionList }),
  'studio.versions.sittings': defineRoute({ ...studioRead, id: 'studio.versions.sittings', method: 'GET', path: `${PROJECT}/sittings`, params: ofProject, query: StudioSittingsQuery, response: StudioSittingList }),
  'studio.versions.save': defineRoute({
    ...studioWrite, id: 'studio.versions.save', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${PROJECT}/versions`, params: ofProject, body: StudioSave, response: StudioSaved, idempotency: 'supported', maxBodyBytes: L.requestBytes,
  }),
  'studio.versions.get': defineRoute({ ...studioRead, id: 'studio.versions.get', method: 'GET', path: VERSION, params: ofVersion, response: StudioVersionDetail }),
  'studio.versions.files': defineRoute({ ...studioRead, id: 'studio.versions.files', method: 'GET', path: `${VERSION}/files`, params: ofVersion, response: StudioFileList }),
  'studio.versions.file': defineRoute({ ...studioRead, id: 'studio.versions.file', method: 'GET', path: `${VERSION}/file`, params: ofVersion, query: z.strictObject({ path: Path }), response: StudioFile }),
  'studio.versions.package': defineRoute({ ...studioRead, id: 'studio.versions.package', method: 'GET', path: `${VERSION}/package`, params: ofVersion, response: StudioPackage }),
  'studio.versions.download': defineRoute({
    ...studioRead, id: 'studio.versions.download', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${VERSION}/download`, params: ofVersion, query: z.strictObject({ as: z.enum(STUDIO_FILE_KINDS) }),
    response: { kind: 'stream', contentTypes: ['application/zip', 'application/gzip'] },
  }),
  'studio.versions.restore': defineRoute({ ...studioWrite, id: 'studio.versions.restore', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${VERSION}/restore`, params: ofVersion, body: StudioRestore, response: StudioSaved, idempotency: 'supported' }),
  'studio.versions.compare': defineRoute({ ...studioRead, id: 'studio.versions.compare', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PROJECT}/compare`, params: ofProject, query: StudioCompareQuery, response: StudioComparison }),
} as const
