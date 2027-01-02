/**
 * LST (#2305): a trigger that names the main branch of a repository goes on when that branch gets another name at the host (modules/git/main-branch.ts). Only the whole name
 * follows: a pattern (`release/*`, a regular expression, "contains") says what a person wants to match, and is left as it is.
 *
 * Pure but for `followInAutomations`, which keeps it for the automations of Specs; the triggers of Cowork's tasks are in cowork/task-triggers/main-branch.ts.
 */
import type { AutomationTrigger, RepositoryFilter } from '@nexgile/platform-client'
import { filterOfRenamedBranch } from '@nexgile/shared/threads/github-events'
import type { FollowsMainBranch } from '../../modules/git/main-branch.ts'
import { AUTOMATION_COLUMNS, AUTOMATION_TRIGGERS_SQL, saveAutomation, type AutomationRow } from '../store.ts'

/** The names with `to` in the place of `from`, each of them once; null when `from` is not among them. */
export function namesAfter(names: readonly string[], from: string, to: string): string[] | null {
  return names.includes(from) ? [...new Set(names.map((name) => (name === from ? to : name)))] : null
}

interface Named {
  type: string
  branches?: readonly string[]
  filters?: readonly RepositoryFilter[]
}

/** The trigger with the present name; null when it does not name the earlier one. */
export function triggerAfter<T extends Named>(trigger: T, from: string, to: string): T | null {
  const branches = trigger.branches && namesAfter(trigger.branches, from, to)
  const filters = trigger.filters?.map((filter) => filterOfRenamedBranch(filter, from, to))
  if (!branches && !filters?.some(Boolean)) return null
  return { ...trigger, ...(branches ? { branches } : {}), ...(filters ? { filters: filters.map((next, i) => next ?? trigger.filters![i]!) } : {}) }
}

/** Every automation of this repository, also one that is switched off or paused: it is switched on again some day. */
export const followInAutomations: FollowsMainBranch = async (tx, { repositoryId, from, to, now }) => {
  const rows = await tx.named('automations.main_branch')<AutomationRow>`
    select ${AUTOMATION_COLUMNS(tx)} from automations a
    where a.org_id = ${tx.orgId} and exists (
      select 1 from jsonb_array_elements(${AUTOMATION_TRIGGERS_SQL(tx)}) t where t->>'type' = 'code_push' and t->>'repositoryId' = ${repositoryId} and t->'branches' ? ${from})
    order by a.id for no key update of a`
  for (const row of rows) {
    const triggers = row.triggers.map((trigger): AutomationTrigger => (trigger.type === 'code_push' && trigger.repositoryId === repositoryId ? (triggerAfter(trigger, from, to) ?? trigger) : trigger))
    await saveAutomation(tx, row, { triggers, updatedAt: now })
  }
  return rows.length
}
