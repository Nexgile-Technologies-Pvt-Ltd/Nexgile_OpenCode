/** Sets of rules (CTL-6): the switch for one organisation, and what the tests put together through the API. */
import type { CreateRuleSetBody, PlatformClient, RulePlaceRef, RuleSet } from '@nexgile/platform-client'
import type { z } from 'zod'
import { literal, systemSql } from '../specs/support/chat-turns.ts'
import { setFlag } from './admin.ts'

export const RULE_SETS_FLAG = 'cloud.rule_sets'

export const ruleSetsOn = (org: { slug: string }): Promise<string> => setFlag(RULE_SETS_FLAG, '--enabled', 'true', '--allow-org', org.slug)

type Client = Pick<PlatformClient, 'call'>
type Org = { id: string }

export const makeSet = (client: Client, org: Org, body: z.input<typeof CreateRuleSetBody>): Promise<RuleSet> => client.call('ruleSets.create', { params: { orgId: org.id }, body })

export const giveSet = (client: Client, org: Org, setId: string, to: RulePlaceRef[]) => client.call('ruleSets.give', { params: { orgId: org.id, setId }, body: { to } })

/** Scheduled tasks that only the database knows, as a workspace reports them: a kind of place of which there can be a thousand. */
export async function madeUpTasks(org: Org, workspaceId: string, names: readonly string[]): Promise<string[]> {
  const ids = names.map((_, at) => `made-up-${at}`)
  for (let i = 0; i < names.length; i += 250) {
    const rows = names.slice(i, i + 250).map((name, at) => `('${org.id}', '${workspaceId}', '${ids[i + at]}', ${literal(name)}, true, 'chat')`)
    await systemSql([`insert into cowork_tasks (org_id, workspace_id, task_id, name, enabled, runs) values ${rows.join(', ')}`])
  }
  return ids
}
