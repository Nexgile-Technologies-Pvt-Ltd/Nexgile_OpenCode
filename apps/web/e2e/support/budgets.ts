/** Budgets in money (CTL-1): the switch for one organisation, and made-up use of models through platform-api's script `seed-spend.ts`. */
import type { SpendWork } from '@nexgile/platform-client'
import { platformScript, setFlag } from './admin.ts'

export const BUDGETS_FLAG = 'cloud.person_budgets'

export const budgetsOn = (org: { slug: string }): Promise<string> => setFlag(BUDGETS_FLAG, '--enabled', 'true', '--allow-org', org.slug)

export interface MadeUpUse {
  usd: number
  userId?: string | null
  work?: SpendWork
  model?: string
  priced?: boolean
  minutesAgo?: number
  /** Where it was (CTL-12): the chat, its name, and how long its agent worked. */
  chat?: { workspaceId: string; sessionId: string; threadId?: string; runnerProjectId?: string; title?: string; seconds?: number }
}

export async function seedSpend(org: { id: string }, uses: readonly MadeUpUse[]): Promise<void> {
  await platformScript(['scripts/seed-spend.ts', '--org', org.id, '--uses', JSON.stringify(uses)])
}

/** Made-up members of the organisation (platform-api's script `seed-people.ts`), each with a budget of their own of `dayBudget` US dollars and more. `groupBudget`: each has a group with such a budget and asks for more of it (CTL-2). */
export async function seedPeople(org: { id: string }, people: number, dayBudget?: number, role: 'viewer' | 'editor' = 'viewer', groupBudget?: number): Promise<void> {
  await platformScript(['scripts/seed-people.ts', '--org', org.id, '--people', String(people), '--role', role, ...(dayBudget === undefined ? [] : ['--day-budget', String(dayBudget)]), ...(groupBudget === undefined ? [] : ['--group-budget', String(groupBudget)])])
}

/** Made-up members who are all in the group `name`, as the directory of a company sends one (CTL-15). */
export async function seedDirectoryGroup(org: { id: string }, name: string, people: number): Promise<void> {
  await platformScript(['scripts/seed-people.ts', '--org', org.id, '--people', String(people), '--directory-group', name])
}
