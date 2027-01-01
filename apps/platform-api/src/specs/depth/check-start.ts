/**
 * DPH-5: begins a check of depth, one at a time of an answer and of a document. What comes while one is at work goes into it.
 *
 * It is one agent job, with the limits of all of them: of the organisation's day, of the work at once, and its own, a part of what the writing
 * cost. In a long run it takes its cost from the budget of the run. A check that may not begin is kept with its reason, so that the answer says it.
 */
import type { OrgTx } from '@nexgile/db'
import type { DepthCheckBegan, DepthCheckReason } from '@nexgile/platform-client'
import { depthPageParts } from '@nexgile/spec-model/depth-page'
import { hasCases, type CasedRequirement } from '@nexgile/spec-model/cased-requirements'
import { wordsOf } from '@nexgile/spec-model/source-anchors'
import { ApiError } from '../../http/errors.ts'
import { RetryJobAt } from '../../jobs/registry.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import type { DocumentProposal } from '../agent-chat/proposals.ts'
import { readMessage } from '../agent-chat/store.ts'
import { filesLeftOut } from '../recovery/left-out.ts'
import { modelsOfRun, type WorkModel } from '../recovery/step-models.ts'
import { costsOfWords } from '../recovery/run-estimate.ts'
import { readRun, type RunRow } from '../recovery/store.ts'
import { readJobs } from '../recovery/work-store.ts'
import { requirementSha } from '../requirement-cases/rows.ts'
import { lookKey } from './check-course.ts'
import type { DepthCheckEnv } from './check-env.ts'
import { documentRow, kindOfCard, textsOf } from './check-pages.ts'
import { changeCheck, CHECK_LEAST_USD, checksOfRun, insertCheck, isOver, NO_COUNTS, readCheck, type CheckedPage, type DepthCheckRow } from './check-store.ts'

export const DEPTH_KIND = 'check_depth'
/** What a check may cost: this part of what its answer cost, but never less than `CHECK_LEAST_USD`, or than this for each requirement. */
const PART_OF_WRITING = 0.6
const PER_REQUIREMENT_USD = 0.1
/**
 * TIM-3: and in a run never less than so many times what the look at its requirements usually costs with the model of its word: a strong one costs
 * several times as much. The person agreed to the budget of the run, so that is the limit then, and not what any single job may cost: a check that
 * ends in the middle of its first questions has nothing to show for its money.
 */
const TIMES_USUAL = 2
/** With less than this left in the budget of a run nothing begins. */
const RUN_LEAST_USD = 0.05
/** So long until a check looks again whether what works in its run has left it some money. */
const ROOM_AGAIN_MS = 30_000

interface Wanted {
  projectId: string
  messageId: string | null
  documentId: string | null
  began: DepthCheckBegan
  userId: string
  runId: string | null
  pages: CheckedPage[]
  requirements: number
  /** What the writing cost. */
  writingUsd: number | null
}

/** Somebody else began one at the same moment. */
class AtWork extends Error {}

const usd = (n: number) => Math.round(n * 1e4) / 1e4

/** The pages of both; a requirement that one of them looks at is looked at. */
export function pagesTogether(there: readonly CheckedPage[], more: readonly CheckedPage[]): CheckedPage[] {
  const out = there.map((p) => {
    const also = more.find((m) => m.key === p.key)
    return also ? { ...p, look: p.look === null || also.look === null ? null : [...new Set([...p.look, ...also.look])] } : p
  })
  return [...out, ...more.filter((m) => !there.some((p) => p.key === m.key))]
}

const REASONS: Readonly<Record<string, DepthCheckReason>> = { feature_disabled: 'turned_off', quota_exceeded: 'daily_limit', rate_limited: 'daily_limit', agent_not_ready: 'no_ai_connection', not_found: 'gone', forbidden: 'gone' }

