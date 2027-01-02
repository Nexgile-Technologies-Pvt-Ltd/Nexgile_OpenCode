/**
 * WHL-2: the tree of a whole product, which a person looks at, changes and approves before anything of it is written
 * (docs/specs/recovery-runs.md#the-tree-of-the-product).
 *
 * - Every change holds the run's row, so two people, and a person and the agent, change one after the other. It names each feature in the version
 *   that somebody saw (409 `version_conflict`), and what it does is worked out by the function that the page uses too
 *   (`@nexgile/spec-model/product-tree`). The changes of one request are made together or not at all.
 * - The last change can be taken back, then the one before it, whoever made them, as long as nothing of it is approved.
 * - Who approves names the version of the tree that they saw. The same press a second time finds that it happened and changes nothing.
 * - An approved feature stays as it is: its page is being written. What is not approved yet can be changed while the run works.
 * - Audit entries and activity hold ids, codes and counts, never a name or a sentence.
 */
import type { OrgTx } from '@nexgile/db'
import {
  RECOVERY_TREE_LIMITS,
  type ApproveRecoveryTreeBody,
  type ChangeRecoveryTreeBody,
  type RecoveryFeature,
  type RecoveryPlaceError,
  type RecoveryRefusal,
  type RecoveryTree,
  type RecoveryTreeAction,
  type RecoveryTreeAsk,
  type RecoveryTreeChange,
  type RecoveryTreeFeatureChange,
  type RecoveryTreePlaceQuery,
  type RecoveryTreePlaceView,
  type RecoveryTreeQuestion,
  type RecoveryTreeRefusal,
  type RecoveryTreeSource,
} from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { changeTree, chosenBranches, treeCount, type ProductFeature, type ProductTreeChange, type ProductTreeContext, type ProductTreeRefusal } from '@nexgile/spec-model/product-tree'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { repositoryNotRead } from '../agent-jobs/person-scope.ts'
import { findLiveProject, projectPeople, type SpecsAction } from '../authz.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { projectRepositories } from '../design-docs/project-repositories.ts'
import { peopleOf } from '../parity/reads.ts'
import { hostFailureOf } from '../repo-sync/host-errors.ts'
import { filePage } from '../repo-sync/host-pages.ts'
import { RuleCodeFiles } from '../rule-verdicts/code.ts'
import type { RuleVerdictsEnv } from '../rule-verdicts/env.ts'
import { codeRepositories } from '../rule-evidence/check.ts'
import type { CodeRepositoryAddress } from '../rule-evidence/rows.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { projectWritingStandard } from '../templates.ts'
import { newToCompare } from './compare-earlier.ts'
import type { CutTree } from './cut.ts'
import { leaveOutOfRun, readAgainInRun } from './left-out.ts'
import { ordersFor, type OrdersReader } from './orders.ts'
import { productPagesLeft } from './product-pages.ts'
import { costsWithoutWords, ratesOfRun, treeRates } from './run-estimate.ts'
import { areasToWorkOn, budgetIsEnough, hasBudget, said, type RecoveryViewer } from './service.ts'
import type { SourceReader } from './sources.ts'
import { readRun, writeRun, type RunRow } from './store.ts'
import { approveFeatures, dropFeatures, insertChange, nextTreeVersion, putFeatures, readBeside, readFeatures, readNewestAsk, readNewestChange, readUndoable, takeBackChange, writeFileUse, writeQuestions, type TreeBefore, type TreeChangeRow, type TreeQuestionRow } from './tree-store.ts'
import { enqueueWork } from './work-store.ts'
import { compareNames } from '../../text-search/name-order.ts'

const L = RECOVERY_TREE_LIMITS
export const TREE_LIMITS: ProductTreeContext['limits'] = { features: L.features, levels: L.levels, sentenceChars: L.sentenceChars, places: L.places, sources: L.sources, differences: L.differences }

/** The states in which what is not approved yet can be changed. */
const OPEN: readonly RunRow['state'][] = ['planned', 'running', 'paused']

export const isOpen = (run: Pick<RunRow, 'state'>): boolean => OPEN.includes(run.state)

export const refused = (reason: RecoveryTreeRefusal | RecoveryRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })

export interface TreeViewer extends RecoveryViewer, OrdersReader {
  /** #2420: what a run that this person starts may read beside code. */
  reads: Pick<SourceReader, 'knowledge' | 'tickets'>
}

