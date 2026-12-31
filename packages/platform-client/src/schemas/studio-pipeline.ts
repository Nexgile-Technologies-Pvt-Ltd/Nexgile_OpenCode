/**
 * What a build server needs of Studio in one step each (OPN-1, docs/agents/build-server.md): send a whole package, wait for its tests, and
 * follow its release to a Runtime. Everything behind them is what a person uses too: the same rules, limits, locks, approvals and record.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId, all of it behind the switch `studio.gaps.opn`:
 *
 * POST   /package                          studio.pipeline.send      studio.package.edit   the package as the newest version, checked, and its tests begin
 * POST   /package/check                    studio.pipeline.check     studio.package.edit   the same check, and nothing is kept
 * GET    /test-runs/:testRunId             studio.pipeline.tests     studio.project.view   a run of the tests, with its report; `wait` waits for it
 * GET    /releases/:releaseId/progress     studio.pipeline.release   studio.project.view   how far a release is, and which Runtimes work with it
 * GET    /places                           studio.pipeline.places    studio.project.view   where the package works now, and what a program needs to call it there (TLK-3)
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { StudioFinding } from './studio-finding.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioMessage, StudioSaved } from './studio-projects.ts'
import { STUDIO_RELEASE_LIMITS, StudioRelease, StudioTestReport, StudioTestRun } from './studio-releases.ts'
import { studioRead, studioRelease, studioWrite } from './studio-rights.ts'
import { STUDIO_RUNTIME_LIMITS } from './studio-runtimes.ts'

export const STUDIO_PIPELINE_LIMITS = {
  /** The most seconds that one request waits. Many proxies close a connection that says nothing for a minute. */
  waitSeconds: 45,
  /** Mistakes and warnings that one answer names. */
  findings: 100,
  /** Files that stay out which one answer names. */
  left: 100,
  /** Areas of Runtimes in one answer. */
  places: 500,
  /** Workflows and agents of an area that others may ask over A2A, as `STUDIO_LINK_OPEN_MOST` of `@nexgile/agent-spec` says. */
  open: 500,
} as const
const L = STUDIO_PIPELINE_LIMITS

const Count = z.number().int().min(0)
const Version = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
const Name = z.string().trim().min(1).max(100)

/** What the check says about a package without an error. */
export const StudioPackageCheck = z.strictObject({
  warnings: Count,
  /** The warnings, the first ones. */
  findings: z.array(StudioFinding).max(L.findings),
})
export type StudioPackageCheck = z.infer<typeof StudioPackageCheck>

/** Files of the archive that are none of the package, such as a README, the first ones. */
export const StudioPackageLeft = z.strictObject({ total: Count, files: z.array(z.strictObject({ file: z.string(), why: z.enum(['no_part', 'link', 'outside']) })).max(L.left) })
export type StudioPackageLeft = z.infer<typeof StudioPackageLeft>

/**
 * Why no tests began: nobody asked for them; the package has none; no connected Runtime takes them; there are several and none was named;
 * those of another version run at the moment.
 */
export const STUDIO_NO_TESTS = ['not_asked', 'no_tests', 'no_place', 'several_places', 'others_run'] as const
export type StudioNoTests = (typeof STUDIO_NO_TESTS)[number]

export const StudioSentTests = z.discriminatedUnion('state', [
  /** `isNew`: false when the tests of exactly this version ran or run already. */
  z.strictObject({ state: z.literal('started'), isNew: z.boolean(), run: StudioTestRun }),
  z.strictObject({ state: z.literal('not_started'), why: z.enum(STUDIO_NO_TESTS), message: z.string(), /** With `others_run`: the run that is in the way. */ run: StudioTestRun.nullable() }),
])
export type StudioSentTests = z.infer<typeof StudioSentTests>

export const StudioSent = z.strictObject({
  version: Version,
  /** False: the newest version has exactly these files already, and no other one was made. */
  saved: z.boolean(),
  /** Only with an older `base`: what others changed since then is in this version too. */
  joined: StudioSaved.shape.joined,
  check: StudioPackageCheck,
  /** The entries of the business map in this version. A person approves each of them in Studio, and a release needs them all: what a file says about it does not count. */
  map: z.strictObject({ approved: Count, notApproved: Count }),
  left: StudioPackageLeft,
  tests: StudioSentTests,
})
export type StudioSent = z.infer<typeof StudioSent>

