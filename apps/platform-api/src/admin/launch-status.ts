/**
 * The launch status (OPS-10 step 2, docs/launch/checklist.md): the facts `bun run launch:check` reads that only the
 * running service knows and that are not metrics. One function, `buildLaunchStatus(deps)`, answers both the operator
 * route `GET /internal/v1/ops/launch-status` (ops-handlers.ts, on the internal listener) and
 * `scripts/launch-status.ts`, which staging and production run as a one-off task of the platform-api image.
 *
 * - The flags are OPS-16's registry evaluated without an organisation, after reading the stored rules again (a
 *   failed read keeps the rules last read; with none read yet, the answer is refused rather than the defaults).
 * - The counts read every organisation through the system task `launch.status` (SYSTEM_DB_USES.md) and return
 *   numbers only, never a name, an email address or an id: the answer goes into the `--json` record of a
 *   stage-change pull request. "External" leaves out deleted organisations, the synthetic monitoring one
 *   (`nexgile-synthetic`, OPS-04), the load-test ones (`nexgile-load-*`, OPS-08) and those whose owners all have an
 *   email on a staff domain (PLATFORM_STAFF_EMAIL_DOMAINS); its people are its members, not deleted, whose email is
 *   not on a staff domain, each counted once.
 * - The last runs are the newest `finished_at` of a `done` job of each kind (`done` jobs are kept 7 days).
 */
import type { Db } from '@nexgile/db'
import { ACCEPTED_DOCUMENTS, currentLegalVersion, type AcceptedDocument, type LegalVersion } from '@nexgile/platform-client'
import type { LaunchStatus } from '@nexgile/platform-client/internal'
import { isOwnerRow } from '../authz/own-roles.ts'
import type { PlatformConfig } from '../config.ts'
import type { FlagService } from '../flags/flags.ts'
import { FLAGS } from '../flags/registry.ts'
import { ABUSE_DETECT_JOB } from '../modules/abuse/detector.ts'
import { pgTextArray } from '../modules/usage/record.ts'
import { RETENTION_JOB } from '../privacy/retention-job.ts'

/** The synthetic monitoring organisation (OPS-04) and the prefix of the load-test ones (OPS-08). */
export const SYNTHETIC_ORG_SLUG = 'nexgile-synthetic'
export const LOAD_TEST_ORG_PREFIX = 'nexgile-load-'

export const BETA_ALLOWLIST_FLAG = 'cloud.beta_allowlist'

export interface LaunchStatusDeps {
  config: Pick<PlatformConfig, 'env' | 'version'> & {
    runners: Pick<PlatformConfig['runners'], 'maxRunningRunners'>
    email: Pick<PlatformConfig['email'], 'provider'>
    identity: Pick<PlatformConfig['identity'], 'staffEmailDomains'>
  }
  db: Db
  flags: Pick<FlagService, 'refresh' | 'flagsFor' | 'state'>
  legal: { readonly versions: Record<AcceptedDocument, readonly LegalVersion[]> }
}

/** The flags could not be read at all. */
export class LaunchStatusUnavailable extends Error {
  override readonly name = 'LaunchStatusUnavailable'
}

export interface LaunchCounts {
  externalOrgs: number
  externalUsers: number
  abuseDetectorLastRunAt: string | null
  retentionJobLastRunAt: string | null
}

/** The counts and last runs, in one read-only transaction of the system task `launch.status`. */
export async function readLaunchCounts(db: Db, staffEmailDomains: readonly string[]): Promise<LaunchCounts> {
  const staff = pgTextArray(staffEmailDomains.map((d) => d.toLowerCase()))
  return db.system(
    'launch.status',
    async (tx) => {
      const [counts] = await tx.named('launch.status.external')<{ orgs: string | number; users: string | number }>`
        with staff_users as (
          select id from users
          where primary_email is not null and lower(substring(primary_email::text from '@([^@]*)$')) = any(${staff}::text[])
        ),
        external_orgs as (
          select o.id from organizations o
          where o.deleted_at is null
            and o.slug <> ${SYNTHETIC_ORG_SLUG}
            and o.slug not like ${`${LOAD_TEST_ORG_PREFIX}%`}
            and not (
              exists (select 1 from memberships m where m.org_id = o.id and ${isOwnerRow(tx)})
              and not exists (
                select 1 from memberships m
                where m.org_id = o.id and ${isOwnerRow(tx)} and m.user_id not in (select id from staff_users)
              )
            )
        )
        select
          (select count(*) from external_orgs) as orgs,
          (select count(distinct m.user_id) from memberships m
             join users u on u.id = m.user_id
             where m.org_id in (select id from external_orgs)
               and u.deleted_at is null
               and u.id not in (select id from staff_users)) as users`
      const runs = await tx.named('launch.status.last_runs')<{ kind: string; at: Date | null }>`
        select kind, max(finished_at) as at from jobs
        where kind = any(${pgTextArray([ABUSE_DETECT_JOB, RETENTION_JOB])}::text[]) and status = 'done'
        group by kind`
      const lastRun = (kind: string) => {
        const at = runs.find((r) => r.kind === kind)?.at
        return at ? new Date(at).toISOString() : null
      }
      return {
        externalOrgs: Number(counts?.orgs ?? 0),
        externalUsers: Number(counts?.users ?? 0),
        abuseDetectorLastRunAt: lastRun(ABUSE_DETECT_JOB),
        retentionJobLastRunAt: lastRun(RETENTION_JOB),
      }
    },
    { name: 'launch.status' },
  )
}

/** The launch status of this environment now. */
export async function buildLaunchStatus(deps: LaunchStatusDeps): Promise<LaunchStatus> {
  const fresh = await deps.flags.refresh()
  if (!fresh && deps.flags.state.loadedAt === null) throw new LaunchStatusUnavailable('the feature flags cannot be read from the database')
  const values = deps.flags.flagsFor({})
  const flags = FLAGS.map(({ key, killSwitch }) => ({ key, enabled: values[key], killSwitch }))
  const counts = await readLaunchCounts(deps.db, deps.config.identity.staffEmailDomains)
  const legalVersions: Record<string, string> = {}
  for (const doc of ACCEPTED_DOCUMENTS) legalVersions[doc] = currentLegalVersion(doc, deps.legal.versions).version
  const { version } = deps.config
  return {
    env: deps.config.env,
    release: version && version !== 'dev' ? version : null,
    flags,
    betaAllowlist: (values as Record<string, boolean>)[BETA_ALLOWLIST_FLAG] === true,
    maxRunningRunners: deps.config.runners.maxRunningRunners > 0 ? deps.config.runners.maxRunningRunners : null,
    ...counts,
    legalVersions,
    emailProvider: deps.config.email.provider,
  }
}
