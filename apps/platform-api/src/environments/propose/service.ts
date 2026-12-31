/** What people do with "Write it for me" (MCH-4), in the transaction of the caller, who has checked the right and whether the repository is open to them. */
import type { OrgTx } from '@nexgile/db'
import { ENVIRONMENT_PROPOSAL_LIMITS as LIMITS, type CreateEnvironmentProposalBody, type EnvironmentProposalView } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { repositoryById } from '../../wiki/store.ts'
import type { EnvironmentActor } from '../service.ts'
import { newestBuilds } from '../store.ts'
import { buildJson, namesOf, personOf } from '../view.ts'
import type { ProposalsEnv } from './env.ts'
import { activeProposal, countProposals, insertProposal, readProposal, type ProposalRow } from './store.ts'

const DAY = 86_400_000
const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const auditOf = ({ userId: _userId, ...by }: EnvironmentActor) => by

export async function createProposal(env: ProposalsEnv, tx: OrgTx, by: EnvironmentActor, body: z.output<typeof CreateEnvironmentProposalBody>): Promise<ProposalRow> {
  if (!env.machines) throw conflict('not_supported', 'The machines of this installation cannot be copied, so nothing can be built ahead.')
  const at = new Date(env.now())
  const repositoryId = body.repositoryId.toLowerCase()
  const folder = body.folder ?? ''
  const repository = await repositoryById(tx, repositoryId)
  if (!repository) throw new ApiError('not_found', 'The repository was not found.')
  if (repository.provider === 'generic') throw conflict('plain_server', 'This Git server has no way to read single files and to open pull requests. Write the file by hand.')
  if (!env.sources.isHostOn(tx.orgId, repository.provider)) throw conflict('host_off', 'The files of this kind of Git host are not read here.')
  if (!(await env.machines.mayLieInCloud(tx, [repositoryId]))) throw conflict('own_machines_only', 'This repository is worked on only on the organisation’s own machines, and a build lies in our cloud.')
  if ((await env.models.names(tx, { userId: by.userId, repositoryIds: [repositoryId] })).length === 0) throw conflict('no_model', 'The organisation has no AI connection that this service can ask.')
  // Two requests at once: the second sees what the first one added
  await tx.named('environments.lock')`select pg_advisory_xact_lock(hashtextextended(${`environments:${tx.orgId}`}, 0))`
  const there = await activeProposal(tx, repositoryId, folder)
  if (there) throw conflict('already_writing', 'A description of the same repository is being written.', { proposalId: there.id })
  const { active, since } = await countProposals(tx, new Date(at.getTime() - DAY))
  if (active >= LIMITS.active) throw conflict('too_many', `At most ${LIMITS.active} descriptions are written at the same time.`, { max: LIMITS.active })
  if (since >= LIMITS.perDay) throw conflict('too_many_today', `At most ${LIMITS.perDay} descriptions are written in 24 hours.`, { max: LIMITS.perDay })
  const id = Bun.randomUUIDv7()
  await insertProposal(tx, { id, repositoryId, folder, resourceClass: body.resourceClass, timeZone: body.timeZone, askedBy: by.userId, at })
  await env.audit.record({
    action: 'environment.proposal_started', orgId: tx.orgId, ...auditOf(by), target: { type: 'environment_proposal', id }, outcome: 'success', details: { repository: repositoryId, resource_class: body.resourceClass },
  }, tx)
  return (await readProposal(tx, id))!
}

/** Its end comes with the next look, a few seconds later, also when the model is writing at the moment. */
export async function stopProposal(env: ProposalsEnv, tx: OrgTx, by: EnvironmentActor, id: string): Promise<ProposalRow> {
  const p = await locked(tx, id)
  if (!p.isActive) throw conflict('over', 'This one is over already.')
  if (!p.stopAskedAt) {
    const at = new Date(env.now())
    await tx.named('environments.proposal_stop')`update environment_proposals set stop_asked_at = ${at}, look_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
    await env.audit.record({ action: 'environment.proposal_stopped', orgId: tx.orgId, ...auditOf(by), target: { type: 'environment_proposal', id }, outcome: 'success', details: { state: p.state } }, tx)
  }
  return (await readProposal(tx, id))!
}

/** Takes one that is over off the page, with its log. Its pull request stays as it is. */
export async function deleteProposal(env: ProposalsEnv, tx: OrgTx, by: EnvironmentActor, id: string): Promise<void> {
  const p = await locked(tx, id)
  if (p.isActive) throw conflict('active', 'Stop it first.')
  const at = new Date(env.now())
  if (p.environmentId) await tx.named('environments.trial_delete')`update environments set deleted_at = ${at} where org_id = ${tx.orgId} and id = ${p.environmentId} and is_trial and deleted_at is null`
  await tx.named('environments.proposal_delete')`delete from environment_proposals where org_id = ${tx.orgId} and id = ${id}`
  await env.audit.record({ action: 'environment.proposal_deleted', orgId: tx.orgId, ...auditOf(by), target: { type: 'environment_proposal', id }, outcome: 'success', details: { state: p.state, ...(p.prNumber ? { pull_request: p.prNumber } : {}) } }, tx)
}

async function locked(tx: OrgTx, id: string): Promise<ProposalRow> {
  const p = await readProposal(tx, id, { lock: true })
  if (!p) throw new ApiError('not_found')
  return p
}

export async function proposalsJson(tx: OrgTx, rows: readonly ProposalRow[], now: number): Promise<EnvironmentProposalView[]> {
  if (rows.length === 0) return []
  const trials = rows.flatMap((p) => (p.environmentId ? [p.environmentId] : []))
  const builds = trials.length > 0 ? await newestBuilds(tx, trials) : new Map()
  const names = await namesOf(tx, [...builds.values()].map((b) => b.latest), rows.map((p) => p.askedBy))
  const repositories = new Map((await tx.named('environments.proposal_repositories')<{ id: string; fullName: string; removed: boolean }>`
    select r.id, r.full_name as "fullName", r.removed_at is not null as removed from repositories r
    where r.org_id = ${tx.orgId} and r.id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(rows.map((p) => p.repositoryId))}::text::jsonb)))`).map((r) => [r.id, r]))
  return rows.flatMap((p) => {
    const repository = repositories.get(p.repositoryId)
    if (!repository) return []
    const build = p.environmentId && p.tries.length > 0 ? (builds.get(p.environmentId)?.latest ?? null) : null
    return [{
      id: p.id, repository, folder: p.folder, resourceClass: p.resourceClass, state: p.state, stopping: p.isActive && p.stopAskedAt !== null,
      waitsUntil: p.isActive && p.waits > 0 && p.lookAt && p.lookAt.getTime() > now ? p.lookAt.toISOString() : null,
      environmentId: build ? p.environmentId : null, build: build && buildJson(build, names),
      tries: p.tries, text: p.text, reasons: p.reasons, failure: p.errorCode, message: p.errorMessage, hosts: p.hosts, model: p.model, questions: p.questions, usd: p.usd,
      pullRequest: p.prNumber && p.prUrl && p.prState ? { number: p.prNumber, url: p.prUrl, state: p.prState } : null, addedId: p.addedId,
      askedBy: personOf(p.askedBy, names), askedAt: p.askedAt.toISOString(), endedAt: p.endedAt?.toISOString() ?? null,
    }]
  })
}
