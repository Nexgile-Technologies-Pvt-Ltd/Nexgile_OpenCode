/**
 * DPH-5: the work of a check of depth: what its agents read is collected, the course is gone through (check-course.ts), and each step is kept
 * before the next begins. So a check that is stopped, or goes on in another program, has a whole page and pays for nothing twice.
 *
 * Whoever writes holds the check's row: after a Stop nothing is written. The pages can change while it works: more of them, or a card that a person
 * took over and that is a document now. Then it looks once more, and asks only about what is new.
 */
import type { OrgTx } from '@nexgile/db'
import type { DepthCheckReason, DepthCheckState } from '@nexgile/platform-client'
import { depthPageParts } from '@nexgile/spec-model/depth-page'
import type { AskedQuestion, RequirementCourse } from '@nexgile/spec-model/depth-course'
import { EARS_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import type { AgentJobOutcome } from '../agent-jobs/service.ts'
import { TurnsOver, type JobTurns } from '../agent-jobs/turns.ts'
import { readMessage } from '../agent-chat/store.ts'
import type { ProposalSource } from '../agent-chat/proposals.ts'
import { findLiveProject, projectPeople } from '../authz.ts'
import { writtenForProduct } from '../recovery/new-product.ts'
import { readRun } from '../recovery/store.ts'
import { enqueueWork } from '../recovery/work-store.ts'
import { casesFor } from '../requirement-cases/list.ts'
import { requirementSha } from '../requirement-cases/rows.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { uuidArray } from '../work-items/rules.ts'
import { besideOf } from './check-beside.ts'
import { checkDepth, type DepthPorts, type DepthWork, type PageNow } from './check-course.ts'
import type { DepthCheckEnv } from './check-env.ts'
import { readPage, writePage } from './check-pages.ts'
import { askInDocument } from './check-queue.ts'
import { sourcesToRead, type Cited, type SourcesRead } from './check-sources.ts'
import {
  changeCheck, countsOf, endRequirements, isOver, keepRequirements, knownOf, keepShared, notesOf, readCheck, requirementsOf, turnToRead, turnToShare, writeNotes,
  type CheckedPage, type CheckedRequirementRow, type DepthCheckRow,
} from './check-store.ts'

export interface CheckJob {
  orgId: string
  jobId: string
  userId: string
}

/** Titles of the project's other pages, and people, that the agents are shown. */
const OTHER_PAGES = 100
const PEOPLE = 40
/** Between two looks whether another check has read the sources. */
const NOTES_ASK_MS = 1_000
/** Files that stand beside a name. */
const FILES_OF_PERSON = 3

const REASONS = { cost_limit: 'cost_limit', timeout: 'timeout', turn_failed: 'not_answered', runner_unavailable: 'runner_unavailable' } as const satisfies Record<string, DepthCheckReason>

export async function workOn(env: DepthCheckEnv, job: CheckJob, turns: JobTurns): Promise<AgentJobOutcome> {
  const named = (name: string) => ({ userId: job.userId, name: `specs.depth_check.${name}` })
  for (;;) {
    const round = await prepare(env, job)
    if (!round) return { error: 'canceled', status: 'canceled' }
    const { reason } = await checkDepth(round.work, portsOf(env, job, round, turns))
    const added = await env.db.withOrg(
      job.orgId,
      async (tx) => {
        const now = await atWork(tx, job)
        // more to look at came meanwhile; without money or time for it, that is not looked at
        if (reason === null && isOther(round.check.pages, now.pages)) return null
        await endCheck(env, tx, { jobId: job.jobId }, { state: reason === null ? 'done' : 'failed', reason: reason && REASONS[reason] })
        return now.counts.added
      },
      named('end'),
    )
    if (added !== null) return { suggestionCount: added, skippedCount: 0 }
  }
}

const isOther = (before: readonly CheckedPage[], now: readonly CheckedPage[]) => JSON.stringify(before.map((p) => [p.key, p.documentId, p.look])) !== JSON.stringify(now.map((p) => [p.key, p.documentId, p.look]))

/** The check with its row held; nothing goes on once it is over. */
async function atWork(tx: OrgTx, job: CheckJob): Promise<DepthCheckRow> {
  const check = await readCheck(tx, { jobId: job.jobId }, { lock: true })
  if (!check || isOver(check.state)) throw new TurnsOver()
  return check
}

/** Ends a check with what is known of it. One that is over already stays as it is. */
export async function endCheck(env: Pick<DepthCheckEnv, 'now'>, tx: OrgTx, by: Parameters<typeof readCheck>[1], end: { state: DepthCheckState; reason: DepthCheckReason | null }): Promise<void> {
  const check = await readCheck(tx, by, { lock: true })
  if (!check || isOver(check.state)) return
  const at = new Date(env.now())
  await endRequirements(tx, check.id, at)
  const [job] = check.agentJobId === null ? [] : await tx.named('specs.depth_check.cost')<{ costUsd: number | null }>`select cost_usd::float8 as "costUsd" from agent_jobs where org_id = ${tx.orgId} and id = ${check.agentJobId}`
  const rows = await requirementsOf(tx, check.id)
  const counts = rows.length === 0 ? check.counts : countsOf(rows, check.pages.length, check.counts.added)
  // an agent that said nothing usable of anything did not look
  const nobodyLooked = end.state === 'done' && counts.notLooked > 0 && counts.notLooked === rows.reduce((n, r) => n + Object.keys(r.course.cases).length, 0)
  await changeCheck(tx, check, { ...(nobodyLooked ? { state: 'failed', reason: 'not_answered' } : end), counts, costUsd: job?.costUsd ?? 0, endedAt: at })
  for (const { documentId } of check.pages) if (documentId !== null) await askInDocument(tx, documentId, env.now())
  if (check.runId !== null) await enqueueWork(tx, check.runId, `depth:${check.id}`)
}

// ── what the agents read ────────────────────────────────────────────────────

interface Round {
  check: DepthCheckRow
  work: DepthWork
  sources: SourcesRead
  /** The ids of the people, in the order in which they are shown. */
  people: string[]
}

async function prepare(env: DepthCheckEnv, job: CheckJob): Promise<Round | null> {
  const { orgId, jobId, userId } = job
  const who = { userId, name: 'specs.depth_check.prepare' }
  const check = await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await readCheck(tx, { jobId }, { lock: true })
      return row && !isOver(row.state) ? changeCheck(tx, row, { state: 'working', startedAt: row.startedAt ?? new Date(env.now()) }) : null
    },
    who,
  )
  if (!check) return null
  const pages: PageNow[] = []
  for (const page of check.pages) {
    const now = await readPage(env, orgId, check, page)
    if (now) pages.push(now)
  }
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const project = await findLiveProject(tx, check.projectId)
      if (!project || pages.length === 0) {
        await endCheck(env, tx, { jobId }, { state: 'failed', reason: 'gone' })
        return null
      }
      const requirements = pages.flatMap((p) => depthPageParts(p.markdown, p.kind).requirements)
      const run = check.runId === null ? null : await readRun(tx, check.runId)
      const written = run?.isNew ? await writtenForProduct(tx, { userId, projectId: project.id }) : []
      const sources = await sourcesToRead(tx, env.retriever, { userId, projectId: project.id, messageId: check.messageId, cited: await citedOf(tx, check), words: [...pages.map((p) => p.title), ...requirements.map((r) => r.title)], written })
      const own = await requirementsOf(tx, check.id)
      // whoever asks for a look wants what stands in the sources now
      const others = await knownOf(tx, { projectId: project.id, userId, sourcesSha: check.began === 'person' ? sources.sha : null }, [...new Set(requirements.map(requirementSha))])
      const { language, cases } = await casesFor(tx, project.id)
      const people = await peopleOf(tx, project, sources)
      const beside = await besideOf(tx, check, pages, sources.kept)
      const work: DepthWork = {
        pages, cases, sources: sources.shown, files: sources.files, sourcesLeftOut: sources.leftOut, beside: beside.shown,
        people: people.map(({ name, role }, i) => ({ key: `P${i + 1}`, name, role })),
        language: EARS_LANGUAGES[language].englishName,
        otherPages: await otherPages(tx, check),
        known: (page, sha) => {
          const row = own.find((r) => r.pageKey === page.key && r.textSha === sha) ?? others.get(sha)
          return row ? courseFor(row, check.pages.find((p) => p.key === page.key)?.documentId ?? null) : null
        },
        notes: sources.files.length > 0 ? await notesOf(tx, project.id, sources.sha) : null,
        tree: await treeOf(tx, check),
      }
      await changeCheck(tx, (await readCheck(tx, { jobId }, { lock: true }))!, { sourcesSha: sources.sha, sources: [...sources.kept, ...beside.kept] })
      return { check, work, sources, people: people.map((p) => p.id) }
    },
    who,
  )
}

