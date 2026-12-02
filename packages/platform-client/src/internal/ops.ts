/**
 * The operator routes of the internal listener (PLT-13: under `/internal/v1/ops/`, `auth: 'operator'`). A caller sends
 * PLT-01's operator token (`Authorization: Bearer <PLATFORM_OPERATOR_TOKEN>`) and its name in `X-Nexgile-Operator`
 * (a-z, 0-9, `.`, `_`, `-`); without the token the answer is 401, without the name 400, and on the public listener the
 * path does not exist (404). They are part of `ROUTES`, which the binder binds on the internal listener only, and
 * not at all while PLATFORM_OPERATOR_TOKEN is unset.
 *
 * GET /internal/v1/ops/launch-status   ops.launchStatus   OPS-10 step 2: the facts `bun run launch:check` reads that
 *                                                         are not metrics
 *
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'

const Time = z.iso.datetime({ offset: true })

/** One flag of OPS-16's registry as the environment has it now (its global value, without an organisation). */
export const LaunchStatusFlag = z.strictObject({
  key: z.string().min(1).max(100),
  enabled: z.boolean(),
  /** A kill switch of the registry (`killSwitch: true`), which launch:check's G18 expects every environment to have. */
  killSwitch: z.boolean(),
})

/**
 * The launch status (OPS-10 step 2). Counts only, never a name, an email address or an id: the answer goes into the
 * `--json` record of a stage-change pull request.
 */
export const LaunchStatus = z.strictObject({
  /** NEXGILE_ENV of the answering instance */
  env: z.string(),
  /** NEXGILE_VERSION (the Git SHA of the release); null when the build did not set it */
  release: z.string().nullable(),
  flags: z.array(LaunchStatusFlag),
  /** `cloud.beta_allowlist` is on */
  betaAllowlist: z.boolean(),
  /**
   * The environment's runner cap in force (OPS-13's PLATFORM_MAX_RUNNING_RUNNERS: required in staging and production,
   * 10 by default elsewhere); null from a service without one
   */
  maxRunningRunners: z.number().int().positive().nullable(),
  /**
   * Organisations that are not deleted and are not internal: not the synthetic monitoring one (`nexgile-synthetic`,
   * OPS-04), not a load-test one (`nexgile-load-*`, OPS-08), and not one whose owners all have an email on a staff
   * domain (PLATFORM_STAFF_EMAIL_DOMAINS). An organisation a staff member owns together with someone else counts.
   */
  externalOrgs: z.number().int().nonnegative(),
  /** People, not deleted, who are members of an external organisation and whose email is not on a staff domain */
  externalUsers: z.number().int().nonnegative(),
  /** When OPS-13's abuse detector (`abuse.detect`) last finished a run; null when it never has */
  abuseDetectorLastRunAt: Time.nullable(),
  /** When OPS-07's retention job (`privacy.retention`) last finished a run; null when it never has */
  retentionJobLastRunAt: Time.nullable(),
  /** The version of each legal document the service asks people to accept (OPS-14), by document */
  legalVersions: z.record(z.string(), z.string()),
  /** PLT-12's email provider: `smtp`, or `log` and `memory`, which send nothing */
  emailProvider: z.string(),
})
export type LaunchStatus = z.infer<typeof LaunchStatus>

export const LAUNCH_STATUS_PATH = '/internal/v1/ops/launch-status'

export const OPS_ROUTES = {
  'ops.launchStatus': defineRoute({
    id: 'ops.launchStatus',
    method: 'GET',
    path: LAUNCH_STATUS_PATH,
    response: LaunchStatus,
    auth: 'operator',
    scope: 'none',
  }),
} as const
