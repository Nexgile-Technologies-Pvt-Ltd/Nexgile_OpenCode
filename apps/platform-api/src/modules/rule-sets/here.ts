/**
 * **What holds here?** (CTL-6): for a person, a repository or a workspace, or any two of them, each kind of rule with what holds, and everything that makes it
 * so. It joins what the organisation says with the sets by the same function as the runners (`joinRules`).
 */
import type { OrgTx } from '@nexgile/db'
import { RULE_KINDS, type OrganizationRules, type RuleOrigin, type RulesHere } from '@nexgile/platform-client'
import { type HeldRules, joinRules, SHARING_ORDER, SIZE_ORDER, whoSaysSo } from '@nexgile/shared/rule-sets'
import type { PlatformConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import { readAiPolicy } from '../ai-settings/service.ts'
import { usualHosts } from '../installation/workspaces.ts'
import { pluginRulesOn } from '../org-plugins/switch.ts'
import { reachOf, readRules } from '../previews/store.ts'
import { placeFor } from '../runners/access.ts'
import { ownBudgets } from '../usage/budget-rules.ts'
import { readBudgets } from '../usage/budgets.ts'
import type { QuotaService } from '../usage/quotas.ts'
import { meeting, setsFor } from './collect.ts'
import { saysNothing } from './older.ts'
import { heldSince } from './runner.ts'

const orgHosts = async (tx: OrgTx): Promise<string[]> => {
  const [row] = await tx.named('rule_sets.org_hosts')<{ hosts: unknown }>`select settings->'egress'->'allowedHosts' as hosts from organizations where id = ${tx.orgId}`
  return Array.isArray(row?.hosts) ? row.hosts.filter((host): host is string => typeof host === 'string') : []
}

interface RulesDeps { quotas: Pick<QuotaService, 'planOf'>; config: Pick<PlatformConfig, 'singleOrg' | 'github'> }

/** What a machine from before the sets of rules does not hold: what a set says, but for the size, which the platform gives a machine, and what the organisation says about plugins. */
const needsToday = ({ kind, value, from }: RulesHere['rules'][number]): boolean => kind !== 'size' && (from.some((one) => one.from === 'set') || ((kind === 'plugins' || kind === 'givenPlugins') && value !== null))

/** What the organisation says itself. */
export async function organizationRules(tx: OrgTx, { quotas, config }: RulesDeps): Promise<OrganizationRules> {
  const [policy, hosts, { rules: sharing }, plan] = [await readAiPolicy(tx), await orgHosts(tx), await readRules(tx), await quotas.planOf(tx, { lock: false })]
  const classes = plan.limits['runner.resource_classes']
  return {
    models: policy.allowedModels,
    mode: policy.allowBypassPermissions ? 'allow-all' : 'guarded',
    network: { usual: usualHosts(config).length, hosts },
    sources: policy.allowedMcpServers,
    threadsAtOnce: null,
    threadsADay: null,
    sharing: SHARING_ORDER.findLast((reach) => reach === sharing.owners || reach === sharing.editors) ?? 'nobody',
    size: SIZE_ORDER.findLast((size) => classes === null || (classes as readonly string[]).includes(size)) ?? 'small',
  }
}

const heldOf = (rules: OrganizationRules, usual: readonly string[]): HeldRules => ({
  ...(rules.models && { models: rules.models }),
  mode: rules.mode,
  network: [...usual, ...rules.network.hosts],
  ...(rules.sources && { sources: rules.sources }),
  sharing: rules.sharing,
  size: rules.size,
})

const PERIODS = ['day', 'week', 'month'] as const

/** `onlyOwn`: whoever asks sees this for themselves, and only for workspaces that they may open. */
export async function rulesHere(
  tx: OrgTx,
  { userId, workspaceId, repositoryId }: { userId?: string | undefined; workspaceId?: string | undefined; repositoryId?: string | undefined },
  { quotas, config, now, onlyOwn, budgetsOn }: RulesDeps & { now: number; onlyOwn: boolean; budgetsOn: boolean },
): Promise<RulesHere> {
  const [person] = userId
    ? await tx.named('rule_sets.person')<{ id: string; name: string }>`
        select u.id::text as id, coalesce(nullif(trim(u.display_name), ''), u.primary_email::text, '') as name from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and m.user_id = ${userId}`
    : []
  if (userId && !person) throw new ApiError('not_found', 'This person is not in the organisation.')
  const place = userId && workspaceId ? await placeFor(tx, workspaceId, userId) : null
  if (onlyOwn && workspaceId && !place) throw new ApiError('not_found')
  const [workspace] = workspaceId
    ? await tx.named('rule_sets.workspace')<{ id: string; name: string }>`
        select id::text as id, name from workspaces where org_id = ${tx.orgId} and id = ${workspaceId} and kind = 'interactive' and state not in ('deleting', 'deleted') and desired_state <> 'deleted'`
    : []
  if (workspaceId && !workspace) throw new ApiError('not_found', 'There is no such workspace.')
  const repositories = await tx.named('rule_sets.repositories')<{ id: string; name: string }>`
    select r.id::text as id, left(r.full_name, 400) as name from repositories r where r.org_id = ${tx.orgId} and (r.id = ${repositoryId ?? null}::uuid
      or exists (select 1 from workspace_repositories wr where wr.org_id = r.org_id and wr.workspace_id = ${workspaceId ?? null}::uuid and wr.repository_id = r.id)) order by lower(r.full_name), r.id limit 200`
  if (repositoryId && !repositories.some((r) => r.id === repositoryId)) throw new ApiError('not_found', 'There is no such repository.')
  const organization = await organizationRules(tx, { quotas, config })
  if (place) {
    const { rules } = await readRules(tx)
    organization.sharing = reachOf(rules, place)
  }
  const m = await meeting(tx, { workspaceId, repositoryIds: repositoryId ? [repositoryId] : [], people: userId ? [userId] : [] })
  const through = setsFor(m, { people: userId ? [userId] : [] })
  const sets = [...m.sets.values()].filter((set) => through.has(set.id))
  const all = [heldOf(organization, usualHosts(config)), ...sets.map((set) => set.rules)]
  const rules = joinRules(all)
  const [budget] = userId && budgetsOn
    ? ownBudgets(await readBudgets(tx), userId).filter((b) => b.scope !== 'organization' && b.work === 'all').sort((a, b) => PERIODS.indexOf(a.period) - PERIODS.indexOf(b.period))
    : []
  const held = workspaceId ? await heldSince(tx, workspaceId) : null
  const isTooOld = workspaceId && !held ? await saysNothing(tx, workspaceId, new Date(now)) : false
  const here = {
    person: person ? { id: person.id, name: person.name.slice(0, 200) } : null,
    workspace: workspace ?? null,
    repositories,
    // A page from before the rules for plugins does not know them, and without the switch nobody reads of them
    rules: RULE_KINDS.filter((kind) => (kind !== 'plugins' && kind !== 'givenPlugins') || rules[kind] !== undefined || pluginRulesOn(tx.orgId)).map((kind) => {
      const from = whoSaysSo(kind, all).map((at): RuleOrigin => {
        const set = sets[at - 1]
        return set ? { from: 'set', set: { id: set.id, name: set.name }, through: through.get(set.id)!.slice(0, 100) } : { from: 'organization' }
      })
      return { kind, value: rules[kind] ?? null, from: from.length > 0 ? from : [{ from: 'organization' as const }] }
    }),
    budget: budget ? { usd: budget.amount === null ? null : budget.amount / 1_000_000, period: budget.period, isException: budget.scope === 'person' } : null,
  }
  return { ...here, heldSince: held?.at.toISOString() ?? null, notHeld: isTooOld ? here.rules.filter(needsToday).map(({ kind }) => kind) : (held?.unknown ?? []) }
}
