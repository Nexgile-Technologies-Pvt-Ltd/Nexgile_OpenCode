/**
 * RVW-6: the agent job `comment_checks`: an agent looks whether comments on a document are right, and answers in their threads
 * (docs/specs/comments.md#ask-the-agent).
 *
 * - Only `askAgent` (service.ts) creates it; SAG-01's create route does not list the kind. The agent reads the document, the comments and
 *   their replies and, with the Specs tools and the code of the project, what it needs, as the person who asked. It changes nothing.
 * - **An answer is a reply** in the name of the agent for that person, so whoever wrote the comment is told as with any reply. `right` and
 *   `not_right` are kept only with a place that says so; each place is looked up, and one that is not there is left out. The agent never
 *   resolves a thread.
 * - **Everybody who reads the comment reads the answer**, so it rests on nothing that one of them may not open (readers.ts), and holds nothing
 *   that looks like a credential. Such an answer is not kept, and the thread says that there is none.
 * - **A change** becomes the thread's offer when the comment is right, for the passage as it is now. A person takes it or leaves it. The change
 *   that a person offered, and one that waits as a suggestion, stay.
 * - Each comment is answered in a transaction of its own: one that was resolved, or asked about again, meanwhile gets no answer.
 */
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { OrgTx } from '@nexgile/db'
import { COMMENT_LIMITS, COMMENT_MENTION, type CommentAnchor, type CommentCheckProblem, type CommentOffer, type CommentPlaceInput, type FindingKind } from '@nexgile/platform-client'
import type { SpecAnchor } from '@nexgile/spec-editor'
import { buildCommentChecksPrompt, COMMENT_CHECKS_MAX, parseCommentChecksReply, type CheckedComment, type CheckPlace, type CommentAnswer } from '@nexgile/spec-model/comment-checks'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { languageToWrite } from '../agent-language.ts'
import { AgentJobTargetGone, invalidTarget } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { connectedRepositories, readingSplit } from '../agent-jobs/project-repositories.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import type { AgentJobRow } from '../agent-jobs/store.ts'
import { attachmentsOfComments } from '../attachments.ts'
import { authorizeSpecs, findLiveProject, ownsProject, projectPeople } from '../authz.ts'
import { checkedPlace, placeOfInput, placesOf, stillFits, type StoredPlace } from '../comment-kinds.ts'
import { insertReply, writtenByAgent, type CommentActor, type CommentRow } from '../comments.ts'
import { passagesNow } from '../review-walk/passages.ts'
import { ownerOf } from '../source-changes/rows.ts'
import { projectWritingStandard } from '../templates.ts'
import type { CommentChecksEnv } from './env.ts'
import { isReadByOthers, mayAllOpen, partReaders } from './readers.ts'
import { writeProblem, type StoredCheck } from './store.ts'

export const COMMENT_CHECKS_KIND = 'comment_checks'

/** People that the prompt names. */
const PEOPLE = 12

interface AskedThread {
  id: string
  projectId: string
  documentId: string
  anchor: CommentAnchor
  kind: FindingKind | null
  offer: CommentOffer | null
  other: StoredPlace | null
  membersOnly: boolean
  /** RVW-6: the agent's answer that offers the change; null: the first comment. */
  offerBy: string | null
}

