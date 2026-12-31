/**
 * The rows of "Write it for me" (MCH-4, migration environment_proposals): what a model writes for whom, each text that was tried, and the pull request. A row is
 * changed by whoever holds its claim (run.ts), with `saveProposal`, which changes nothing once the claim is another's; and by a person who asks for its end.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { EnvironmentBuildFailure, EnvironmentProposalFailure, EnvironmentProposalState, PlainResourceClassName } from '@nexgile/platform-client'
import { ClaimLostError } from '../store.ts'

/** One text and what became of its build. `number`: the build of the hidden environment. */
export interface StoredTry {
  number: number
  text: string
  /** What the model says it changed; null for the first one. */
  changed: string | null
  result: 'building' | 'good' | 'failed' | 'stopped'
  failure: EnvironmentBuildFailure | null
  message: string | null
  seconds: number | null
}

export interface ProposalRow {
  id: string
  repositoryId: string
  folder: string
  resourceClass: PlainResourceClassName
  timeZone: string
  state: EnvironmentProposalState
  isActive: boolean
  environmentId: string | null
  commitSha: string | null
  tries: StoredTry[]
  text: string | null
  reasons: string[]
  model: string | null
  questions: number
  usd: number
  tokensIn: number
  tokensOut: number
  waits: number
  errorCode: EnvironmentProposalFailure | null
  errorMessage: string | null
  hosts: string[]
  prNumber: number | null
  prUrl: string | null
  prBranch: string | null
  prState: 'open' | 'merged' | 'closed' | null
  addedId: string | null
  askedBy: string | null
  askedAt: Date
  endedAt: Date | null
  lookAt: Date | null
  stopAskedAt: Date | null
}

const columns = (tx: OrgTx) => tx.fragment`
  p.id, p.repository_id as "repositoryId", p.folder, p.resource_class as "resourceClass", p.time_zone as "timeZone", p.state, p.is_active as "isActive", p.environment_id as "environmentId",
  p.commit_sha as "commitSha", p.tries, p.text, p.reasons, p.model, p.questions, p.usd::float8 as usd, p.tokens_in as "tokensIn", p.tokens_out as "tokensOut", p.waits,
  p.error_code as "errorCode", p.error_message as "errorMessage", p.hosts, p.pr_number as "prNumber", p.pr_url as "prUrl", p.pr_branch as "prBranch", p.pr_state as "prState",
  p.added_id as "addedId", p.asked_by as "askedBy", p.asked_at as "askedAt", p.ended_at as "endedAt", p.look_at as "lookAt", p.stop_asked_at as "stopAskedAt"`