/** Begins it, or puts its pages into the one at work. `isAsked`: a person waits for it, and hears of a refusal. */
export async function beginCheck(env: DepthCheckEnv, orgId: string, want: Wanted, isAsked: boolean): Promise<DepthCheckRow> {
  const who = { userId: want.userId, name: 'specs.depth_check.begin' }
  const by = want.messageId !== null ? { messageId: want.messageId } : { documentId: want.documentId! }
  for (let turn = 0; ; turn++) {
    try {
      return await env.db.withOrg(orgId, async (tx) => (await joined(tx, by, want)) ?? (await begun(env, tx, want, isAsked)), who)
    } catch (err) {
      if (err instanceof AtWork && turn < 3) continue
      if (isAsked || !(err instanceof ApiError)) throw err
      const reason = err.code === 'agent_not_ready' && (err.details as { reason?: string } | undefined)?.reason === 'feature_disabled' ? 'turned_off' : (REASONS[err.code] ?? 'error')
      env.logger.info('A check of depth did not begin', { event: 'specs.depth_check.refused', org_id: orgId, code: err.code, reason })
      return env.db.withOrg(orgId, (tx) => notBegun(env, tx, want, reason), who)
    }
  }
}

async function joined(tx: OrgTx, by: Parameters<typeof readCheck>[1], want: Wanted): Promise<DepthCheckRow | null> {
  const there = await readCheck(tx, by, { lock: true })
  return there && !isOver(there.state) ? changeCheck(tx, there, { pages: pagesTogether(there.pages, want.pages) }) : null
}

const rowOf = (want: Wanted, more: Pick<DepthCheckRow, 'agentJobId' | 'maxCostUsd'> & { model?: WorkModel | null }): Parameters<typeof insertCheck>[1] => ({
  model: null, ...more, id: Bun.randomUUIDv7(), projectId: want.projectId, messageId: want.messageId, documentId: want.documentId, began: want.began, requestedBy: want.userId, runId: want.runId, pages: want.pages,
  counts: { ...NO_COUNTS, pages: want.pages.length, requirements: want.requirements },
})

async function begun(env: DepthCheckEnv, tx: OrgTx, want: Wanted, isAsked: boolean): Promise<DepthCheckRow> {
  const jobs = env.jobs()
  const run = want.runId === null ? null : await readRun(tx, want.runId, { lock: true })
  const { usd: room, laterUsd } = run ? await roomInRun(tx, run, want, new Date(env.now())) : { usd: Infinity, laterUsd: Infinity }
  // what works in the run holds the money, and takes a part of it only: nobody would look at these pages, while the run ends with money left
  if (run && room < (run.treeVersion > 0 ? CHECK_LEAST_USD : RUN_LEAST_USD) && room < laterUsd && laterUsd >= RUN_LEAST_USD) throw new RetryJobAt(new Date(env.now() + ROOM_AGAIN_MS), 'What works in the run holds its money', true)
  if (room < RUN_LEAST_USD) return notBegun(env, tx, want, 'cost_limit')
  const ready = isAsked ? null : await refuseWhenNotReady(tx, want.projectId, env.hostedModel)
  // TIM-3: in a run its word says which model looks; one that is away is not replaced in silence
  const chosen = run && ready ? (await modelsOfRun(tx, run, { switchOn: jobs.flagEnabled, hosted: ready.hostedModel, at: new Date(env.now()) }))('complete', run) : null
  if (chosen && 'away' in chosen) return notBegun(env, tx, want, 'not_answered')
  const share = want.writingUsd === null ? PER_REQUIREMENT_USD * want.requirements : PART_OF_WRITING * want.writingUsd
  const inRun = run && chosen?.model ? TIMES_USUAL * (await costsOfWords(tx, run)).usd[chosen.model.word].look * want.requirements : 0
  const mostUsd = Math.max(jobs.config.jobMaxCostUsd, inRun)
  const maxCostUsd = usd(Math.min(mostUsd, Math.max(CHECK_LEAST_USD, share, inRun), room))
  const check = rowOf(want, { agentJobId: null, maxCostUsd, model: chosen?.model ?? null })
  const job = await createAgentJobWith(jobs, tx, {
      projectId: want.projectId, kind: DEPTH_KIND, requestedBy: want.userId, source: isAsked ? 'person' : 'automation', maxCostUsd, leftOutFiles: await filesLeftOut(tx, run),
      depthCheck: { checkId: check.id, documentId: want.documentId, requirements: want.requirements, mostUsd },
  })
  if (!(await insertCheck(tx, { ...check, agentJobId: job.id }, new Date(env.now())))) throw new AtWork()
  return shown(tx, check.id)
}