// ---- answers ----

const ASK_STATES = { working: 'working', made: 'done', nothing: 'nothing', failed: 'failed', taken_back: 'taken_back' } as const satisfies Record<TreeChangeRow['state'], RecoveryTreeAsk['state']>

async function askJson(tx: OrgTx, runId: string): Promise<RecoveryTreeAsk | null> {
  const ask = await readNewestAsk(tx, runId)
  if (!ask) return null
  const person = (await peopleOf(tx, [ask.userId]))(ask.userId)
  return { id: ask.id, text: ask.ask!, person: person && { id: person.id, name: person.name }, at: ask.createdAt.toISOString(), state: ASK_STATES[ask.state], answer: ask.answer, error: ask.error, featureIds: ask.featureIds, skipped: ask.skipped, jobId: ask.state === 'working' ? ask.agentJobId : null }
}

/** The first names of the people who may do something on the project. */
export async function whoMay(tx: OrgTx, projectId: string, action: SpecsAction): Promise<string[]> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return []
  return [...(await projectPeople(tx, project)).values()]
    .flatMap((p) => (p.name && p.actions.has(action) ? [p.name] : []))
    .sort(compareNames)
    .slice(0, L.approvers)
}

/** The places of the features, without the connection of a repository that is not connected any more. */
async function withConnections(tx: OrgTx, projectId: string, features: readonly ProductFeature[]): Promise<ProductFeature[]> {
  const connected = new Set((await projectRepositories(tx, projectId)).map((r) => r.id))
  const gone = (id: string | null) => id !== null && !connected.has(id)
  return features.map((f) => (f.places.some((p) => gone(p.repositoryId)) ? { ...f, places: f.places.map((p) => (gone(p.repositoryId) ? { ...p, repositoryId: null } : p)) } : f))
}

type Beside = Awaited<ReturnType<typeof readBeside>>

/** Without what rests on a file that this person may not open: its name, where in it something is, and what it says otherwise. */
async function asTold(tx: OrgTx, userId: string, projectId: string, features: readonly ProductFeature[], beside: Beside): Promise<{ features: ProductFeature[]; beside: Beside; closed: number }> {
  const isFile = (r: Beside['read'][number]) => r.kind === 'knowledge' && r.id !== null
  const ids = new Set([...features.flatMap((f) => f.sources.flatMap((s) => s.fileId ?? [])), ...beside.read.flatMap((r) => (isFile(r) ? r.id! : []))])
  if (ids.size === 0) return { features: [...features], beside, closed: 0 }
  const open = await readableKnowledgeFiles(tx, userId, [...ids], { inProject: projectId })
  if (open.size === ids.size) return { features: [...features], beside, closed: 0 }
  const isOpen = (s: { fileId: string | null }) => s.fileId === null || open.has(s.fileId)
  return {
    features: features.map((f) => (f.sources.every(isOpen) ? f : { ...f, sources: f.sources.filter(isOpen), differences: [] })),
    beside: { ...beside, read: beside.read.filter((r) => !isFile(r) || open.has(r.id!)) },
    closed: ids.size - open.size,
  }
}

async function questionsJson(tx: OrgTx, questions: readonly TreeQuestionRow[]): Promise<RecoveryTreeQuestion[]> {
  const names = await peopleOf(tx, questions.flatMap((q) => q.answer?.userId ?? []))
  return questions.map(({ answer, ...q }) => {
    const person = names(answer?.userId ?? null)
    return { ...q, answer: answer && { option: answer.option, text: answer.text, person: person && { id: person.id, name: person.name }, at: answer.at } }
  })
}

/** WHL-7: a page that asks for a feature, and the page that the project has of it, with the name that its address is made of. */
async function withPageNames(tx: OrgTx, features: readonly RecoveryFeature[]): Promise<RecoveryFeature[]> {
  const ids = [...new Set(features.flatMap((f) => [f.documentId, ...f.sources.map((s) => s.documentId)].flatMap((id) => id ?? [])))]
  if (ids.length === 0) return [...features]
  const pages = await tx.named('specs.recovery.tree_page_names')<{ id: string; name: string | null }>`select id, name from spec_documents where org_id = ${tx.orgId} and id = any(${ids}::uuid[]) and deleted_at is null`
  const names = new Map(pages.map((p) => [p.id, p.name]))
  const named = (s: RecoveryTreeSource): RecoveryTreeSource => {
    const name = s.documentId === undefined ? null : names.get(s.documentId)
    return name ? { ...s, documentName: name } : s
  }
  return features.map((f): RecoveryFeature => {
    const own = f.documentId === null ? null : names.get(f.documentId)
    return { ...f, ...(own ? { documentName: own } : {}), ...(f.sources.some((s) => s.documentId !== undefined) ? { sources: f.sources.map(named) } : {}) }
  })
}