/** What was said of these words. Its comments stand in the document in which they were made, and in no other one. */
export function courseFor(row: Pick<CheckedRequirementRow, 'course' | 'documentId'>, documentId: string | null): RequirementCourse {
  if (row.documentId !== null && row.documentId === documentId) return row.course
  return {
    ...row.course,
    cases: Object.fromEntries(Object.entries(row.course.cases).map(([id, { question, ...c }]) => [id, { ...c, question: question && withoutThread(question) }])),
    findings: row.course.findings.map((f) => withoutThread({ ...f, question: f.question && withoutThread(f.question) })),
  }
}

function withoutThread<T extends { threadId?: string }>(one: T): T {
  const { threadId: _threadId, ...rest } = one
  return rest as T
}

/** What the pages rest on already: the files are read first, and the code is shown. */
async function citedOf(tx: OrgTx, check: DepthCheckRow): Promise<Cited[]> {
  const keys = new Set(check.pages.map((p) => p.key))
  const cards = check.messageId === null ? [] : ((await readMessage(tx, check.messageId))?.proposals ?? []).flatMap((p) => (p.kind === 'document' && keys.has(p.id) ? ((p as { sources?: ProposalSource[] }).sources ?? []) : []))
  const documents = check.pages.flatMap((p) => p.documentId ?? [])
  const rows = documents.length === 0 ? [] : await tx.named('specs.depth_check.cited')<{ fileId: string }>`
    select distinct file_id as "fileId" from requirement_sources where org_id = ${tx.orgId} and document_id = any(${uuidArray(documents)}::uuid[]) and file_id is not null and removed_at is null`
  return [...cards.map((s) => ({ ...('fileId' in s ? { fileId: s.fileId } : {}), ...('code' in s ? { code: { path: s.code.path, text: s.code.text } } : {}) })), ...rows]
}

