/** JSY-2.1 (#1090): what one ticket of the copy says of its work item, with the members and phases its names are here. */
import type { OrgTx } from '@nexgile/db'
import type { TrackerOwners, WorkItemStatus } from '@nexgile/platform-client'
import { agentAccounts } from '../../automations/ticket-starts/store.ts'
import { allowedSpecsActions, findLiveProject } from '../../specs/authz.ts'
import type { TrackerRow } from '../store.ts'
import { settle, setsOf, type ItemFacts, type Meanings, type Settled } from './rules.ts'
import { meaningOfPriority, personOf, type CopiedTicket, type SyncRow } from './store.ts'

export async function saidBy(tx: OrgTx, tracker: Pick<TrackerRow, 'id' | 'address' | 'projectId' | 'shape'>, ticket: CopiedTicket, status: WorkItemStatus, item: ItemFacts, owners: TrackerOwners, sync: Pick<SyncRow, 'priorities'>, { onlyOpen, onlyClosed }: Pick<Meanings, 'onlyOpen' | 'onlyClosed'> = { onlyOpen: false, onlyClosed: false }): Promise<Settled> {
  const sets = new Set(setsOf(owners))
  const { facts } = ticket
  const who = sets.has('assignee') && facts.assigneeId ? await memberOf(tx, tracker, facts.assigneeId) : null
  const phaseId = sets.has('phase') && facts.sprint ? await phaseNamed(tx, tracker.projectId, facts.sprint) : null
  return settle(
    owners,
    {
      key: ticket.key,
      title: ticket.title,
      status,
      statusName: ticket.status,
      priority: facts.priority ?? null,
      assignee: facts.assignee ? { accountId: facts.assigneeId ?? null, name: facts.assignee } : null,
      dueDate: ticket.dueOn,
      labels: facts.labels ?? [],
      body: ticket.body,
      leftOut: ticket.leftOut !== null,
      sprint: facts.sprint ?? null,
    },
    item,
    { priority: meaningOfPriority(sync.priorities, tracker.shape.ready), person: () => who, phase: () => phaseId, onlyOpen, onlyClosed },
  )
}

/** Who an account is, by what a person said; `no_access` for one who may not edit the project's work items, `agent` for the one to which tickets are given for an agent (DOR-7). */
async function memberOf(tx: OrgTx, tracker: Pick<TrackerRow, 'id' | 'address' | 'projectId'>, accountId: string): Promise<{ userId: string } | 'no_access' | 'agent' | null> {
  const userId = await personOf(tx, tracker.address, accountId)
  if (!userId) return (await agentAccounts(tx, tracker.id)).has(accountId) ? 'agent' : null
  const project = await findLiveProject(tx, tracker.projectId)
  return project && (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('workItem.write') ? { userId } : 'no_access'
}

async function phaseNamed(tx: OrgTx, projectId: string, sprint: string): Promise<string | null> {
  const [phase] = await tx.named('trackers.pairs.phase')<{ id: string }>`select id from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId} and lower(name) = lower(${sprint}) and not from_past order by id limit 1`
  return phase?.id ?? null
}
