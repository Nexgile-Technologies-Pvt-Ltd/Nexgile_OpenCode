/** What is set for the commands in a repository's pull requests (DOR-9; packages/platform-client/src/schemas/comment-commands.ts has the shapes and who may call). */
import type { COMMENT_COMMAND_ROUTES, CommentCommandRepository } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { z } from 'zod'
import { handoffConfigOf } from '../../agent-limits/limits.ts'
import { orgScope } from '../../authz/authorize.ts'
import { memberMay, standingIn } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { budgetBounds, runBudget } from '../../handoff/service.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { personOf, signedIn, sourceOf } from '../../review/readable.ts'
import { COMMAND_PROVIDERS } from './store.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

interface Row {
  repositoryId: string
  provider: string
  isOn: boolean
  budgetUsd: number | null
  actsFor: string | null
  actsForName: string | null
  version: number
  changedAt: Date | null
}

const NAME = (tx: OrgTx) => tx.fragment`coalesce(nullif(left(u.display_name, 200), ''), left(u.primary_email::text, 200), '')`

const rowsOf = (tx: OrgTx, repositoryId: string | null) => tx.named('comment_commands.settings')<Row>`
  select r.id as "repositoryId", r.provider, coalesce(s.is_on, true) as "isOn", s.budget_usd::float8 as "budgetUsd", s.acts_for as "actsFor", ${NAME(tx)} as "actsForName", coalesce(s.version, 0) as version, s.changed_at as "changedAt"
  from repositories r
  left join comment_command_repositories s on s.org_id = r.org_id and s.repository_id = r.id
  left join memberships m on m.org_id = s.org_id and m.user_id = s.acts_for
  left join users u on u.id = m.user_id
  where r.org_id = ${tx.orgId} and r.removed_at is null and r.provider = any(${[...COMMAND_PROVIDERS]}::text[]) and (${repositoryId}::uuid is null or r.id = ${repositoryId}::uuid)
  order by r.full_name, r.id limit 5000`

/** Somebody who left the organisation is named no more: nothing is done for them. */
const json = (r: Row): z.input<typeof CommentCommandRepository> => ({
  repositoryId: r.repositoryId, isOn: r.isOn, budgetUsd: r.budgetUsd, actsFor: r.actsFor !== null && r.actsForName ? { userId: r.actsFor, name: r.actsForName } : null, version: r.version,
  changedAt: r.changedAt?.toISOString() ?? null,
})

/**
 * Whom somebody may name: a thread has the rights of the person whom it works for, in a workspace of theirs. So an administrator names themselves, or a person
 * who may work here and administers nothing, but never another administrator, whose rights they do not have.
 */
async function mayName(tx: OrgTx, by: string, userId: string): Promise<boolean> {
  const who = await standingIn(tx, userId)
  return who !== null && memberAllows(who, 'cowork.threads.start') && (userId === by || !memberAllows(who, 'git.installation.manage'))
}

const peopleToName = (tx: OrgTx, by: string) => tx.named('comment_commands.people')<{ userId: string; name: string }>`
  select u.id as "userId", ${NAME(tx)} as name from memberships m join users u on u.id = m.user_id
  where m.org_id = ${tx.orgId} and u.deleted_at is null and (m.ends_at is null or m.ends_at > now()) and ${memberMay(tx, 'cowork.threads.start')} and (m.user_id = ${by} or not ${memberMay(tx, 'git.installation.manage')})
  order by lower(u.display_name), u.id limit 1000`

export function commentCommandHandlers(deps: AppDeps): Handlers<typeof COMMENT_COMMAND_ROUTES> {
  return {
    'commentCommands.repositories.list': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        const bounds = budgetBounds(await handoffConfigOf(tx, deps.config.handoff))
        const userId = ctx.principal.kind === 'user' ? personOf(ctx) : null
        const who = userId && (await standingIn(tx, userId))
        const people = userId && who && memberAllows(who, 'git.installation.manage') ? await peopleToName(tx, userId) : []
        return { usualBudgetUsd: bounds.defaultBudgetUsd, maxBudgetUsd: bounds.maxBudgetUsd, people: people.map((p) => ({ ...p })), repositories: (await rowsOf(tx, null)).map(json) }
      },
    },

    'commentCommands.repositories.update': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: 'the row is written in the same transaction as the change' },
      async handle(ctx, { params, body }) {
        const userId = signedIn(ctx)
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            await tx.named('comment_commands.setting_lock')`select pg_advisory_xact_lock(hashtextextended(${`comment_commands.setting:${params.repositoryId}`}, 0))`
            const [before] = await rowsOf(tx, params.repositoryId)
            if (!before) throw new ApiError('not_found')
            const next = {
              isOn: body.isOn ?? before.isOn,
              budgetUsd: body.budgetUsd === undefined ? before.budgetUsd : body.budgetUsd === null ? null : runBudget(budgetBounds(await handoffConfigOf(tx, deps.config.handoff)), body.budgetUsd),
              actsFor: body.actsFor === undefined ? before.actsFor : body.actsFor,
            }
            const changed = [...(next.isOn === before.isOn ? [] : ['is_on']), ...(next.budgetUsd === before.budgetUsd ? [] : ['budget_usd']), ...(next.actsFor === before.actsFor ? [] : ['acts_for'])]
            if (changed.length === 0) return json(before)
            if (body.version !== undefined && body.version !== before.version) {
              throw new ApiError('conflict', 'Somebody changed these settings since you opened them.', { details: { reason: 'changed_meanwhile', version: before.version } })
            }
            if (next.actsFor !== null && next.actsFor !== before.actsFor && !(await mayName(tx, userId, next.actsFor))) {
              throw new ApiError('conflict', 'Commands can work for you, or for somebody who may work here and does not manage the Git connections.', { details: { reason: 'person_not_possible' } })
            }
            const at = new Date(deps.now())
            await tx.named('comment_commands.setting_put')`
              insert into comment_command_repositories (org_id, repository_id, is_on, budget_usd, acts_for, version, changed_by, changed_at)
              values (${tx.orgId}, ${before.repositoryId}, ${next.isOn}, ${next.budgetUsd}, ${next.actsFor}, ${before.version + 1}, ${userId}, ${at})
              on conflict (org_id, repository_id) do update set is_on = excluded.is_on, budget_usd = excluded.budget_usd, acts_for = excluded.acts_for, version = excluded.version, changed_by = excluded.changed_by, changed_at = excluded.changed_at`
            await deps.auditSink.record({
              action: 'comment_command.repository_changed', orgId: tx.orgId, actor: { type: 'user', id: userId }, target: { type: 'repository', id: before.repositoryId }, outcome: 'success',
              details: { is_on: next.isOn, was_on: before.isOn, changed, budget_usd: next.budgetUsd, acts_for: next.actsFor }, ...sourceOf(ctx),
            }, tx)
            return json((await rowsOf(tx, before.repositoryId))[0]!)
          },
          { userId, name: 'comment_commands.setting' },
        )
      },
    },
  }
}