/**
 * #2420: what is new since the runs before, of a run that has not begun and in whose tree every feature has a page: it is laid beside these pages, and nothing
 * else is left to do. Zero where features are to be written: a run that does that compares what is new as well, and nobody has to be told before.
 */
async function newBesidePages(tx: OrgTx, run: RunRow, viewer: TreeViewer, features: ReadonlyArray<Pick<ProductFeature, 'state' | 'approvedAt' | 'documentId'>>): Promise<number> {
  const open = features.filter((f) => f.state === 'in' && f.approvedAt === null)
  if (open.length === 0 || open.some((f) => f.documentId === null) || run.startedAt !== null || !isOpen(run) || run.isNew || !run.withSources || !viewer.treeOn) return 0
  return newToCompare(tx, { userId: viewer.userId, projectId: run.projectId, ...viewer.reads }, run.id)
}

export async function treeJson(tx: OrgTx, run: RunRow, viewer: TreeViewer, at: Date, atOnce: { helpers: number; checks: number }): Promise<RecoveryTree> {
  if (run.treeVersion === 0) throw refused('tree_missing', 'The run has no tree (yet).', { state: run.state })
  const all = await withConnections(tx, run.projectId, await readFeatures(tx, run.id))
  const { features, beside, closed } = await asTold(tx, viewer.userId, run.projectId, all, await readBeside(tx, run.id))
  const ask = await askJson(tx, run.id)
  const orders = await ordersFor(tx, run, viewer)
  const mayChange = viewer.treeOn && viewer.mayPlan && OPEN.includes(run.state)
  const approved = new Set(features.filter((f) => f.approvedAt !== null).map((f) => f.id))
  const undo = mayChange ? await readUndoable(tx, run.id) : null
  const may: Record<RecoveryTreeAction, boolean> = {
    change: mayChange,
    undo: undo !== null && !undo.featureIds.some((id) => approved.has(id)),
    ask: mayChange && ask?.state !== 'working' && approved.size < features.length,
    // also once all of it is approved: the pages to come are written with the answers
    answer: mayChange && ask?.state !== 'working' && (beside.questions?.length ?? 0) > 0,
    approve: mayChange && features.some((f) => f.state === 'in' && f.approvedAt === null),
    budget: viewer.treeOn && viewer.maySetBudget && OPEN.includes(run.state),
  }
  const toCompare = await newBesidePages(tx, run, viewer, features)
  return {
    version: run.treeVersion,
    features: await withPageNames(tx, features),
    read: beside.read,
    leftOut: beside.leftOut,
    shared: beside.shared,
    ...(run.mapState !== null && !run.isNew ? { designPages: run.hasPages ? 0 : run.pagesToWrite } : {}),
    ...(run.isNew ? { isNew: true as const, productPages: await productPagesLeft(tx, run), questions: await questionsJson(tx, beside.questions ?? []), needs: beside.needs ?? [] } : {}),
    ...(orders.length > 0 ? { orders } : {}),
    ...(toCompare > 0 ? { toCompare } : {}),
    closed,
    count: treeCount(features, beside),
    // without words the default model does all of it, whatever somebody chooses
    ...treeRates((await ratesOfRun(tx, run, at, viewer.hasWords ? undefined : costsWithoutWords(run))).rates, atOnce),
    model: run.modelWord ?? 'recommended',
    mayBeWeaker: run.mayBeWeaker,
    budgetUsd: run.budgetUsd,
    spentUsd: run.spentUsd,
    ask,
    approvers: !viewer.mayPlan ? await whoMay(tx, run.projectId, 'document.edit') : run.budgetUsd === null && !viewer.maySetBudget ? await whoMay(tx, run.projectId, 'project.manage') : [],
    allowed: (Object.keys(may) as RecoveryTreeAction[]).filter((a) => may[a]),
  }
}