/** The features whose pages the run of this check writes, and which of them this check has. Null: no run, or its pages are none of a tree. */
async function treeOf(tx: OrgTx, check: DepthCheckRow): Promise<DepthWork['tree']> {
  if (check.runId === null || check.messageId === null) return null
  const own = await tx.named('specs.depth_check.own_features')<{ id: string }>`
    select feature_id as id from recovery_documents
    where org_id = ${tx.orgId} and run_id = ${check.runId} and message_id = ${check.messageId} and proposal_id = any(${textArray(check.pages.map((p) => p.key))}::text[]) and feature_id is not null`
  if (own.length === 0) return null
  const all = await tx.named('specs.depth_check.tree')<{ id: string; title: string; sentence: string | null; isIn: boolean }>`
    select id, name as title, sentence, state = 'in' and not later as "isIn" from recovery_features where org_id = ${tx.orgId} and run_id = ${check.runId} order by position, id`
  const features = all.filter((f) => f.isIn)
  return features.length < 2 ? null : { features, own: new Set(own.map((f) => f.id)), all: new Set(all.map((f) => f.id)) }
}

async function otherPages(tx: OrgTx, check: DepthCheckRow): Promise<string[]> {
  const own = check.pages.flatMap((p) => p.documentId ?? [])
  const rows = await tx.named('specs.depth_check.other_pages')<{ title: string }>`
    select coalesce(s.title, d.title) as title from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${check.projectId} and d.kind in ('requirements', 'feature') and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null) and d.id <> all (${uuidArray(own)}::uuid[])
    order by d.updated_at desc limit ${OTHER_PAGES}`
  return rows.map((r) => r.title)
}

