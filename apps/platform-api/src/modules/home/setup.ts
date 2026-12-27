/**
 * What is ready to use in an organisation (docs/cloud/home.md): in short for everybody on the first page, and step by step
 * for its owners and administrators. Everything is read from what the settings pages change, so a step is done when it is
 * done there, whoever did it.
 */
import type { OrgTx } from '@nexgile/db'
import type { OrgHome, OrgSetup } from '@nexgile/platform-client'
import { handoffConfigOf } from '../../agent-limits/limits.ts'
import { budgetBounds } from '../../handoff/service.ts'
import type { AppDeps } from '../../http/deps.ts'
import { hostedModelGate, hostedModelState } from '../ai-settings/hosted-model.ts'
import { handoverJson } from '../setup-handovers/handlers.ts'
import { openHandovers } from '../setup-handovers/store.ts'
import { SSO_FEATURE } from '../sso/service.ts'

type SetupDeps = Pick<AppDeps, 'config' | 'flags' | 'usage'>

async function aiModelOf(tx: OrgTx, deps: SetupDeps): Promise<OrgSetup['aiModel']> {
  const [own] = await tx.named('home.ai_connection')<{ one: number }>`select 1 as one from org_ai_connections where org_id = ${tx.orgId} limit 1`
  if (own) return 'own'
  return (await hostedModelState(tx, hostedModelGate(deps))).inUse ? 'starter' : 'none'
}

async function repositoriesOf(tx: OrgTx): Promise<{ connections: number; repositories: number }> {
  const [row] = await tx.named('home.git')<{ connections: number; repositories: number }>`
    select (select count(*)::int from git_installations where org_id = ${tx.orgId} and removed_at is null) as connections,
      (select count(*)::int from repositories where org_id = ${tx.orgId} and removed_at is null and not archived) as repositories`
  return row!
}

export async function factsFor(tx: OrgTx, deps: SetupDeps, userId: string): Promise<OrgHome['facts']> {
  const [helper] = await tx.named('home.helper')<{ name: string }>`
    select left(u.display_name, 200) as name from memberships m join users u on u.id = m.user_id
    where m.org_id = ${tx.orgId} and m.role in ('owner', 'admin') and m.user_id <> ${userId} and u.display_name <> ''
    order by m.role <> 'owner', m.created_at, m.user_id limit 1`
  return {
    aiModel: await aiModelOf(tx, deps),
    repositories: (await repositoriesOf(tx)).repositories,
    taskLimitUsd: budgetBounds(await handoffConfigOf(tx, deps.config.handoff)).defaultBudgetUsd,
    helper: helper?.name ?? null,
  }
}

export async function setupOf(tx: OrgTx, deps: SetupDeps, now: Date): Promise<OrgSetup> {
  const [row] = await tx.named('home.setup')<{ members: number; invited: number; signsIn: boolean; hasDomain: boolean; policySaved: boolean }>`
    select (select count(*)::int from memberships where org_id = ${tx.orgId}) as members,
      (select count(*)::int from invitations where org_id = ${tx.orgId} and accepted_at is null and revoked_at is null and expires_at > ${now}) as invited,
      exists (select 1 from org_identity_providers where org_id = ${tx.orgId} and state = 'active') as "signsIn",
      exists (select 1 from org_domains where org_id = ${tx.orgId} and state = 'verified') as "hasDomain",
      exists (select 1 from org_ai_policies where org_id = ${tx.orgId} and version > 0 and updated_by is not null)
        or exists (select 1 from org_agent_limits where org_id = ${tx.orgId}) as "policySaved"`
  const { members, invited, signsIn, hasDomain, policySaved } = row!
  const handoff = await handoffConfigOf(tx, deps.config.handoff)
  const inPlan = (await deps.usage.quotas.planOf(tx)).features[SSO_FEATURE] === true
  return {
    aiModel: await aiModelOf(tx, deps),
    people: { members, invited },
    signIn: signsIn ? 'on' : hasDomain ? 'domain' : inPlan ? 'off' : 'not_in_plan',
    git: await repositoriesOf(tx),
    limits: { policySaved, taskLimitUsd: budgetBounds(handoff).defaultBudgetUsd, dayLimitUsd: handoff.orgDailyBudgetUsd },
    handovers: (await openHandovers(tx, now)).map(handoverJson),
  }
}
