/**
 * SCN-7: the check of new code against public code, the runner's side (under PLT-15's rules for runner routes):
 *
 * POST /internal/v1/runner/public-code          runner.publicCode         whether this workspace's code is checked
 * POST /internal/v1/runner/public-code/check    runner.publicCodeCheck    compares the fingerprints of new code, and keeps the record
 * POST /internal/v1/runner/public-code/lines    runner.publicCodeLines    the first lines of what was found, and the pull request that came of it
 *
 * The runner makes the fingerprints. The code itself does not leave the workspace for a comparison: `lines` brings the two first lines of a passage that
 * was found, for the record. The organisation and the workspace come from the credential.
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { Id } from '../schemas/common.ts'
import { PUBLIC_CODE_ACTIONS, PUBLIC_CODE_LIMITS, PUBLIC_CODE_STATES } from '../schemas/public-code.ts'

/** The part of the routes after `/internal/v1/runner/`. */
export const PUBLIC_CODE_ROUTE = 'public-code'

export const RUNNER_PUBLIC_CODE_LIMITS = {
  files: 2_000,
  /** Fingerprints of one question: about 60,000 new lines. */
  prints: 100_000,
  /** What an outside service gets of one question. */
  wfpChars: 2_000_000,
  bodyBytes: 8 * 1024 * 1024,
} as const
const L = RUNNER_PUBLIC_CODE_LIMITS

const Count = z.number().int().nonnegative()
const Path = z.string().min(1).max(4_096)
const Branch = z.string().min(1).max(255)
const Commit = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/)
const PullRequest = z.strictObject({ number: z.number().int().positive(), url: z.url({ protocol: /^https?$/ }).max(2_048) })

export const RunnerPublicCodeRequest = z.strictObject({ repositoryId: Id })
export const RunnerPublicCode = z.object({
  /** Off: the switch of the product, or the organisation did not turn it on. */
  isOn: z.boolean(),
  /** An outside service is asked too, so `wfp` is wanted. */
  service: z.boolean(),
  /** A pull request waits while nobody can compare. */
  waits: z.boolean().optional(),
})
export type RunnerPublicCode = z.infer<typeof RunnerPublicCode>

export const RunnerPublicCodeCheckRequest = z.strictObject({
  repositoryId: Id,
  branch: Branch,
  commit: Commit.nullable(),
  pullRequest: PullRequest.nullable(),
  /** Files with new lines. `prints`: hash, first line, last line and place of each fingerprint, four numbers in a row. */
  files: z.array(z.strictObject({ path: Path, lines: Count, tokens: Count, prints: z.array(z.number().nonnegative()).max(L.prints * 4).refine((p) => p.length % 4 === 0, 'four numbers for each fingerprint') })).max(L.files),
  /** The same files in the format of the outside service. Their names there are their places in `files`. */
  wfp: z.string().max(L.wfpChars).nullable(),
  /** Some new lines were not sent: there are too many. */
  leftOut: z.boolean(),
})
export type RunnerPublicCodeCheckRequest = z.input<typeof RunnerPublicCodeCheckRequest>

const Project = z.object({ name: z.string(), version: z.string(), licence: z.string() })
export const RunnerPublicCodeCheck = z.object({
  /** Null: the check was turned off meanwhile, and there is no record. */
  checkId: Id.nullable(),
  state: z.enum(PUBLIC_CODE_STATES),
  outcome: z.enum(['free', 'noted', 'rewrite', 'held']),
  hits: z.array(z.object({
    path: z.string(), from: Count, to: Count, alike: Count, project: Project, theirPath: z.string(), also: z.array(Project),
    action: z.enum(PUBLIC_CODE_ACTIONS),
  })),
})
export type RunnerPublicCodeCheck = z.infer<typeof RunnerPublicCodeCheck>

export const RunnerPublicCodeLinesRequest = z.strictObject({
  checkId: Id,
  /** `hit`: its place in the answer. */
  lines: z.array(z.strictObject({ hit: Count, text: z.array(z.string().max(2_000)).max(PUBLIC_CODE_LIMITS.linesShown) })).max(PUBLIC_CODE_LIMITS.hits),
  pullRequest: PullRequest.nullable(),
})
export type RunnerPublicCodeLinesRequest = z.input<typeof RunnerPublicCodeLinesRequest>