export async function readProposal(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<ProposalRow | null> {
  const [row] = await tx.named('environments.proposal')<ProposalRow>`
    select ${columns(tx)} from environment_proposals p where p.org_id = ${tx.orgId} and p.id = ${id} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

export const listProposals = (tx: OrgTx, limit: number): Promise<ProposalRow[]> => tx.named('environments.proposals')<ProposalRow>`
  select ${columns(tx)} from environment_proposals p where p.org_id = ${tx.orgId} order by p.is_active desc, p.asked_at desc, p.id limit ${limit}`

/** The one that is worked on for a folder of a repository. */
export async function activeProposal(tx: OrgTx, repositoryId: string, folder: string): Promise<{ id: string } | null> {
  const [row] = await tx.named('environments.proposal_active')<{ id: string }>`
    select id from environment_proposals where org_id = ${tx.orgId} and repository_id = ${repositoryId} and folder = ${folder} and is_active`
  return row ?? null
}

export async function countProposals(tx: OrgTx, since: Date): Promise<{ active: number; since: number }> {
  const [row] = await tx.named('environments.proposals_count')<{ active: number; since: number }>`
    select count(*) filter (where is_active)::int as active, count(*) filter (where asked_at > ${since})::int as since from environment_proposals where org_id = ${tx.orgId}`
  return row!
}

export async function insertProposal(tx: OrgTx, p: { id: string; repositoryId: string; folder: string; resourceClass: PlainResourceClassName; timeZone: string; askedBy: string; at: Date }): Promise<void> {
  await tx.named('environments.proposal_insert')`
    insert into environment_proposals (org_id, id, repository_id, folder, resource_class, time_zone, state, asked_by, asked_at, look_at)
    values (${tx.orgId}, ${p.id}, ${p.repositoryId}, ${p.folder}, ${p.resourceClass}, ${p.timeZone}, 'writing', ${p.askedBy}, ${p.at}, ${p.at})`
}

/** The hidden environment whose builds are the tries. Nothing starts it by itself, and no list shows it. */
export async function insertTrialEnvironment(tx: OrgTx, p: Pick<ProposalRow, 'folder' | 'resourceClass' | 'timeZone' | 'askedBy'>, at: Date): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('environments.trial_insert')`
    insert into environments (org_id, id, folder, resource_class, time_zone, rebuild, created_by, created_at, changed_at, is_trial)
    values (${tx.orgId}, ${id}, ${p.folder}, ${p.resourceClass}, ${p.timeZone}, '{}', ${p.askedBy}, ${at}, ${at}, true)`
  return id
}

/** The text that a build of a hidden environment tries. */
export async function textOfTrial(tx: OrgTx, environmentId: string): Promise<string | null> {
  const [row] = await tx.named('environments.trial_text')<{ text: string | null }>`select text from environment_proposals where org_id = ${tx.orgId} and environment_id = ${environmentId}`
  return row?.text ?? null
}

// ---- one that is worked on ----

export interface ProposalPlace {
  orgId: string
  proposalId: string
  lookAt: Date
}

/** What to look at now, of every organisation: the ones that are worked on, and open pull requests. */
export const dueProposals = (db: Db, at: Date, limit = 100): Promise<ProposalPlace[]> => db.system(
  'environments',
  (tx) => tx.named('environments.proposals_due')<ProposalPlace>`
    select org_id as "orgId", id as "proposalId", look_at as "lookAt" from environment_proposals where look_at <= ${at} and (claimed_until is null or claimed_until < ${at}) order by look_at limit ${limit}`,
  { name: 'environments.proposals_due' },
)

export async function claimProposal(tx: OrgTx, id: string, at: Date, ms: number): Promise<{ claim: string; proposal: ProposalRow } | null> {
  const claim = crypto.randomUUID()
  const rows = await tx.named('environments.proposal_claim')`
    update environment_proposals set claim = ${claim}, claimed_until = ${new Date(at.getTime() + ms)}
    where org_id = ${tx.orgId} and id = ${id} and look_at <= ${at} and (claimed_until is null or claimed_until < ${at}) returning id`
  const proposal = rows.length > 0 ? await readProposal(tx, id) : null
  return proposal ? { claim, proposal } : null
}

/** False when the claim is another's by now, or somebody asked for the end. */
export async function keepProposal(tx: OrgTx, id: string, claim: string, until: Date): Promise<boolean> {
  const rows = await tx.named('environments.proposal_keep')<{ goesOn: boolean }>`
    update environment_proposals set claimed_until = ${until} where org_id = ${tx.orgId} and id = ${id} and claim = ${claim} returning stop_asked_at is null as "goesOn"`
  return rows[0]?.goesOn ?? false
}

export type ProposalChanges = Partial<Omit<ProposalRow, 'id' | 'repositoryId' | 'folder' | 'resourceClass' | 'timeZone' | 'isActive' | 'askedBy' | 'askedAt' | 'lookAt' | 'stopAskedAt'>>

/** Stores what a step changed and gives it back; `lookAt` null: nobody has to look again. Throws when the claim is another's. */
export async function saveProposal(tx: OrgTx, proposal: ProposalRow, claim: string, c: ProposalChanges, lookAt: Date | null): Promise<ProposalRow> {
  const n = { ...proposal, ...c }
  const rows = await tx.named('environments.proposal_save')`
    update environment_proposals set state = ${n.state}, environment_id = ${n.environmentId}, commit_sha = ${n.commitSha}, tries = ${JSON.stringify(n.tries)}::text::jsonb, text = ${n.text},
      reasons = ${JSON.stringify(n.reasons)}::text::jsonb, model = ${n.model}, questions = ${n.questions}, usd = ${n.usd}, tokens_in = ${n.tokensIn}, tokens_out = ${n.tokensOut}, waits = ${n.waits},
      error_code = ${n.errorCode}, error_message = ${n.errorMessage}, hosts = ${JSON.stringify(n.hosts)}::text::jsonb, pr_number = ${n.prNumber}, pr_url = ${n.prUrl}, pr_branch = ${n.prBranch},
      pr_state = ${n.prState}, added_id = ${n.addedId}, ended_at = ${n.endedAt}, look_at = ${lookAt}, claim = null, claimed_until = null
    where org_id = ${tx.orgId} and id = ${proposal.id} and claim = ${claim} returning id`
  if (rows.length === 0) throw new ClaimLostError()
  return n
}

/** A build of a hidden environment has ended: its text is looked at now, not with the next slow look. */
export async function lookAtTrial(tx: OrgTx, environmentId: string, at: Date): Promise<void> {
  await tx.named('environments.trial_ended')`update environment_proposals set look_at = ${at} where org_id = ${tx.orgId} and environment_id = ${environmentId} and state = 'building'`
}

/** Something was pushed to the default branch of the repository, or its host told of these pull requests (`numbers`): one may have been merged or closed. */
export async function lookAtPullRequests(tx: OrgTx, repositoryId: string, at: Date, numbers: readonly number[] | null = null): Promise<number> {
  const rows = await tx.named('environments.proposals_pushed')`
    update environment_proposals set look_at = ${at} where org_id = ${tx.orgId} and repository_id = ${repositoryId} and state = 'proposed'
      and (${numbers === null}::boolean and pr_state = 'open' or pr_state in ('open', 'closed') and pr_number = any(array(select value::int from jsonb_array_elements_text(${JSON.stringify(numbers ?? [])}::text::jsonb)))) returning id`
  return rows.length
}