export const StudioPackageChecked = z.strictObject({ files: Count, check: StudioPackageCheck, left: StudioPackageLeft })
export type StudioPackageChecked = z.infer<typeof StudioPackageChecked>

/** `details` of 400 `validation_failed` for a package with mistakes: every one with its file and, where there is one, its line. Nothing was kept. */
export const StudioPackageMistakes = z.strictObject({ reason: z.literal('package'), mistakes: z.array(StudioFinding.pick({ code: true, file: true, line: true, path: true, message: true, fix: true })).max(L.findings), total: Count })
export type StudioPackageMistakes = z.infer<typeof StudioPackageMistakes>

/**
 * `details` of 409 `conflict` when the newest version is not the one that a program sent last, and the request did not say from which version
 * the package was made. `sentVersion`: the one that was sent, null when there is none or when changes of others went into it.
 */
export const StudioChangedSince = z.strictObject({ reason: z.literal('changed_since'), currentVersion: Version, sentVersion: Version.nullable() })
export type StudioChangedSince = z.infer<typeof StudioChangedSince>

/** The fields beside the file. All of them are texts, because they stand in a form. */
export const StudioSend = z.strictObject({
  /**
   * The version from which this package was made, or `newest`: it takes the place of whatever is there. Left out: the version that a program
   * sent last has to be the newest one. Otherwise somebody changed something meanwhile, and 409 `changed_since` says so.
   */
  base: z.union([z.literal('newest'), z.string().regex(/^[1-9]\d{0,6}$/, 'must be the number of a version, or "newest"')]).optional(),
  /** What is new, in one sentence: the number of the build, the title of the change. */
  message: StudioMessage.default(''),
  /** `no`: the tests do not begin. */
  tests: z.enum(['start', 'no']).default('start'),
  /** Where the tests run: the name or the id of a connected Runtime, and one of its areas for tests. Needed only when there is a choice. */
  runtime: Name.optional(),
  area: Name.optional(),
})
export type StudioSend = z.input<typeof StudioSend>

const wait = z.coerce.number().int().min(0).max(L.waitSeconds).default(0)

export const StudioTestRunQuery = z.strictObject({ /** Seconds to wait for the end of the run. The answer comes as soon as it is there. */ wait })
/** `report`: null as long as there is none, and when the run failed or was stopped. */
export const StudioTestRunWithReport = z.strictObject({ run: StudioTestRun, /** Whether the run is over: nothing more will come. */ isOver: z.boolean(), report: StudioTestReport.nullable() })
export type StudioTestRunWithReport = z.infer<typeof StudioTestRunWithReport>

/**
 * How far a release is. In the normal order: `asked`, somebody has to approve it; `approved`, somebody has to sign it; `published`, Runtimes
 * can install it; `working`, at least one Runtime works with it. The others end it: `refused`, `withdrawn`, `taken_back`, and `outdated`,
 * when the project was changed after somebody asked for it.
 */
export const STUDIO_RELEASE_STEPS = ['asked', 'approved', 'published', 'working', 'refused', 'withdrawn', 'taken_back', 'outdated'] as const
export type StudioReleaseStep = (typeof STUDIO_RELEASE_STEPS)[number]

export const StudioReleasePlace = z.strictObject({
  runtime: z.strictObject({ id: Id, name: z.string() }),
  area: z.string(),
  isTest: z.boolean(),
  /** False: nothing was heard of the Runtime for a while, and `version` is what it said then. */
  isThere: z.boolean(),
  /** The version of this package that works there, null when none does. */
  version: z.string().max(300).nullable(),
  /** It is exactly this release. */
  isThis: z.boolean(),
})
export type StudioReleasePlace = z.infer<typeof StudioReleasePlace>