// ---- changes ----

export interface OpenTree {
  run: RunRow
  features: ProductFeature[]
}

/** The run with its tree, locked for a change. */
export async function openTree(tx: OrgTx, projectId: string, runId: string): Promise<OpenTree> {
  const run = await readRun(tx, runId, { projectId, lock: true })
  if (!run) throw new ApiError('not_found')
  if (run.treeVersion === 0) throw refused('tree_missing', 'The run has no tree (yet).', { state: run.state })
  if (!OPEN.includes(run.state)) throw refused('recovery_state', 'The run is not in a state for this.', { state: run.state })
  return { run, features: await readFeatures(tx, run.id) }
}

const REFUSALS: Record<Exclude<ProductTreeRefusal, 'version'>, [RecoveryTreeRefusal, string]> = {
  gone: ['tree_feature_gone', 'The feature is not in the tree any more.'],
  approved: ['tree_approved', 'The feature is approved, so it stays as it is.'],
  cycle: ['tree_cycle', 'A feature cannot go into itself or into one of its own parts.'],
  too_deep: ['tree_too_deep', `A tree has at most ${L.levels} levels.`],
  too_many: ['tree_too_many', `A tree has at most ${L.features} features.`],
  code_taken: ['tree_code_taken', 'Another feature has this code.'],
  parent_left_out: ['tree_parent_left_out', 'The feature above is left out.'],
  two_pages: ['tree_two_pages', 'Both features have a page in the project already. Put these together first.'],
  place_gone: ['tree_place_gone', 'The feature does not have this place.'],
  no_change: ['tree_no_change', 'Nothing was changed.'],
}

function refusalOf(reason: ProductTreeRefusal, featureId: string | null, version: number | null): ApiError {
  if (reason === 'version') return new ApiError('version_conflict', undefined, { details: { version, featureId } })
  const [code, message] = REFUSALS[reason]
  return refused(code, message, { featureId })
}

/** The features that are other ones in `after`, or new there; and what they were. */
function differenceOf(before: readonly ProductFeature[], after: readonly ProductFeature[]): { put: ProductFeature[]; drop: string[]; before: TreeBefore } {
  const was = new Map(before.map((f) => [f.id, f]))
  const there = new Set(after.map((f) => f.id))
  const put = after.filter((f) => was.get(f.id) !== f && !Bun.deepEquals(was.get(f.id), f))
  const drop = before.filter((f) => !there.has(f.id)).map((f) => f.id)
  return { put, drop, before: { rows: [...put.flatMap((f) => was.get(f.id) ?? []), ...drop.map((id) => was.get(id)!)], added: put.filter((f) => !was.has(f.id)).map((f) => f.id) } }
}

/** Features that are other ones than before, but for where they stand among those beside them. */
const touchedIn = (before: TreeBefore, now: ReadonlyMap<string, ProductFeature>): string[] => [
  ...before.added,
  ...before.rows.flatMap((f) => (Bun.deepEquals({ ...f, position: 0 }, { ...now.get(f.id), position: 0 }) ? [] : [f.id])),
]

export async function contextOf(tx: OrgTx, projectId: string, by: ProductTreeContext['by']): Promise<ProductTreeContext> {
  return { by, newId: () => Bun.randomUUIDv7(), limits: TREE_LIMITS, language: (await projectWritingStandard(tx, projectId)).language }
}

export async function changeRunTree(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, runId: string, body: ChangeRecoveryTreeBody): Promise<RunRow> {
  const { run, features } = await openTree(tx, projectId, runId)
  const context = await contextOf(tx, projectId, 'person')
  const seen = new Map(features.map((f) => [f.id, f.version]))
  let now = features
  const at = new Date(ctx.now())
  let read = 0
  for (const change of body.changes) {
    if (change.do === 'use_document') {
      read += (await useDocument(tx, actor.userId, run, change, at)) ? 1 : 0
      continue
    }
    const made = changeTree(now, asSeen((await enforced(tx, change)) as ProductTreeChange, seen, now), context)
    if (!made.ok) throw refusalOf(made.reason, made.id, made.version)
    now = made.features
  }
  if (read > 0) await said(tx, ctx, actor, run, 'tree_documents', { files: read })
  const stored = await storeTree(tx, run, features, now, at)
  if (!stored) return run
  await insertChange(tx, run, { userId: actor.userId, ...stored }, at)
  await said(tx, ctx, actor, run, 'tree_changed', { features: stored.featureIds.length })
  return { ...run, treeVersion: stored.treeVersion }
}

