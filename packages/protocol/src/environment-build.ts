/**
 * The build of an environment (MCH-3, docs/cloud/environments.md) on the machine without people that platform-api
 * started for it. The runner clones the repositories, reads their descriptions, runs the steps and the check command,
 * makes sure that no secret lies on the disk and gets the disk ready to be copied. platform-api's `environments`
 * service, the only caller (the cloud table marks the channels `callers: 'platform'`), uses:
 *
 * - `environmentBuild:start` (workspaceId, `EnvironmentBuildRequest`) → `EnvironmentBuildStatus`: starts the build, or
 *   answers with the one that runs or ran under this id. A runner does one build in its life.
 * - `environmentBuild:status` (workspaceId, `{ buildId, after }`) → `EnvironmentBuildStatus` with the lines of the log
 *   after `after`; `phase: 'unknown'` when this runner knows nothing of the build (it was started again).
 * - `environmentBuild:stop` (workspaceId, `{ buildId }`) → `EnvironmentBuildStatus`: ends the command that runs.
 *
 * Browser-safe: types and checks only.
 */
import type { EnvironmentNote, EnvironmentPort, EnvironmentProblem, RebuildWhen } from '@nexgile/shared/environments'

export const ENVIRONMENT_BUILD_LIMITS = Object.freeze({
  repositories: 5,
  /** Minutes of a whole build, without the clone. */
  minutes: 120,
  /** Characters of the log of one step: its beginning, and its end once more is printed. */
  stepHeadChars: 256 * 1024,
  stepTailChars: 64 * 1024,
  /** Characters of one answer's lines, and of one line. */
  answerChars: 256 * 1024,
  lineChars: 4_000,
  descriptionBytes: 64 * 1024,
  /** A secret with fewer characters cannot be searched for: it would be found in every file. */
  secretChars: 8,
  /** Packages that a good build names, and the characters that they take together. */
  packages: 30_000,
  packagesChars: 2_000_000,
})

/**
 * `cloning`, `reading`: the repositories and their descriptions. `steps`, `check`: what the team wrote. `searching`: is a
 * secret on the disk? `sealing`: the disk is made ready to be copied. `good`, `failed`, `stopped`: the end.
 */
export type EnvironmentBuildPhase = 'unknown' | 'cloning' | 'reading' | 'steps' | 'check' | 'searching' | 'sealing' | 'good' | 'failed' | 'stopped'

export const ENVIRONMENT_BUILD_ENDED: ReadonlySet<EnvironmentBuildPhase> = new Set(['good', 'failed', 'stopped'])

export const ENVIRONMENT_BUILD_ERRORS = [
  /** A description has a mistake. */
  'description',
  /** A repository could not be cloned. */
  'repository',
  /** Something needs the rights of an administrator. */
  'needs_admin',
  /** A secret that the description names is not there for builds, or it is too short to search for. */
  'secret_missing',
  'secret_too_short',
  'step_failed',
  'step_timeout',
  'check_failed',
  'check_timeout',
  'build_timeout',
  /** A step failed because an address did not answer. The build is worth another try later. */
  'network',
  'disk_full',
  'secret_on_disk',
  /** The search could not look at everything in its time: without it nothing is given on. */
  'search_failed',
  'internal',
] as const
export type EnvironmentBuildErrorCode = (typeof ENVIRONMENT_BUILD_ERRORS)[number]

export interface EnvironmentBuildRequest {
  buildId: string
  /** The number that people see. */
  number: number
  /** The described folder of the first repository; '' is its top. */
  folder: string
  /** Which of the workspace's repositories, the main one first. */
  repositories: Array<{ id: string; fullName: string }>
  /** The text of an organisation's description. Without it the first repository describes itself. */
  description?: string
  /**
   * A text that is tried (MCH-4, "Write it for me"): it counts as if it stood in `.nexgile/environment.yaml` of the described folder, whatever stands
   * there. The file in `reading` says `proposed` then; from a runner that does not know this field it does not.
   */
  proposed?: string
}

export interface EnvironmentBuildStep {
  kind: 'step' | 'check'
  label: string
  /** `owner/name` and the folder in it. */
  repository: string
  folder: string
  minutes: number
  state: 'waiting' | 'running' | 'done' | 'failed' | 'timeout' | 'skipped'
  exitCode?: number
  ms?: number
}