/**
 * What the run may still spend, without what works for it now may cost. Its row is held. The answer that wrote these pages is over, and the run
 * may not have seen it yet: it holds what it cost and not what it might have cost. The answers of a run hold nearly all of its budget between
 * them, so otherwise what this one left is given to the next branch, and nobody looks whether its pages are complete.
 *
 * In a run without a tree an answer may cost what an area may, however little the run has left. A small run would never have room beside it, so what
 * works there holds half of what is left at most.
 *
 * `laterUsd`: when nothing works in the run any more. Checks that were put off hold nothing against each other, or none of them would ever begin.
 */
async function roomInRun(tx: OrgTx, run: RunRow, { messageId, writingUsd }: Pick<Wanted, 'messageId' | 'writingUsd'>, at: Date): Promise<{ usd: number; laterUsd: number }> {
  if (run.budgetUsd === null) return { usd: Infinity, laterUsd: Infinity }
  const checks = await checksOfRun(tx, run.id, at, messageId)
  const working = await readJobs(tx, run.id, { state: 'running' })
  const own = working.filter((j) => j.messageId === messageId).reduce((n, j) => n + Math.min(j.maxCostUsd, writingUsd ?? Infinity), 0)
  const others = working.filter((j) => j.messageId !== messageId).reduce((n, j) => n + j.maxCostUsd, 0)
  const laterUsd = run.budgetUsd - run.spentUsd - own
  const left = laterUsd - (checks.reservedUsd - checks.putOff * CHECK_LEAST_USD)
  return { usd: left - (run.treeVersion > 0 ? others : Math.min(others, Math.max(0, left) / 2)), laterUsd }
}

async function notBegun(env: DepthCheckEnv, tx: OrgTx, want: Wanted, reason: DepthCheckReason): Promise<DepthCheckRow> {
  const check = rowOf(want, { agentJobId: null, maxCostUsd: CHECK_LEAST_USD })
  const at = new Date(env.now())
  if (!(await insertCheck(tx, check, at))) throw new AtWork()
  return changeCheck(tx, await shown(tx, check.id), { state: 'failed', reason, endedAt: at })
}

async function shown(tx: OrgTx, id: string): Promise<DepthCheckRow> {
  const row = (await readCheck(tx, { id }, { lock: true }))!
  return changeCheck(tx, row, {})
}

/** Whether this person sees the whole project. The agents read all of it, so they do not look at the pages of somebody who sees a part. */
async function seesAll(tx: OrgTx, projectId: string, userId: string): Promise<boolean> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return false
  const { role, areas, guest } = await allowedSpecsActions(tx, { userId }, project)
  return role !== null && !areas && !guest
}

// ── an answer ───────────────────────────────────────────────────────────────

/** Has the requirements on the cards of an answer looked at; nothing without any. */
export async function startForAnswer(env: DepthCheckEnv, orgId: string, messageId: string): Promise<DepthCheckRow | null> {
  const want = await env.db.withOrg(
    orgId,
    async (tx): Promise<Wanted | null> => {
      const [chat] = await tx.named('specs.depth_check.answer')<{ projectId: string; userId: string; runId: string | null }>`
        select c.project_id as "projectId", c.user_id as "userId", (select j.run_id from recovery_jobs j where j.org_id = m.org_id and j.message_id = m.id) as "runId"
        from spec_agent_chat_messages m join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id where m.org_id = ${tx.orgId} and m.id = ${messageId} and c.deleted_at is null`
      const message = chat && env.isOn({ orgId, userId: chat.userId }) ? await readMessage(tx, messageId) : null
      if (!message || message.depth || !(await seesAll(tx, chat!.projectId, chat!.userId))) return null
      let requirements = 0
      const pages = message.proposals.flatMap((p): CheckedPage[] => {
        const kind = p.kind === 'document' ? kindOfCard(p as DocumentProposal) : null
        if (p.kind !== 'document' || !kind) return []
        const n = depthPageParts(p.markdown, kind).requirements.length
        requirements += n
        return n === 0 ? [] : [{ key: p.id, documentId: p.applied?.created?.id ?? null, title: p.title, look: null }]
      })
      return pages.length === 0 ? null : { ...chat!, messageId, documentId: null, began: chat!.runId === null ? 'answer' : 'run', pages, requirements, writingUsd: message.costUsd }
    },
    { name: 'specs.depth_check.answer' },
  )
  return want && beginCheck(env, orgId, want, false)
}