/** WLK-2: a person says whether a file is about this product. The pages that are written from then on are written with it, or without. */
async function useDocument(tx: OrgTx, userId: string, run: RunRow, change: Extract<RecoveryTreeChange, { do: 'use_document' }>, at: Date): Promise<boolean> {
  const open = await readableKnowledgeFiles(tx, userId, [change.fileId], { inProject: run.projectId })
  const { read } = await readBeside(tx, run.id)
  // whoever may not open the file is not told that there is one
  if (!open.has(change.fileId) || !read.some((r) => r.id === change.fileId && r.otherProduct)) throw refused('tree_document_gone', 'The agent did not take this file for one about another product, or it is gone.', { fileId: change.fileId })
  if (!(await writeFileUse(tx, run.id, change.fileId, change.use, at))) return false
  // two of one request: the second one begins with what the first one left
  const now = (await readRun(tx, run.id, { projectId: run.projectId })) ?? run
  if (change.use) await readAgainInRun(tx, now, change.fileId, at)
  else await leaveOutOfRun(tx, now, [change.fileId], at)
  return true
}

/** Stores what is another one in `after`, as one version of the tree more; null: nothing is. */
export async function storeTree(tx: OrgTx, run: RunRow, features: readonly ProductFeature[], after: readonly ProductFeature[], at: Date): Promise<{ treeVersion: number; featureIds: string[]; before: TreeBefore } | null> {
  const { put, drop, before } = differenceOf(features, after)
  if (put.length === 0 && drop.length === 0) return null
  await putFeatures(tx, run, put, at)
  await dropFeatures(tx, run.id, drop)
  return { treeVersion: await nextTreeVersion(tx, run.id, at), featureIds: touchedIn(before, new Map(after.map((f) => [f.id, f]))), before }
}

/** The texts of a change as the organisation's rules for personal data let them be stored. */
async function enforced(tx: OrgTx, change: RecoveryTreeFeatureChange): Promise<RecoveryTreeFeatureChange> {
  const name = (s: string) => enforceText(tx, s, L.nameChars)
  const sentence = (s: string) => enforceText(tx, s, L.sentenceChars)
  switch (change.do) {
    case 'rename':
      return { ...change, ...(change.name === undefined ? {} : { name: await name(change.name) }), ...(change.sentence === undefined ? {} : { sentence: await sentence(change.sentence) }) }
    case 'add':
      return { ...change, name: await name(change.name), sentence: await sentence(change.sentence) }
    case 'leave_out':
      return change.reason === undefined ? change : { ...change, reason: await enforceText(tx, change.reason, L.reasonChars) }
    case 'divide': {
      const parts = []
      for (const p of change.parts) parts.push({ ...p, name: await name(p.name), ...(p.sentence === undefined ? {} : { sentence: await sentence(p.sentence) }) })
      return { ...change, parts }
    }
    default:
      return change
  }
}

/** A person saw the tree before all changes of the request: a feature that an earlier one of them changed is still the one they saw. */
function asSeen(change: ProductTreeChange, seen: ReadonlyMap<string, number>, now: readonly ProductFeature[]): ProductTreeChange {
  const versionOf = (id: string, version: number) => (seen.get(id.toLowerCase()) === version ? (now.find((f) => f.id === id.toLowerCase())?.version ?? version) : version)
  if (change.do === 'add') return change
  const own = { ...change, version: versionOf(change.id, change.version) }
  return own.do === 'join' ? { ...own, intoVersion: versionOf(own.into, own.intoVersion) } : own
}

