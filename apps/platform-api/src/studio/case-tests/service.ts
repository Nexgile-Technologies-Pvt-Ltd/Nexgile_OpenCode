/**
 * Tests out of real cases (QUA-3, docs/agents/case-tests.md): how one comes from a Runtime to the project of its package, and what becomes of
 * it there. A person who may change the project takes it over, as a new version with one file more, or declines it. One that was declined can
 * be taken over later. Whoever takes it over brought its words into the project, so somebody else approves the release (STU-8).
 *
 * Every step writes its audit row in its own transaction. No row and no log line holds a word of a test.
 */
import type { StudioLinkCase, StudioLinkCaseProblem } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_PROJECT_LIMITS, type StudioCaseTest, type StudioCaseTestInfo, type StudioCaseTests } from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { holdProject, openProject, saveVersion, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { readFiles, type ProjectRow } from '../projects/store.ts'
import { runTests } from '../tests/run.ts'
import { decideProposal, findProposal, isKnown, keepProposal, listProposals, projectOf, proposalJson } from './store.ts'

type Person = StudioActor & { userId: string }

const FROM_RUNTIME: StudioActor = { userId: null, audit: { type: 'system', id: 'studio-link' }, meta: { requestId: null, ip: null, userAgent: null } }

function record<A extends AuditAction>(env: Pick<StudioEnv, 'audit'>, tx: OrgTx, by: StudioActor, action: A, projectId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target: { type: 'studio_project', id: projectId }, outcome: 'success', ...by.meta, details }, tx)
}

// ── from a Runtime ───────────────────────────────────────────────────────────

/** The title of the test, or null when this Studio cannot read it: it is no test, or one of a later version. Asked before a transaction is open. */
export async function titleOf({ test }: Pick<StudioLinkCase, 'test'>): Promise<string | null> {
  return (await runTests({ task: 'read_case', test }))?.title ?? null
}

/** Keeps what a Runtime sent. The same one again changes nothing, also when somebody has declined it meanwhile. */
export async function keepCase(env: Pick<StudioEnv, 'audit' | 'now'>, tx: OrgTx, runtimeId: string, sent: StudioLinkCase, title: string | null): Promise<StudioLinkCaseProblem | null> {
  if (await isKnown(tx, sent.id)) return null
  if (title === null) return 'not_usable'
  const projectId = await projectOf(tx, runtimeId, sent)
  if (projectId === null) return 'package_unknown'
  const came = await keepProposal(tx, projectId, runtimeId, sent, title, new Date(env.now()))
  if (came === 'full') return came
  if (came === 'kept') await record(env, tx, FROM_RUNTIME, 'studio.case_test.came', projectId, { proposalId: sent.id, runtimeId, version: sent.version.slice(0, 200) })
  return null
}

// ── for people ───────────────────────────────────────────────────────────────

export async function proposalsOf(tx: OrgTx, projectId: string): Promise<StudioCaseTests> {
  await openProject(tx, projectId)
  const [open, decided] = [await listProposals(tx, projectId, 'open'), await listProposals(tx, projectId, 'decided')]
  return { open: open.map(proposalJson), decided: decided.map(proposalJson) }
}

async function known(tx: OrgTx, projectId: string, id: string) {
  const found = await findProposal(tx, projectId, id)
  if (!found) throw new ApiError('not_found', 'This project has no such proposal.')
  return found
}

/** The test as a file of the newest version: under its own name, or under the next free one. Null when the package is too large for it. */
async function placed(tx: OrgTx, { id, version }: ProjectRow, test: string) {
  return runTests({ task: 'place_case', files: (await readFiles(tx, id, version)).map(({ path, content }) => [path, content]), test })
}

export async function proposalOf(tx: OrgTx, projectId: string, id: string): Promise<StudioCaseTest> {
  const project = await openProject(tx, projectId)
  const { test, ...row } = await known(tx, projectId, id)
  const info = proposalJson(row)
  // what the project has of it by now is a file of the project: here stays what came
  if (info.taken) return { ...info, file: { path: info.taken.path, content: test }, problems: { all: 0, first: [] }, version: project.version }
  const place = await placed(tx, project, test)
  return { ...info, file: place?.file ?? { path: 'tests/', content: test }, problems: place && place.problems, version: project.version }
}

export async function takeProposal(env: StudioEnv, tx: OrgTx, by: Person, projectId: string, id: string): Promise<StudioCaseTestInfo> {
  // everything that changes the project or a proposal of it comes after this
  const project = await holdProject(tx, projectId)
  const { test, ...row } = await known(tx, projectId, id)
  if (row.state === 'taken') return proposalJson(row)
  const place = await placed(tx, project, test)
  if (!place) throw new ApiError('validation_failed', 'Reading this package takes too long. Make its largest files smaller.', { details: { reason: 'too_long' } })
  const message = `Test from a real case: ${row.title.replace(/\p{Cc}+/gu, ' ')}`.slice(0, STUDIO_PROJECT_LIMITS.message)
  const { version } = await saveVersion(env, tx, by, projectId, { base: project.version, message, files: [place.file], deleted: [] })
  await decideProposal(tx, projectId, id, { state: 'taken', userId: by.userId, at: new Date(env.now()), taken: { path: place.file.path, version: version.version } })
  await record(env, tx, by, 'studio.case_test.taken', projectId, { proposalId: id, version: version.version })
  return proposalJson(await known(tx, projectId, id))
}

export async function declineProposal(env: StudioEnv, tx: OrgTx, by: Person, projectId: string, id: string): Promise<StudioCaseTestInfo> {
  await holdProject(tx, projectId)
  const row = await known(tx, projectId, id)
  if (row.state === 'declined') return proposalJson(row)
  if (row.state === 'taken') throw new ApiError('conflict', 'Somebody has taken this test over already.', { details: { reason: 'taken' } })
  await decideProposal(tx, projectId, id, { state: 'declined', userId: by.userId, at: new Date(env.now()), taken: null })
  await record(env, tx, by, 'studio.case_test.declined', projectId, { proposalId: id })
  return proposalJson(await known(tx, projectId, id))
}