/** What the page shows of the descriptions. */
export interface EnvironmentBuildReading {
  name?: string
  /** `text`: as the file stands in the repository at the commit, with every secret of the build masked. */
  files: Array<{ repository: string; path: string; text?: string; proposed?: true }>
  notes: EnvironmentNote[]
  problems: EnvironmentProblem[]
  packages: string[]
  features: string[]
  variables: string[]
  secrets: string[]
  ports: EnvironmentPort[]
  rebuild: RebuildWhen[]
  watch: string[]
}

export interface EnvironmentLogLine {
  /** Counts up from 1 over the whole build. */
  seq: number
  /** The index in `steps`; null for what the build itself says. */
  step: number | null
  at: string
  text: string
}

export interface EnvironmentBuildError {
  code: EnvironmentBuildErrorCode
  /** One sentence for a person, without a secret. */
  message: string
  step?: number
}

/** A package that a build holds: its ecosystem as in `@nexgile/shared/lock-packages`, its name, its version, and 1 when the project itself asks for it. */
export type EnvironmentBuildPackage = [ecosystem: string, name: string, version: string, isDirect: 0 | 1]

export interface EnvironmentBuildStatus {
  buildId: string
  phase: EnvironmentBuildPhase
  commits: Array<{ repositoryId: string; branch: string; commit: string }>
  reading: EnvironmentBuildReading | null
  /** Milliseconds that each phase took so far. */
  times: Partial<Record<EnvironmentBuildPhase, number>>
  steps: EnvironmentBuildStep[]
  error: EnvironmentBuildError | null
  /** What the clones, the steps' files and the caches take on the disk; null before the end. */
  bytes: number | null
  startedAt: string | null
  endedAt: string | null
  lines: EnvironmentLogLine[]
  /** More lines wait: ask again at once. */
  more: boolean
  /** Of a good build, with the last of its lines: what it holds (MCH-4). */
  packages?: EnvironmentBuildPackage[]
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const refuse = (message: string): never => {
  throw new TypeError(message)
}
const record = (raw: unknown): Record<string, unknown> => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : refuse('The request is not an object.'))
const uuid = (value: unknown, name: string): string => (typeof value === 'string' && UUID.test(value.toLowerCase()) ? value.toLowerCase() : refuse(`${name} is not an id.`))

export function checkEnvironmentBuildRequest(raw: unknown): EnvironmentBuildRequest {
  const r = record(raw)
  const buildId = uuid(r.buildId, 'buildId')
  if (!Number.isInteger(r.number) || (r.number as number) < 1) return refuse('number is a whole number from 1.')
  if (typeof r.folder !== 'string' || r.folder.length > 500 || /^\/|\\|\0/.test(r.folder) || (r.folder !== '' && r.folder.split('/').some((p) => p === '' || p === '.' || p === '..'))) return refuse('folder is not a folder inside the repository.')
  if (!Array.isArray(r.repositories) || r.repositories.length === 0 || r.repositories.length > ENVIRONMENT_BUILD_LIMITS.repositories) return refuse(`repositories are 1 to ${ENVIRONMENT_BUILD_LIMITS.repositories}.`)
  const repositories = r.repositories.map((one) => {
    const v = record(one)
    if (typeof v.fullName !== 'string' || !v.fullName || v.fullName.length > 500) return refuse('A repository has no name.')
    return { id: uuid(v.id, 'The id of a repository'), fullName: v.fullName }
  })
  if (new Set(repositories.map((x) => x.id)).size !== repositories.length) return refuse('A repository is named twice.')
  if (r.description !== undefined && (typeof r.description !== 'string' || r.description.length > ENVIRONMENT_BUILD_LIMITS.descriptionBytes)) return refuse('description is not a text of at most 64 KB.')
  if (r.proposed !== undefined && (typeof r.proposed !== 'string' || r.proposed.length > ENVIRONMENT_BUILD_LIMITS.descriptionBytes || r.description !== undefined)) return refuse('proposed is not a text of at most 64 KB beside no description.')
  return { buildId, number: r.number as number, folder: r.folder, repositories, ...(r.description === undefined ? {} : { description: r.description }), ...(r.proposed === undefined ? {} : { proposed: r.proposed as string }) }
}

export function checkEnvironmentBuildStatusRequest(raw: unknown): { buildId: string; after: number } {
  const r = record(raw)
  const after = r.after ?? 0
  if (!Number.isSafeInteger(after) || (after as number) < 0) return refuse('after is a whole number from 0.')
  return { buildId: uuid(r.buildId, 'buildId'), after: after as number }
}