/** Takes the last change back, whoever made it. */
export async function undoTree(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, runId: string, version: number): Promise<RunRow> {
  const { run, features } = await openTree(tx, projectId, runId)
  if (run.treeVersion !== version) throw new ApiError('version_conflict', undefined, { details: { version: run.treeVersion } })
  const change = await readNewestChange(tx, run.id)
  if (!change) throw refused('tree_no_change', 'There is no change to take back.')
  const now = new Map(features.map((f) => [f.id, f]))
  const touched = new Set(change.featureIds)
  const approved = [...touched].find((id) => now.get(id)?.approvedAt)
  if (approved) throw refused('tree_approved', 'A feature of this change is approved, so it stays as it is.', { featureId: approved })
  const at = new Date(ctx.now())
  await putFeatures(
    tx,
    run,
    change.before.rows.map((f) => {
      const own = now.get(f.id)
      return own && !touched.has(f.id) ? { ...own, position: f.position } : { ...f, version: Math.max(own?.version ?? 0, f.version) + 1 }
    }),
    at,
  )
  await dropFeatures(tx, run.id, change.before.added)
  await takeBackChange(tx, change.id)
  // an answer whose change is taken back was not given: the one before it holds again
  const { questions } = await readBeside(tx, run.id)
  const isItsOwn = ({ answer }: TreeQuestionRow): boolean => answer !== null && (answer.askId === change.id || answer.stepId === change.id)
  if (questions?.some(isItsOwn)) await writeQuestions(tx, run.id, questions.map((q) => (isItsOwn(q) ? { ...q, answer: q.answer!.was ?? null } : q)), at)
  const treeVersion = await nextTreeVersion(tx, run.id, at)
  await said(tx, ctx, actor, run, 'tree_undone', { features: touched.size })
  return { ...run, treeVersion }
}

// ---- the approval ----

export interface ApproveSteps {
  /** Refuses while the project's agent has no AI connection. */
  ready: () => Promise<unknown>
  cut: CutTree
  /** Ends a run that has nothing to write. */
  finish: (tx: OrgTx, run: RunRow, at: Date) => Promise<RunRow>
}

/**
 * One press, and the run works on it: the features are approved, their branches become its areas (`cut`), and it runs as the person who
 * pressed. Whatever is refused, nothing of it is stored.
 */
export async function approveTree(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, viewer: TreeViewer, o: ApproveSteps, projectId: string, runId: string, body: ApproveRecoveryTreeBody): Promise<RunRow> {
  const { run, features } = await openTree(tx, projectId, runId)
  if (body.budgetUsd !== undefined && !viewer.maySetBudget) throw new ApiError('forbidden', 'Only an owner or admin of the project says what a run may cost.')
  if (run.treeVersion !== body.version) throw new ApiError('version_conflict', undefined, { details: { version: run.treeVersion } })
  const only = body.only?.map((id) => id.toLowerCase())
  const unknown = only?.find((id) => !features.some((f) => f.id === id))
  if (unknown) throw refused('tree_feature_gone', 'The feature is not in the tree any more.', { featureId: unknown })
  const chosen = (only ? chosenBranches(features, only) : features).filter((f) => f.state === 'in')
  const open = chosen.filter((f) => f.approvedAt === null)
  if (open.length === 0) {
    // another tab, somebody else, or the same press again after its answer was lost: it happened
    if (chosen.length > 0) return run
    throw refused('tree_nothing', 'Every feature is left out, so there is nothing to write.')
  }
  if ((await readNewestAsk(tx, run.id))?.state === 'working') throw refused('tree_asked', 'The agent is changing the tree. Approve it once it is done.')
  // WHL-7: a product whose pages were all there before its code: nobody writes one again, so the approval costs nothing and ends the run, which nobody had to start.
  // What is new since the pages were written is laid beside them, and that is work of the agent
  const isLast = features.every((f) => f.state !== 'in' || f.approvedAt !== null || open.includes(f)) && open.every((f) => f.documentId !== null)
  if (isLast && run.startedAt === null && run.pagesToWrite === 0 && (await newBesidePages(tx, run, viewer, open)) === 0) {
    const at = new Date(ctx.now())
    await approveFeatures(tx, run.id, open.map((f) => f.id), at)
    await said(tx, ctx, actor, run, 'tree_approved', { areas: 0, features: open.length })
    return o.finish(tx, run, at)
  }
  const next: RunRow = { ...run, budgetUsd: body.budgetUsd ?? run.budgetUsd, modelWord: body.model ?? run.modelWord, mayBeWeaker: body.mayBeWeaker ?? run.mayBeWeaker }
  if (body.budgetUsd !== undefined) budgetIsEnough(run, body.budgetUsd)
  hasBudget(next)
  const at = new Date(ctx.now())
  await approveFeatures(tx, run.id, open.map((f) => f.id), at)
  await o.cut(tx, next, open.map((f) => ({ ...f, approvedAt: at.toISOString() })), at)
  const areas = await areasToWorkOn(tx, next, { isLast })
  await o.ready()
  Object.assign(next, { state: 'running', pause: null, failures: 0, startedBy: actor.userId, startedAt: run.startedAt ?? at } satisfies Partial<RunRow>)
  await writeRun(tx, next, at)
  await enqueueWork(tx, run.id, `approved:${at.getTime()}`, at)
  await said(tx, ctx, actor, run, 'tree_approved', { areas, features: open.length, budget_usd: next.budgetUsd!, ...(next.modelWord ? { word: next.modelWord, may_be_weaker: next.mayBeWeaker } : {}) })
  return next
}