/** Who writes in this project, with the files that they brought: whoever wrote the handbook may know. */
async function peopleOf(tx: OrgTx, project: Parameters<typeof projectPeople>[1], sources: SourcesRead): Promise<Array<{ id: string; name: string; role: string }>> {
  const files = sources.kept.flatMap((s) => s.fileId ?? [])
  const brought = files.length === 0 ? [] : await tx.named('specs.depth_check.brought')<{ userId: string; id: string }>`
    select created_by as "userId", id from knowledge_files where org_id = ${tx.orgId} and id = any(${uuidArray(files)}::uuid[]) and created_by is not null`
  const nameOf = new Map(sources.kept.map((s) => [s.fileId, s.name]))
  return [...(await projectPeople(tx, project)).values()]
    .filter((p) => p.name && p.actions.has('document.edit'))
    .map((p) => ({ p, own: brought.filter((b) => b.userId === p.id).map((b) => nameOf.get(b.id)!) }))
    .sort((a, b) => b.own.length - a.own.length || a.p.name!.localeCompare(b.p.name!, 'en') || (a.p.id < b.p.id ? -1 : 1))
    .slice(0, PEOPLE)
    .map(({ p, own }) => ({ id: p.id, name: p.name!, role: [`${p.role} of the project`, ...(own.length > 0 ? [`added ${own.slice(0, FILES_OF_PERSON).join(', ')}`] : [])].join('; ') }))
}

// ── each step ───────────────────────────────────────────────────────────────

function portsOf(env: DepthCheckEnv, job: CheckJob, round: Round, turns: JobTurns): DepthPorts {
  const { orgId, userId } = job
  const { sources, check } = round
  const fileOf = new Map(sources.shown.flatMap((s, i) => (sources.kept[i]!.fileId === null ? [] : [[s.key, sources.kept[i]!.fileId!] as const])))
  const idOf = new Map(round.people.map((id, i) => [`P${i + 1}`, id]))
  const withPerson = <T extends { question: AskedQuestion | null }>(one: T): T => (one.question?.who ? { ...one, question: { ...one.question, who: idOf.get(one.question.who) ?? one.question.who } } : one)
  /** The agents know people by keys; what is kept knows who they are. */
  const withPeople = (course: RequirementCourse): RequirementCourse => ({ ...course, cases: Object.fromEntries(Object.entries(course.cases).map(([id, c]) => [id, withPerson(c)])), findings: course.findings.map(withPerson) })
  const inOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, fn, { userId, name: `specs.depth_check.${name}` })
  const pageOf = (now: DepthCheckRow, key: string) => now.pages.find((p) => p.key === key)
  return {
    ask: (prompt) => turns.ask(prompt),
    async write(key, edits) {
      const now = await inOrg('at_work', (tx) => atWork(tx, job))
      const page = pageOf(now, key)
      if (!page) return null
      const added = await writePage(env, { orgId, userId, check: now, page, language: await inOrg('language', async (tx) => (await casesFor(tx, check.projectId)).language), fileOf }, edits)
      if (added > 0) {
        await inOrg('count', async (tx) => {
          const row = await atWork(tx, job)
          await changeCheck(tx, row, { counts: { ...row.counts, added: row.counts.added + added } })
        })
      }
      return readPage(env, orgId, now, page)
    },
    keep: (key, some) =>
      inOrg('keep', async (tx) => {
        const now = await atWork(tx, job)
        const page = pageOf(now, key)
        if (!page) return
        await keepRequirements(tx, now, page, some.map((r) => ({ ...r, course: withPeople(r.course) })), new Date(env.now()))
        await changeCheck(tx, now, { counts: countsOf(await requirementsOf(tx, now.id), now.pages.length, now.counts.added) })
      }),
    async othersNotes() {
      for (;;) {
        const turn = await inOrg('turn_to_read', async (tx) => turnToRead(tx, await atWork(tx, job), sources.sha, new Date(env.now())))
        if (turn !== 'wait') return turn === 'read' ? null : turn.notes
        await Bun.sleep(NOTES_ASK_MS)
      }
    },
    keepNotes: (notes) => inOrg('notes', async (tx) => writeNotes(tx, (await atWork(tx, job)).id, notes)),
    async sharedNotes() {
      for (;;) {
        const turn = await inOrg('turn_to_share', async (tx) => turnToShare(tx, await atWork(tx, job), sources.sha, new Date(env.now())))
        if (turn !== 'wait') return turn === 'nowhere' ? null : turn
        await Bun.sleep(NOTES_ASK_MS)
      }
    },
    shareNotes: (of) => inOrg('shared', async (tx) => keepShared(tx, await atWork(tx, job), sources.sha, of)),
  }
}