// ── a document ──────────────────────────────────────────────────────────────

/** Agent jobs that only say again what stands there: their words are read by who asked for them. */
export const SAME_AGAIN: readonly string[] = ['requirement_form', 'reword_rules', DEPTH_KIND]
/** A check begins within seconds after a suggestion, also when many others wait for a place. */
const AT_ONCE_MS = 2 * 60_000

interface Taken {
  text: string
  /** What stood before and behind it */
  prefix: string
  suffix: string
}

/** What agents suggested since then and somebody has accepted already. */
const takenAtOnce = (tx: OrgTx, documentId: string, since: Date): Promise<Taken[]> =>
  tx.named('specs.depth_check.taken')<Taken>`
    select coalesce(s.accepted_text, s.after_text) as text, coalesce(s.anchor -> 'quote' ->> 'prefix', '') as prefix, coalesce(s.anchor -> 'quote' ->> 'suffix', '') as suffix from spec_suggestions s
      left join agent_jobs j on j.org_id = s.org_id and j.id = (case when s.source_ref ->> 'agentRunId' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then (s.source_ref ->> 'agentRunId')::uuid end)
    where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.status = 'accepted' and s.source in ('agent', 'automation') and s.created_at >= ${since}
      and (j.kind is null or j.kind not in (select jsonb_array_elements_text((${{ v: SAME_AGAIN }}::jsonb) -> 'v')))`

/** Words with a space before and behind each, so that one text can be looked for in another */
const spaced = (words: readonly string[]) => ` ${words.join(' ')} `
const LINE_WORDS = 4
const NEAR_WORDS = 3

/** Whether one of these texts is in the requirement: a whole line of it, or a few words in a line of it. */
function saysOneOf(r: Pick<CasedRequirement, 'title' | 'story' | 'criteria'>, taken: readonly Taken[]): boolean {
  const lines = [r.title, ...r.story.split('\n'), ...r.criteria.map((c) => c.text)].map(wordsOf)
  return taken.some(({ text, prefix, suffix }) => {
    const all = spaced(wordsOf(text))
    if (lines.some((line) => line.length >= LINE_WORDS && all.includes(spaced(line)))) return true
    if (text.includes('\n')) return false
    const near = spaced([...wordsOf(prefix.split('\n').at(-1)!).slice(-NEAR_WORDS), ...wordsOf(text), ...wordsOf(suffix.split('\n')[0]!).slice(0, NEAR_WORDS)])
    return near.trim() !== '' && lines.some((line) => spaced(line).includes(near))
  })
}

/** Has a document looked at: what agents changed in it (`job`), or all of it (`person`). Null when there is nothing to look at. */
export async function startForDocument(env: DepthCheckEnv, orgId: string, asked: { documentId: string; userId: string; began: 'job' | 'person' }): Promise<DepthCheckRow | null> {
  const { documentId, userId, began } = asked
  if (!env.isOn({ orgId, userId })) return null
  const document = await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await documentRow(tx, documentId)
      return row && (await seesAll(tx, row.projectId, userId)) ? row : null
    },
    { name: 'specs.depth_check.document' },
  )
  const texts = document && hasCases(document.kind) ? await textsOf(env, orgId, documentId) : null
  if (!document || !texts) return null
  const all = depthPageParts(texts.withWaiting, document.kind).requirements
  const before = new Set(depthPageParts(texts.written, document.kind).requirements.map(requirementSha))
  // somebody may press Accept before the check begins: what was suggested a moment ago is looked at all the same
  const taken = began === 'person' ? [] : await env.db.withOrg(orgId, (tx) => takenAtOnce(tx, documentId, new Date(env.now() - AT_ONCE_MS)), { name: 'specs.depth_check.taken' })
  const some = began === 'person' ? all : all.filter((r) => !before.has(requirementSha(r)) || saysOneOf(r, taken))
  if (some.length === 0) return null
  const page: CheckedPage = { key: documentId, documentId, title: document.title, look: some.length === all.length ? null : [...new Set(some.map(lookKey))] }
  return beginCheck(env, orgId, { projectId: document.projectId, messageId: null, documentId, began, userId, runId: null, pages: [page], requirements: some.length, writingUsd: null }, began === 'person')
}