// ---- a place ----

/** Whether a file belongs to a place of the tree (`RecoveryTreePlace.path`). */
export function isInPlace(place: string, path: string): boolean {
  if (place === '/') return true
  // the files at the top of the repository
  if (place === '*') return !path.includes('/')
  if (place.endsWith('/*')) return path.slice(0, path.lastIndexOf('/') + 1) === place.slice(0, -1)
  return place.endsWith('/') ? path.startsWith(place) : path === place
}

/**
 * The files of a place that a feature of the tree names, or the text of one of them, for a person who wants to know what a feature is made
 * of. Read at the Git host now, with secrets masked, and kept nowhere.
 */
export async function treePlace(env: RuleVerdictsEnv, orgId: string, userId: string, o: { projectId: string; runId: string }, query: z.infer<typeof RecoveryTreePlaceQuery>): Promise<RecoveryTreePlaceView> {
  const { projectId, runId } = o
  const repositoryId = query.repositoryId.toLowerCase()
  const { repositories, connected, address } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await readRun(tx, runId, { projectId })
      if (!run || run.treeVersion === 0) throw new ApiError('not_found')
      const { shared, leftOut } = await readBeside(tx, run.id)
      // only what the tree names: this is no way to walk through a repository
      const named = [...(await readFeatures(tx, run.id)), ...shared, ...leftOut].some((f) => f.places.some((p) => p.repositoryId === repositoryId && p.path === query.path))
      if (!named) throw new ApiError('not_found', 'The tree has no such place.')
      const [address] = await tx.named('specs.recovery.tree_place_address')<CodeRepositoryAddress>`
        select r.provider, ${repositoryUrlSql(tx)} as "htmlUrl" from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
        where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.id = ${repositoryId}`
      return { repositories: await codeRepositories(tx, projectId), connected: await projectRepositories(tx, projectId), address }
    },
    { userId, name: 'specs.recovery.tree_place' },
  )
  const repo = connected.find((r) => r.id === repositoryId)
  const without = (error: RecoveryPlaceError): RecoveryTreePlaceView => ({ repository: repo?.fullName ?? '', commitSha: null, files: [], more: 0, file: null, error })
  if (!repo) return without('gone')
  const { access } = env.evidence
  if (access && (await repositoryNotRead(access, { orgId, userId, repositoryId: repo.gitRepositoryId }))) return without('not_yours')
  const code = new RuleCodeFiles(env, orgId, repositories, connected, null)
  try {
    const { commit, paths } = await code.tree(repositoryId)
    if (!commit) return without('host')
    const files = paths.filter((path) => isInPlace(query.path, path)).sort()
    if (files.length === 0) return without('gone')
    const view = { repository: repo.fullName, commitSha: commit, files: files.slice(0, L.placeFiles), more: Math.max(0, files.length - L.placeFiles) }
    const path = query.file ?? (files.length === 1 ? files[0]! : null)
    if (path === null) return { ...view, file: null, error: null }
    if (!files.includes(path)) return { ...view, file: null, error: 'gone' }
    const text = await code.text({ repositoryId, path, commit })
    if (text === 'hidden') return { ...view, file: null, error: 'hidden' }
    if (text === 'code_gone' || text === 'no_access') return { ...view, file: null, error: 'no_text' }
    // masked before it is cut, so that no half of a secret is left
    const masked = redactSecretsInText(text)
    return { ...view, file: { path, text: masked.slice(0, L.fileChars), cut: masked.length > L.fileChars, url: address ? filePage(address, { path, commit }) : null }, error: null }
  } catch (err) {
    env.logger.warn('A place of the tree could not be shown', { event: 'specs.recovery.tree_place_failed', run_id: runId, github_status: hostFailureOf(err)?.status ?? null })
    return without('host')
  }
}