/** What `onResult` needs from the time the prompt was made: the comments by their number, with their passages of then, and the people. */
interface ChecksContext {
  documentId: string
  asked: { threadId: string; comment: CheckedComment; anchor: SpecAnchor | null }[]
  people: Person[]
  repositories: string[]
}

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`
const threadsOfJob = (result: Record<string, unknown> | null): string[] => (Array.isArray(result?.threads) ? result.threads.filter((id): id is string => typeof id === 'string') : [])

/** The open threads that this job was asked about, and no later one, in the order they were asked. */
async function askedThreads(tx: OrgTx, job: Pick<AgentJobRow, 'id' | 'result'>): Promise<AskedThread[]> {
  const ids = threadsOfJob(job.result)
  const rows = await tx.named('specs.comment_checks.threads')<AskedThread>`
    select id, project_id as "projectId", document_id as "documentId", anchor, kind, offer, other, members_only as "membersOnly", offer_by as "offerBy" from spec_comment_threads
    where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[]) and asked_job = ${job.id} and status = 'open'`
  return rows.toSorted((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
}

interface SaidRow {
  id: string
  threadId: string
  authorId: string | null
  by: string | null
  source: CommentRow['source']
  sourceRef: CommentRow['sourceRef']
  body: string
}

/** What was written in each thread, the comment first; a deleted reply is not among it. */
async function saidIn(tx: OrgTx, ids: readonly string[]): Promise<Map<string, SaidRow[]>> {
  const rows = await tx.named('specs.comment_checks.comments')<SaidRow>`
    select c.id, c.thread_id as "threadId", c.author_user_id as "authorId", left(u.display_name, 200) as by, c.source, c.source_ref as "sourceRef", c.body
    from spec_comments c left join users u on u.id = c.author_user_id
    where c.org_id = ${tx.orgId} and c.thread_id = any(${uuids(ids)}::uuid[]) and c.deleted_at is null order by c.seq`
  return Map.groupBy(rows, (row) => row.threadId)
}

// ── who might know ──────────────────────────────────────────────────────────

interface Person {
  id: string
  name: string
  why: string
}

/** Who might know what nobody wrote down: people of the project who may answer in the thread, not the one who asks. */
async function whoMightKnow(tx: OrgTx, job: { projectId: string; documentId: string; requestedBy: string }, said: ReadonlyMap<string, readonly SaidRow[]>): Promise<Person[]> {
  const project = await findLiveProject(tx, job.projectId)
  if (!project) return []
  const [doc] = await tx.named('specs.comment_checks.document_people')<{ owner: string | null; writers: string[] }>`
    select ${ownerOf(tx)} as owner,
      array(select x.by::text from (select v.created_by as by, max(v.created_at) as at from spec_document_versions v where v.org_id = d.org_id and v.document_id = d.id and v.created_by is not null group by v.created_by) x order by x.at desc limit 5) as writers
    from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id where d.org_id = ${tx.orgId} and d.id = ${job.documentId}`
  const wrote = [...said.values()].flatMap((rows, i) => rows.flatMap((row, n) => (row.authorId && !writtenByAgent(row) ? [{ id: row.authorId, why: n === 0 ? `wrote comment ${i + 1}` : `replied to comment ${i + 1}` }] : [])))
  const all = await projectPeople(tx, project)
  const people = new Map<string, Person>()
  const add = (id: string | null, why: string) => {
    const person = id === null || id === job.requestedBy ? undefined : all.get(id)
    if (person?.name && person.actions.has('document.comment') && !people.has(person.id) && people.size < PEOPLE) people.set(person.id, { id: person.id, name: person.name, why })
  }
  add(doc?.owner ?? null, 'looks after this document')
  for (const id of doc?.writers ?? []) add(id, 'changed the text of this document')
  for (const { id, why } of wrote) add(id, why)
  // a document that its last author left behind: somebody who runs the project knows whom to ask
  if (people.size === 0) for (const person of all.values()) if (ownsProject(person.role)) add(person.id, 'runs the project')
  return [...people.values()]
}

// ── the places of an answer ─────────────────────────────────────────────────

/** Null instead of the refusal of a place that is not there, or not theirs to open. */
async function orNull<T>(looked: Promise<T>): Promise<T | null> {
  try {
    return await looked
  } catch (err) {
    if (err instanceof ApiError) return null
    throw err
  }
}

/** The place in a document as the agent named it, with as much of it as is there: its words, its criterion, or the document. */
async function documentPlace(env: CommentChecksEnv, userId: string, orgId: string, { documentId, anchor, quote }: Extract<CheckPlace, { type: 'document' }>): Promise<StoredPlace | null> {
  const whole: Extract<CommentPlaceInput, { type: 'document' }> = { type: 'document', documentId }
  const tries = [...(anchor && quote ? [{ ...whole, anchor, quote }] : []), ...(quote ? [{ ...whole, quote }] : []), ...(anchor ? [{ ...whole, anchor }] : []), whole]
  for (const place of tries) {
    const found = await orNull(placeOfInput({ db: env.db, read: env.readLive }, userId, orgId, place))
    if (found) return found
  }
  return null
}

/** What makes two places the same one. */
function placeKey(place: StoredPlace): string {
  switch (place.type) {
    case 'document':
      return JSON.stringify([place.type, place.documentId, place.anchor, place.quote])
    case 'file':
      return JSON.stringify([place.type, place.fileId, place.quote])
    case 'code':
      return JSON.stringify([place.type, place.repository, place.path, place.line])
    default:
      return JSON.stringify([place.type, place.refId, place.quote])
  }
}

/** The places that are there and that the person may open, each once. */
async function foundPlaces(env: CommentChecksEnv, job: { orgId: string; projectId: string; requestedBy: string }, named: readonly CheckPlace[], repositories: readonly string[]): Promise<StoredPlace[]> {
  const { orgId, projectId, requestedBy } = job
  const about = { userId: requestedBy, name: 'specs.comment_checks.places' }
  const documentIds = named.flatMap((place) => (place.type === 'document' ? [place.documentId] : []))
  // the job reads the project and the knowledge of the organisation: a name of anything else is not from its reading
  const ofProject = documentIds.length === 0 ? new Set<string>() : await env.db.withOrg(orgId, async (tx) => new Set((await tx.named('specs.comment_checks.documents')<{ id: string }>`
    select d.id from spec_documents d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
    where d.org_id = ${orgId} and d.id = any(${uuids(documentIds)}::uuid[]) and d.deleted_at is null and (d.project_id = ${projectId} or p.kind = 'org_knowledge')`).map((d) => d.id)), about)
  const found = new Map<string, StoredPlace>()
  for (const place of named) {
    let stored: StoredPlace | null = null
    if (place.type === 'document') stored = ofProject.has(place.documentId) ? await documentPlace(env, requestedBy, orgId, place) : null
    else if (place.type === 'file') {
      stored = await env.db.withOrg(orgId, async (tx) => {
        const quoted = await orNull(checkedPlace(tx, requestedBy, projectId, place))
        if (quoted) return quoted
        return (await readableKnowledgeFiles(tx, requestedBy, [place.fileId], { countingIn: projectId })).has(place.fileId) ? { type: 'file', fileId: place.fileId, quote: null } : null
      }, about)
    } else {
      const repository = place.repository === null && repositories.length === 1 ? repositories[0]! : place.repository
      if (repositories.length > 0 && (repository === null || repositories.includes(repository))) stored = { ...place, repository }
    }
    if (stored) found.set(placeKey(stored), stored)
  }
  return [...found.values()]
}

// ── one answer ──────────────────────────────────────────────────────────────

const isClean = (text: string) => redactSecretsInText(text) === text && findSecretsInContent(text).length === 0

interface Answered {
  threadId: string
  answer: CommentAnswer
  places: StoredPlace[]
  anchor: SpecAnchor | null
  /** The passage still says what the change was written for. */
  fits: boolean
}

/** The change of the answer, when the thread takes it: nobody is overruled, and nothing that waits is replaced. */
async function offeredBy(tx: OrgTx, thread: AskedThread, { answer: { change }, anchor, fits }: Answered): Promise<StoredCheck['offered']> {
  if (!change || !anchor || !fits || ![change.text, change.label].every(isClean)) return null
  if (thread.offer && !thread.offerBy) {
    const [first] = await tx.named('specs.comment_checks.first_comment')<Pick<SaidRow, 'source' | 'sourceRef'>>`
      select source, source_ref as "sourceRef" from spec_comments where org_id = ${tx.orgId} and thread_id = ${thread.id} order by seq limit 1`
    if (!writtenByAgent(first)) return null
  }
  const waits = await tx.named('specs.comment_checks.change_waits')`select 1 from spec_suggestions where org_id = ${tx.orgId} and answers_thread_id = ${thread.id} and status = 'pending' limit 1`
  if (waits.length > 0) return null
  try {
    // a change with a mask in it is none
    if ((await enforceText(tx, change.text, COMMENT_LIMITS.offerChars)) !== change.text) return null
    return { offer: { change: change.change, text: change.text, label: await enforceText(tx, change.label, COMMENT_LIMITS.offerLabelChars) }, anchor: { ...anchor, type: 'range' } as unknown as CommentAnchor }
  } catch (err) {
    if (err instanceof ApiError) return null
    throw err
  }
}

/** Writes one answer into its thread. A problem: why there is none; `gone`: nobody waits for it any more. */
async function writeAnswer(env: CommentChecksEnv, job: AgentJobRow, actor: CommentActor, one: Answered, mightKnow: string | null): Promise<CommentCheckProblem | 'answered' | 'gone'> {
  const { threadId, answer, places } = one
  if (!isClean(answer.why)) return 'secret'
  if (answer.verdict !== 'cannot_tell' && places.length === 0) return 'no_answer'
  try {
    return await env.db.withOrg(
      job.orgId,
      async (tx) => {
        await tx.named('specs.comment_checks.hold_one')`select id from spec_comment_threads where org_id = ${tx.orgId} and id = ${threadId} for no key update`
        const [thread] = await askedThreads(tx, { id: job.id, result: { threads: [threadId] } })
        if (!thread) return 'gone'
        if (!(await mayAllOpen(tx, await partReaders(tx, thread.projectId, thread.documentId), thread, places))) return 'not_for_all'
        const offered = await offeredBy(tx, thread, one)
        await insertReply(env.comments, tx, actor, threadId, { body: answer.why, mentions: [], check: { verdict: answer.verdict, read: places, mightKnow, offered } })
        await writeProblem(tx, [threadId], job.id, null)
        return 'answered'
      },
      { userId: actor.userId, name: 'specs.comment_checks.answer' },
    )
  } catch (err) {
    if (err instanceof ApiError && err.code === 'personal_data_refused') return 'personal_data'
    if (err instanceof ApiError && err.code === 'limit_reached') return 'full'
    // the thread or its document was deleted in this moment
    if (err instanceof ApiError && err.code === 'not_found') return 'gone'
    throw err
  }
}

export function commentChecksKind(envOf: () => CommentChecksEnv): AgentJobKind {
  return {
    kind: COMMENT_CHECKS_KIND,
    automatable: false,
    // TRC-9: everybody of the project reads the answers
    openFilesOnly: true,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'workItemIds', 'sources'])
      if (!input.commentChecks || !input.documentId) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.comment', { projectId: input.projectId })
      const [doc] = await tx.named('specs.comment_checks.document')<{ id: string; specId: string | null; revision: number }>`
        select id, spec_id as "specId", revision::float8 as revision from spec_documents where org_id = ${tx.orgId} and id = ${input.documentId} and project_id = ${input.projectId} and deleted_at is null`
      if (!doc) throw invalidTarget('document_not_in_project', 'documentId is not a document of this project.')
      const threads = input.commentChecks.slice(0, COMMENT_CHECKS_MAX)
      // it writes nothing into the document, so it is none of its jobs: a draft that runs does not stop a question, nor the other way round
      return { specId: doc.specId, documentId: null, target: null, baseVersions: [{ documentId: doc.id, revision: doc.revision }], result: { kind: COMMENT_CHECKS_KIND, documentId: doc.id, threads, counts: { comments: threads.length } } }
    },

    async buildRequest(tx, job, ctx) {
      const env = envOf()
      const { requestedBy, projectId } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      const threads = await askedThreads(tx, job)
      const documentId = threads[0]?.documentId
      if (!documentId) throw new AgentJobTargetGone('no_open_comment')
      const [doc] = await tx.named('specs.comment_checks.text')<{ title: string; markdown: string }>`
        select left(case when s.id is null then d.title else s.title || ': ' || d.title end, 400) as title, d.markdown from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
        where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null and s.deleted_at is null`
      if (!doc) throw new AgentJobTargetGone('document_deleted')
      const found = await saidIn(tx, threads.map((t) => t.id))
      const said = new Map(threads.map((t) => [t.id, found.get(t.id) ?? []]))
      const files = await attachmentsOfComments(tx, [...said.values()].flatMap((rows) => rows.map((row) => row.id)))
      const readers = await partReaders(tx, projectId, documentId)
      const places = await placesOf(tx, requestedBy, threads)
      const people = await whoMightKnow(tx, { projectId, documentId, requestedBy }, said)
      const repositories = ctx.repositoryAvailable ? readingSplit(await connectedRepositories(tx, projectId)).main.map((r) => r.fullName) : []
      const { language } = await projectWritingStandard(tx, projectId)
      const context: ChecksContext = { documentId, asked: [], people, repositories }
      const comments = threads.map((t): Omit<CheckedComment, 'passage' | 'gone'> => {
        const place = places.get(t.id)
        const onlyHere = isReadByOthers(readers, t)
        const isHere = t.other?.type === 'document' && t.other.documentId === documentId
        return {
          kind: t.kind,
          said: said.get(t.id)!.map((row) => ({
            by: writtenByAgent(row) ? 'the agent' : (row.by ?? 'somebody'),
            text: row.body.replace(COMMENT_MENTION, '@$1'),
            attached: (files.get(row.id) ?? []).map((file) => file.name),
          })),
          offer: t.offer && { change: t.offer.change, text: t.offer.text },
          other: place?.readable && (!onlyHere || isHere) ? { name: place.name, words: place.quote } : null,
          onlyHere,
        }
      })
      return {
        prompt: '',
        context,
        ...(repositories.length === 0 ? { noFiles: true } : {}),
        ...(ctx.specsTools ? { specsTools: true } : {}),
        // the text as people see it now, which is read outside of the transaction
        async prepare() {
          const placed = threads.flatMap((t) => (t.anchor.type === 'range' ? [{ id: t.id, anchor: t.anchor as unknown as SpecAnchor }] : []))
          const passages = await passagesNow(env.readLive, job.orgId, documentId, placed.map((t) => t.anchor))
          const now = new Map(placed.map((t, i) => [t.id, passages[i] ?? null]))
          context.asked = threads.map((t, i) => {
            const anchor = now.get(t.id) ?? null
            const comment = { ...comments[i]!, passage: anchor?.quote.exact ?? null, gone: t.anchor.type === 'range' && !anchor ? t.anchor.quote.exact : null }
            // an offer that was made for other words fits no more
            return { threadId: t.id, anchor, comment: anchor === (t.anchor as unknown as SpecAnchor) ? comment : { ...comment, offer: null } }
          })
          return buildCommentChecksPrompt({
            documentId,
            title: doc.title,
            markdown: doc.markdown,
            comments: context.asked.map((a) => a.comment),
            people: people.map(({ name, why }) => ({ name, why })),
            repositories,
            language: languageToWrite(doc.markdown, language),
            tools: ctx.specsTools ?? undefined,
          })
        },
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const { documentId, asked, people, repositories } = raw as ChecksContext
      const { orgId, projectId, requestedBy } = job
      if (!requestedBy) return { error: 'target_gone', detail: 'requester_deleted' }
      const answers = parseCommentChecksReply(result.reply, asked.map((a) => a.comment), people.length)
      if (!answers) return { error: 'no_verdict', detail: 'no_answers_block' }
      const about = { userId: requestedBy, name: 'specs.comment_checks.result' }
      const mayComment = await env.db.withOrg(orgId, async (tx) => orNull((jobs.checkSpecs ?? authorizeSpecs)(tx, { userId: requestedBy, source: 'person' }, 'document.comment', { projectId }).then(() => true)), about)
      if (!mayComment) {
        await env.db.withOrg(orgId, (tx) => writeProblem(tx, asked.map((a) => a.threadId), job.id, null), about)
        return { error: 'target_gone', detail: 'no_access' }
      }
      const actor: CommentActor = { userId: requestedBy, source: 'agent', sourceDetails: { agentRunId: job.id, ...(result.usage.model ? { model: result.usage.model.slice(0, 100) } : {}) } }
      const counts = { comments: asked.length, answered: 0, right: 0, not_right: 0, cannot_tell: 0 }
      const problems = new Map<CommentCheckProblem | null, string[]>()
      const noAnswer = (problem: CommentCheckProblem | null, threadId: string) => problems.set(problem, [...(problems.get(problem) ?? []), threadId])
      for (const [i, { threadId, anchor }] of asked.entries()) {
        const answer = answers.get(i + 1)
        if (!answer) {
          noAnswer('no_answer', threadId)
          continue
        }
        const places = await foundPlaces(env, { orgId, projectId, requestedBy }, answer.places, repositories)
        const fits = answer.change !== null && anchor !== null && (await stillFits(env.readLive, orgId, { documentId, anchor }))
        const mightKnow = answer.verdict === 'cannot_tell' ? (people[answer.person ?? 0]?.id ?? null) : null
        const became = await writeAnswer(env, job, actor, { threadId, answer, places, anchor, fits }, mightKnow)
        if (became === 'answered') {
          counts.answered++
          counts[answer.verdict]++
          env.comments.metrics.created.inc({ source: 'agent' })
        } else noAnswer(became === 'gone' ? null : became, threadId)
      }
      await env.db.withOrg(orgId, async (tx) => { for (const [problem, ids] of problems) await writeProblem(tx, ids, job.id, problem) }, about)
      await saveReport(jobs, job, (r) => ({ ...r, counts }))
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}