export const StudioReleaseProgressQuery = z.strictObject({
  /** Seconds to wait until the release is there, or cannot get there any more. */
  wait,
  /** `published`: somebody approved and signed it. `working`: a Runtime works with it, for a real release in an area with real work. */
  until: z.enum(['approved', 'published', 'working']).default('published'),
})
export const StudioReleaseProgress = z.strictObject({
  release: StudioRelease,
  step: z.enum(STUDIO_RELEASE_STEPS),
  /** It is where `until` says, or further. */
  isReached: z.boolean(),
  /** It is there, or it will never get there: nobody has to ask again. */
  isOver: z.boolean(),
  /** The areas of connected Runtimes that take releases. Those that work with this one come first. */
  places: z.array(StudioReleasePlace).max(L.places),
})
export type StudioReleaseProgress = z.infer<typeof StudioReleaseProgress>

/** Parts of an area that decide what a program can do there, as `STUDIO_LINK_PROGRAM_PARTS` of `@nexgile/agent-spec` says. */
export const STUDIO_PROGRAM_PARTS = ['chat', 'files', 'a2a'] as const
/** An area in which a release of the project is active now. */
export const StudioPlaceForPrograms = z.strictObject({
  runtime: z.strictObject({ id: Id, name: z.string() }),
  /** False: it has said nothing for a while, so this is what it said last. */
  isThere: z.boolean(),
  area: z.string(),
  isTest: z.boolean(),
  /** The name of the package there, and the number of its release. */
  package: z.string(),
  version: z.string(),
  /** Where the files of this release are: a version of the project, or of one of its branches. */
  files: z.strictObject({ projectId: Id, version: Version }),
  /** Where the Runtime is, for people and programs. Null: its settings do not let Studio know it (`studio.tellsConsole`). */
  address: z.string().nullable(),
  /** What programs can use there. `open`: the workflows and agents of this package that others may ask over A2A. Null: the area has nothing for programs, or the Runtime does not say it. */
  programs: z.strictObject({
    has: z.array(z.enum(STUDIO_PROGRAM_PARTS)),
    open: z.array(z.strictObject({ kind: z.enum(['workflow', 'agent']), name: z.string(), address: z.string() })).max(L.open),
  }).nullable(),
})
export type StudioPlaceForPrograms = z.infer<typeof StudioPlaceForPrograms>
/** Those with real work come first. */
export const StudioPlacesForPrograms = z.strictObject({ places: z.array(StudioPlaceForPrograms).max(L.places) })
export type StudioPlacesForPrograms = z.infer<typeof StudioPlacesForPrograms>

const PROJECT = '/api/v1/orgs/:orgId/studio/projects/:projectId'
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
/** A `.tar.gz`, a `.tar` or a `.zip`, as `tar -czf` and `zip -r` make them. */
const FORM = { form: { file: 'package', contentType: 'application/gzip' }, maxBodyBytes: STUDIO_PROJECT_LIMITS.requestBytes } as const
/** The wait, and what the last look takes. */
const WAITS = { answerSeconds: L.waitSeconds + 10 } as const

export const STUDIO_PIPELINE_ROUTES = {
  'studio.pipeline.send': defineRoute({
    ...studioWrite, id: 'studio.pipeline.send', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${PROJECT}/package`, params: ofProject, ...FORM, body: StudioSend, response: StudioSent, status: 201, idempotency: 'supported',
  }),
  'studio.pipeline.check': defineRoute({
    ...studioWrite, id: 'studio.pipeline.check', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${PROJECT}/package/check`, params: ofProject, ...FORM, body: z.strictObject({}), response: StudioPackageChecked,
  }),
  'studio.pipeline.tests': defineRoute({
    ...studioRead, id: 'studio.pipeline.tests', ...WAITS, method: 'GET', path: `${PROJECT}/test-runs/:testRunId`, params: z.strictObject({ orgId: Id, projectId: Id, testRunId: Id }), query: StudioTestRunQuery, response: StudioTestRunWithReport,
  }),
  'studio.pipeline.release': defineRoute({
    ...studioRelease, id: 'studio.pipeline.release', ...WAITS, method: 'GET', path: `${PROJECT}/releases/:releaseId/progress`, params: z.strictObject({ orgId: Id, projectId: Id, releaseId: Id }), query: StudioReleaseProgressQuery, response: StudioReleaseProgress,
  }),
  'studio.pipeline.places': defineRoute({ ...studioRead, id: 'studio.pipeline.places', method: 'GET', path: `${PROJECT}/places`, params: ofProject, response: StudioPlacesForPrograms }),
} as const
