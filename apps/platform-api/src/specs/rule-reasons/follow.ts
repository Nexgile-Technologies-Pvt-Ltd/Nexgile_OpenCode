/**
 * SOU-5: the job `specs.rule_reasons.follow` looks every 15 minutes whether a comparison that follows has something new to compare: a ticket
 * that came or has other words, a rule that changed, a file in Knowledge. Then it is read again and only what is new is compared, as
 * the person who started it and for as much as is left of the budget. At most once an hour for a project, so that a day of writing is not
 * compared sentence by sentence. A project that is archived or read only waits: it is compared when it is back, and never pauses for it.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import { readOnlyRow } from '../authz.ts'
import { projectRepositories } from '../design-docs/project-repositories.ts'
import { syncProjectRules } from '../feature-rules.ts'
import type { RuleReasonsEnv } from './env.ts'
import { said } from './events.ts'
import { compareKey, readCheck, readRepositoriesAgain } from './store.ts'
import { JOB_LEAST_USD, readAgain, whyUnavailable } from './work.ts'

export const RULE_REASONS_FOLLOW_JOB = 'specs.rule_reasons.follow'
export const FOLLOW_EVERY_MS = 3_600_000
const BATCH = 200

/** Has the comparisons that follow go on with what is new; answers how many. */
export async function followAll(env: RuleReasonsEnv): Promise<number> {
  let after: string | null = null
  let started = 0
  for (;;) {
    const from: string | null = after
    const rows: Array<{ orgId: string; id: string }> = await env.db.system(
      'rule_reasons.follow',
      (tx) => tx.named('specs.rule_reasons.follow_due')<{ orgId: string; id: string }>`
        select c.org_id::text as "orgId", c.id::text as id from rule_reason_checks c
          join spec_projects p on p.org_id = c.org_id and p.id = c.project_id and p.archived_at is null and not ${readOnlyRow(tx)}
        where c.follows and c.state = 'done' and c.updated_at < ${new Date(env.now() - FOLLOW_EVERY_MS)} and (${from}::uuid is null or c.id > ${from}::uuid) order by c.id limit ${BATCH}`,
      { name: 'specs.rule_reasons.follow_due' },
    )
    for (const row of rows) {
      try {
        if (await follow(env, row.orgId, row.id)) started++
      } catch (err) {
        // one project never keeps the others from theirs; the next look reads it again
        env.logger.warn('Reasons of rules: a comparison could not follow', { event: 'specs.rule_reasons.follow_failed', org_id: row.orgId, check_id: row.id, err })
      }
    }
    if (rows.length < BATCH) return started
    after = rows.at(-1)!.id
  }
}

async function follow(env: RuleReasonsEnv, orgId: string, id: string): Promise<boolean> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const check = await readCheck(tx, { id }, { lock: true })
      if (!check?.follows || check.state !== 'done' || check.budgetUsd - check.spentUsd < JOB_LEAST_USD || whyUnavailable(env, orgId, check.startedBy)) return false
      const at = new Date(env.now())
      await syncProjectRules(tx, check.projectId, at)
      const readKey = await compareKey(tx, check.projectId)
      if (readKey === check.readKey) return false
      await readRepositoriesAgain(tx, check.projectId, (await projectRepositories(tx, check.projectId)).filter((r) => !r.removed).map((r) => r.id), at)
      await readAgain(env, tx, check, { readKey }, 'follows')
      await said(tx, env.events, null, check, 'continued')
      return true
    },
    { name: 'specs.rule_reasons.follow' },
  )
}

export function registerFollow(registry: JobRegistry, envOf: () => RuleReasonsEnv): void {
  if (registry.has(RULE_REASONS_FOLLOW_JOB)) return
  registry.register(RULE_REASONS_FOLLOW_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 900 },
    maxAttempts: 3,
    async handler() {
      await followAll(envOf())
    },
  })
}
