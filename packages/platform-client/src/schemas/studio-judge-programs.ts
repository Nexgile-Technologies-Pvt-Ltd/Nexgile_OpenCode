/**
 * Judges that are a program (EVA-5, docs/agents/judges.md#a-program-of-your-own): how one comes out of a project into the library, who approves it there, and how somebody tries one on the
 * last runs of a project. The program and its judge are files of the project, so writing one is saving a version of it.
 *
 * Under /api/v1/orgs/:orgId/studio, all of it behind the switches `studio.gaps.qua` and `studio.gaps.sbx`:
 *
 * POST   /projects/:projectId/judges/propose                         studio.judges.propose       studio.package.edit
 * POST   /judges/:judgeId/versions/:version/decide                   studio.judges.decide        studio.entry.approve
 * GET    /projects/:projectId/judges/try                             studio.judges.runs          studio.project.view
 * POST   /projects/:projectId/judges/try                             studio.judges.try           studio.package.edit
 * GET    /projects/:projectId/judges/try/:id                         studio.judges.tried         studio.project.view
 * POST   /projects/:projectId/judges/try/:id/stop                    studio.judges.stopTry       studio.package.edit
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'
import { StudioMessage, StudioPerson } from './studio-projects.ts'

export const STUDIO_JUDGE_PROGRAM_LIMITS = {
  /** Characters of a program, as `scriptText` of `@nexgile/agent-spec/schema`. */
  code: 80_000,
  /** Characters of the reason with which somebody approves or refuses a version. */
  reason: 500,
  /** The last tests, or the last tries, on which a program is tried at once. */
  runs: 20,
  /** Tries of a project that are kept, and for how many days. */
  tries: 20,
  days: 30,
  /** Characters of what a program saw that the page shows of each run. */
  shown: 4_000,
} as const
const L = STUDIO_JUDGE_PROGRAM_LIMITS

export const StudioJudgeLanguage = z.enum(['python', 'javascript'])
export type StudioJudgeLanguage = z.infer<typeof StudioJudgeLanguage>

export const StudioJudgeCode = z.strictObject({ language: StudioJudgeLanguage, text: z.string().min(1).max(L.code) })
export type StudioJudgeCode = z.infer<typeof StudioJudgeCode>

/** `waits`: nobody else has read its program yet, so no project can take it. A version without a program is open from its first moment. */
export const STUDIO_JUDGE_VERSION_STATES = ['waits', 'open', 'refused'] as const
export const StudioJudgeVersionState = z.enum(STUDIO_JUDGE_VERSION_STATES)
export type StudioJudgeVersionState = z.infer<typeof StudioJudgeVersionState>

/** Whether this person may approve or refuse a version, or why not: they may not approve, it is their own work, it is decided, or a newer one waits. */
export const STUDIO_JUDGE_DECISIONS = ['yes', 'no_right', 'own_work', 'decided', 'overtaken'] as const
export const StudioJudgeMayDecide = z.enum(STUDIO_JUDGE_DECISIONS)
export type StudioJudgeMayDecide = z.infer<typeof StudioJudgeMayDecide>

const Version = z.number().int().min(1).max(10_000)
const ProjectVersion = z.number().int().min(1).max(1_000_000)
const Name = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/, 'is the name of a file: small letters, digits and "-"')
const File = z.record(z.string().max(100), z.unknown())
const Count = z.number().int().min(0)

/** `name`: a judge of the project that is a program. `was`: the newest version of the library that the person saw, or null when it has no such judge. 409 `newer_judge` when it is another one. */
export const StudioJudgePropose = z.strictObject({ name: Name, /** The newest version of the project that the person saw. */ base: ProjectVersion, was: Version.nullable(), note: StudioMessage.default('') })
export type StudioJudgePropose = z.input<typeof StudioJudgePropose>

export const StudioJudgeDecide = z.strictObject({ decision: z.enum(['approve', 'refuse']), reason: z.string().trim().max(L.reason).default('') })
export type StudioJudgeDecide = z.input<typeof StudioJudgeDecide>

// ── trying one ───────────────────────────────────────────────────────────────

/** `tests`: the last tests of the project that a Runtime ran. `tries`: the last tries of its drafts. */
export const STUDIO_JUDGE_TRY_FROM = ['tests', 'tries'] as const
export const StudioJudgeTryFrom = z.enum(STUDIO_JUDGE_TRY_FROM)
export type StudioJudgeTryFrom = z.infer<typeof StudioJudgeTryFrom>

/** What a program can be tried on now. */
export const StudioJudgeRuns = z.strictObject({
  /** Null: no Runtime has sent any. `leftOut`: runs that were too long to come along. */
  tests: z.strictObject({ runs: Count, leftOut: Count, /** Of the project, which ran. */ version: ProjectVersion, at: Timestamp }).nullable(),
  tries: Count,
})
export type StudioJudgeRuns = z.infer<typeof StudioJudgeRuns>

export const StudioJudgeTryNew = z.strictObject({
  /** The name of its file in the project, which a test can name. */
  name: Name,
  /** The judge and its program as they stand on the page, saved or not. */
  file: File,
  code: StudioJudgeCode,
  from: StudioJudgeTryFrom,
  runtimeId: Id,
  area: z.string().min(1).max(63),
})
export type StudioJudgeTryNew = z.input<typeof StudioJudgeTryNew>

/** Its id alone: what the agents wrote is stored encrypted, and the answer to a press is kept for a day as it is, for whoever sends it twice. */
export const StudioJudgeTryMade = z.strictObject({ id: Id })
export type StudioJudgeTryMade = z.infer<typeof StudioJudgeTryMade>

export const STUDIO_JUDGE_TRY_STATES = ['waiting', 'running', 'done', 'failed', 'stopped'] as const
export const StudioJudgeTry = z.strictObject({
  id: Id,
  from: StudioJudgeTryFrom,
  runtime: z.string(),
  area: z.string(),
  startedBy: StudioPerson.nullable(),
  startedAt: Timestamp,
  state: z.enum(STUDIO_JUDGE_TRY_STATES),
  endedAt: Timestamp.nullable(),
  /** Why it failed. */
  message: z.string().nullable(),
  /** On which scale its marks are. */
  scale: z.strictObject({ least: Count, most: Count, goodFrom: Count }),
  /** Runs that were too long for it. */
  leftOut: Count,
  rows: z.array(z.strictObject({
    /** Of the test, or of what was tried. */
    title: z.string(),
    /** The test, by its id in the project. Null: a try. */
    test: z.string().nullable(),
    tryId: Id.nullable(),
    /** What the judge looks at and this run does not have, such as "${output.letter}". Then the program was not asked. */
    missing: z.string().nullable(),
    /** What the program got, as JSON: its beginning. */
    seen: z.string(),
    /** Null as long as there is no answer. */
    said: z.strictObject({
      /** Null: there is no mark, and the reason says why. */
      mark: Count.nullable(),
      reason: z.string(),
      /** The line of the program where it failed. */
      line: z.number().int().min(1).nullable(),
      printed: z.string(),
      /** How long the program ran, and the time with the box around it. */
      ms: z.number().min(0).nullable(),
      aroundMs: z.number().min(0).nullable(),
    }).nullable(),
  })).max(L.runs * 5),
})
export type StudioJudgeTry = z.infer<typeof StudioJudgeTry>
