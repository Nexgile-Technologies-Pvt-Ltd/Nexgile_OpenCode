/**
 * What becomes of the answers to a question (SCP-6).
 *
 * - **They say the same.** A person who may edit the documents suggests the requirement it makes, in words they can
 *   change first. It is a suggestion for a new requirement with these people as its source: nothing in the document
 *   changes until somebody accepts it.
 * - **They differ.** That is an open point (REG-1) with what each of them says, for whoever sent the questions. A choice
 *   or a number that differs makes it by itself once nobody is left to answer; whether two sentences mean the same a
 *   person says first. A question that came from an open point, or whose point still waits, gets a comment there.
 * - **Nobody knows.** An assumption (REG-4) somebody has to look into.
 * - **Settled.** There is nothing more to do, and a person says why.
 *
 * One outcome at a time for a question of a project. It remembers the answers it was made from, so that one that came
 * later is seen; a page that shows older answers is refused (409 `stale_revision`).
 */
import type { OrgTx } from '@nexgile/db'
import { ANSWERS_DIFFER, OPEN_POINT_LIMITS, REQUIREMENT_SOURCE_LIMITS, type MergedQuestion, type OpenPointSideBody, type SettleQuestionBody } from '@nexgile/platform-client'
import { proposeBlockSuggestion } from '@nexgile/spec-editor'
import { languageOfDocument, requirementBlocks, requirementPlace } from '@nexgile/spec-editor/requirement-place'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { allowedSpecsActions, documentActionsOf, findLiveProject, type SpecsProjectRef } from '../authz.ts'
import { dayOf } from '../guests/store.ts'
import { commentPoint, createPoint, OpenPointExists, openPointsOn, requireOpenPoints, type CreatePointInput, type PlacedLink } from '../open-points/service.ts'
import { checkSourceTarget, type CheckedSource } from '../requirement-sources.ts'
import type { SpecsChangeActor } from '../store.ts'
import { createWrittenSuggestion } from '../suggestions.ts'
import { projectWritingStandard } from '../templates.ts'
import type { QuestionSetsEnv } from './env.ts'
import { mergedJson, readMerged, type AnswerRow, type Merged } from './merge.ts'
import { answerWords } from './same.ts'
import { projectOf } from './sets.ts'

const P = OPEN_POINT_LIMITS
/** A suggestion that is being written holds its place this long. */
const WRITING_MS = 60_000

const lockQuestion = (tx: OrgTx, projectId: string, key: string) => tx.named('specs.question_answers.lock')`select pg_advisory_xact_lock(hashtextextended(${`question_outcome:${projectId}:${key}`}, 0))`

async function oneMerged(tx: OrgTx, projectId: string, key: string, now: Date): Promise<Merged | null> {
  return (await readMerged(tx, projectId, { keys: [key] }, now)).items[0] ?? null
}

const cut = (text: string, max: number) => (Array.from(text).length <= max ? text : `${Array.from(text).slice(0, max - 1).join('')}…`)

/** Who said it: `Ada Byron (Dispatch)`, `dana@client.test (Sales)`. `named` false: the role alone. */
function whoSaid(r: Pick<AnswerRow, 'personName' | 'email' | 'forRole'>, named: boolean): string {
  const name = named ? (r.personName?.trim() || r.email || 'Someone who has left') : null
  return name === null ? (r.forRole ?? 'A person who was asked') : r.forRole ? `${name} (${r.forRole})` : name
}
const list = (rows: readonly AnswerRow[], named: boolean) => [...new Set(rows.map((r) => whoSaid(r, named)))].join(', ')
const words = (r: AnswerRow) => answerWords(r, r)

/** The answers in the groups that say the same, the largest first. */
function groupsOf(m: Merged): AnswerRow[][] {
  const by = new Map<string, AnswerRow[]>()
  for (const r of m.given) by.set(r.valueKey!, [...(by.get(r.valueKey!) ?? []), r])
  return [...by.values()].sort((a, b) => b.length - a.length)
}

/** Who said what, one line for each answer, with the notes beside them. */
function saidLines(m: Merged, named: boolean): string {
  const lines = groupsOf(m).map((g) => `${list(g, named)}: ${cut(words(g[0]!), 600)}`)
  const notes = m.given.filter((r) => r.note).map((r) => `Note of ${whoSaid(r, named)}: ${cut(r.note!, 400)}`)
  const unknown = m.rows.filter((r) => r.state === 'unknown')
  return cut([...lines, ...(unknown.length > 0 ? [`${list(unknown, named)}: does not know.`] : []), ...notes].join('\n'), P.noteChars)
}

const side = (statement: string): OpenPointSideBody => ({ target: { kind: 'statement', statement: cut(statement, REQUIREMENT_SOURCE_LIMITS.quoteChars) } })

/** The sides of a point: each a whole sentence, so that the one that is chosen reads as the decision. More answers than a point has sides are in its note. */
const sidesOf = (m: Merged) => groupsOf(m).slice(0, P.sidesMax).map((g) => side(`${m.rows[0]!.text} ${words(g[0]!)}`))

// ---- outcomes ----

interface NewOutcome {
  kind: 'requirement' | 'open_point' | 'settled'
  documentId?: string | null
  openPointId?: string | null
  note?: string | null
  /** Null: made because the answers differ. */
  by: SpecsChangeActor | null
}

async function recordSettled(tx: OrgTx, env: QuestionSetsEnv, projectId: string, m: Merged, outcome: NewOutcome['kind'], by: SpecsChangeActor | null): Promise<void> {
  await recordSpecsEvent(tx, env.events, {
    projectId,
    verb: 'specs.question.settled',
    objectType: 'question_set',
    objectId: m.rows[0]!.setId,
    ...(by ? { ...eventActor(by), meta: by.meta } : { source: 'system', actorUserId: null }),
    data: { project_id: projectId, outcome, answers: m.given.length, by_itself: by === null },
  })
}

async function writeOutcome(tx: OrgTx, env: QuestionSetsEnv, projectId: string, m: Merged, o: NewOutcome, now: Date): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.question_answers.outcome')`
    insert into question_outcomes (id, org_id, project_id, same_key, kind, answers_key, document_id, open_point_id, note, created_by, created_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${m.key}, ${o.kind}, ${m.answersKey}, ${o.documentId ?? null}::uuid, ${o.openPointId ?? null}::uuid, ${o.note ?? null}, ${o.by?.userId ?? null}, ${now})`
  // a suggestion that is still being written is none yet
  if (o.kind !== 'requirement') await recordSettled(tx, env, projectId, m, o.kind, o.by)
  return id
}

// ---- open points ----

const isRefused = (err: unknown, code: string) => err instanceof ApiError && err.code === code
const pointWaits = (state: string | null) => state === 'open' || state === 'proposed'

/** The point that these answers belong to: the one made from them before, or the one the question came from, while it waits. */
async function waitingPoint(tx: OrgTx, m: Merged): Promise<{ id: string; number: number } | null> {
  if (m.outcome?.openPointId && pointWaits(m.outcome.openPointState)) return { id: m.outcome.openPointId, number: m.outcome.openPoint! }
  const from = m.rows.find((r) => r.openPointId !== null)
  if (!from) return null
  const [point] = await tx.named('specs.question_answers.point')<{ state: string }>`select state from open_points where org_id = ${tx.orgId} and id = ${from.openPointId}`
  return point && pointWaits(point.state) ? { id: from.openPointId!, number: from.openPoint! } : null
}

/** Makes the point of a question, or adds what was said to the one that waits. Answers its id. */
async function writePoint(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, project: SpecsProjectRef, m: Merged, named: boolean): Promise<string> {
  const reader = { userId: actor.userId }
  const question = m.rows[0]!.text
  const said = saidLines(m, named)
  const nobody = m.given.length === 0
  const comment = (number: number) => commentPoint(tx, env.openPoints, reader, actor, project.id, number, cut(nobody ? `Nobody who was asked knows: ${question}` : `${question}\n${said}`, P.commentChars))
  const there = await waitingPoint(tx, m)
  if (there) {
    await comment(there.number)
    return there.id
  }
  const sender = m.rows.map((r) => r.sentBy).find((id) => id !== null) ?? null
  const ownerId = sender && (await allowedSpecsActions(tx, { userId: sender }, project)).role ? sender : null
  const document = m.rows.find((r) => r.documentId !== null)
  const links: PlacedLink[] = document ? [{ documentId: document.documentId! }] : []
  const body: CreatePointInput['body'] = nobody
    ? { kind: 'assumption', title: cut(question, P.titleChars), sides: [], ...(said ? { note: said } : {}), ownerId }
    : { kind: 'contradiction', title: cut(`${ANSWERS_DIFFER} ${question}`, P.titleChars), sides: sidesOf(m), note: said, ownerId, evenIfThere: true }
  try {
    return (await createPoint(tx, env.openPoints, reader, actor, project, { body, links, state: 'open' })).id
  } catch (err) {
    // the same question is an assumption of the project already
    if (!(err instanceof OpenPointExists)) throw err
    const [point] = await tx.named('specs.question_answers.point_there')<{ id: string }>`select id from open_points where org_id = ${tx.orgId} and project_id = ${project.id} and number = ${err.point.number}`
    if (pointWaits(err.point.state)) await comment(err.point.number)
    return point!.id
  }
}

/** With names, or with the roles alone where the organisation refuses the personal data in them (DSI-6). */
async function withNames<T>(run: (named: boolean) => Promise<T>): Promise<T> {
  try {
    return await run(true)
  } catch (err) {
    if (!isRefused(err, 'personal_data_refused')) throw err
    return run(false)
  }
}

/** In whose name a point is made by itself: who sent the questions, while they may work in the project. */
async function senderOf(tx: OrgTx, project: SpecsProjectRef, m: Merged): Promise<SpecsChangeActor | null> {
  for (const userId of new Set(m.rows.flatMap((r) => [r.sentBy, r.createdBy]))) {
    if (userId && (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('document.edit')) return { userId, source: 'person' }
  }
  return null
}

/**
 * The open points of answers that differ, after the last of them: each in a transaction of its own, so that an answer
 * stays when there can be no point. Nothing where a person said what becomes of it, while open points are off, or when
 * the project has as many as it may: the question then waits for a person.
 */
export async function raiseDifferences(env: QuestionSetsEnv, orgId: string, projectId: string, keys: readonly string[]): Promise<number> {
  let made = 0
  for (const key of keys) {
    try {
      const raised = await withNames((named) =>
        env.db.withOrg(
          orgId,
          async (tx) => {
            const now = new Date(env.now())
            await lockQuestion(tx, projectId, key)
            const m = await oneMerged(tx, projectId, key, now)
            if (!m || m.verdict !== 'differ' || m.outcome?.answersKey === m.answersKey) return false
            if (m.outcome && !(m.outcome.kind === 'open_point' && pointWaits(m.outcome.openPointState))) return false
            const project = await findLiveProject(tx, projectId)
            const sender = project ? await senderOf(tx, project, m) : null
            if (!project || !sender || !openPointsOn(env.openPoints, orgId, sender.userId)) return false
            const openPointId = await writePoint(tx, env, sender, project, m, named)
            await writeOutcome(tx, env, projectId, m, { kind: 'open_point', openPointId, by: null }, now)
            return true
          },
          { name: 'specs.question_answers.raise' },
        ),
      )
      if (raised) made++
    } catch (err) {
      if (!(err instanceof ApiError) || !['limit_reached', 'personal_data_refused', 'feature_disabled', 'forbidden'].includes(err.code)) throw err
    }
  }
  return made
}

/** The questions of a set, for what follows once it is closed. */
export const keysOfSet = async (tx: OrgTx, setId: string): Promise<string[]> =>
  (await tx.named('specs.question_answers.keys_of_set')<{ key: string }>`select same_key as key from question_set_questions where org_id = ${tx.orgId} and set_id = ${setId} order by position`).map((r) => r.key)

// ---- a person settles ----

const refused = (reason: 'nothing_said' | 'nothing_differs' | 'being_written', message: string) => new ApiError('conflict', message, { details: { reason } })

/** The source of a requirement that answers make: who said it and when, and what they were asked. */
async function sourceOf(tx: OrgTx, actor: SpecsChangeActor, projectId: string, m: Merged, now: Date, named: boolean): Promise<CheckedSource> {
  const last = m.given.reduce((at, r) => Math.max(at, r.at!.getTime()), 0) || now.getTime()
  const said = groupsOf(m).map((g) => `${words(g[0]!)} (${list(g, named)})`).join('; ')
  const statement = cut(`Answers to "${m.rows[0]!.text}", ${dayOf(last)}: ${said}`, REQUIREMENT_SOURCE_LIMITS.quoteChars)
  return checkSourceTarget(tx, { userId: actor.userId }, projectId, { kind: 'statement', statement })
}

/** What a person says becomes of the answers to a question. */
export async function settleQuestion(env: QuestionSetsEnv, principal: Principal, actor: SpecsChangeActor, orgId: string, projectId: string, body: SettleQuestionBody): Promise<MergedQuestion> {
  const { key, outcome } = body
  const run = { userId: actor.userId, name: 'specs.question_answers.settle' }
  const now = () => new Date(env.now())
  /** The question as the person saw it, for them alone. */
  const locked = async (tx: OrgTx): Promise<{ project: SpecsProjectRef; m: Merged }> => {
    const project = await projectOf(tx, projectId)
    await lockQuestion(tx, projectId, key)
    const m = await oneMerged(tx, projectId, key, now())
    if (!m) throw new ApiError('not_found')
    if (m.answersKey !== body.answersKey) throw new ApiError('stale_revision', 'Somebody answered this question since you opened the page. Read the answers again.', { details: { current: mergedJson(m) } })
    return { project, m }
  }
  const answer = () => env.db.withOrg(orgId, async (tx) => mergedJson((await oneMerged(tx, projectId, key, now()))!), run)

  if (outcome.kind === 'settled') {
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const { m } = await locked(tx)
        if (m.outcome?.kind === 'settled' && m.outcome.answersKey === m.answersKey && m.outcome.note === outcome.note) return
        await writeOutcome(tx, env, projectId, m, { kind: 'settled', note: outcome.note, by: actor }, now())
      },
      run,
    )
    return answer()
  }

  if (outcome.kind === 'open_point') {
    await withNames((named) =>
      env.db.withOrg(
        orgId,
        async (tx) => {
          const { project, m } = await locked(tx)
          requireOpenPoints(env.openPoints, orgId, actor.userId)
          // pressed twice
          if (m.outcome?.kind === 'open_point' && m.outcome.answersKey === m.answersKey && pointWaits(m.outcome.openPointState)) return
          if (m.verdict === 'same' || (m.verdict === 'waiting' && groupsOf(m).length < 2)) throw refused('nothing_differs', 'The answers do not contradict each other.')
          const openPointId = await writePoint(tx, env, actor, project, m, named)
          await writeOutcome(tx, env, projectId, m, { kind: 'open_point', openPointId, by: actor }, now())
        },
        run,
      ),
    )
    return answer()
  }

  const { documentId } = outcome
  const claim = await withNames((named) =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const { m } = await locked(tx)
        const [document] = await tx.named('specs.question_answers.document')`select 1 from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${documentId} and kind = 'requirements' and deleted_at is null`
        const access = document ? await documentActionsOf(tx, principal, documentId) : null
        if (!access) throw new ApiError('not_found')
        if (!access.actions.has('specs.document.suggest')) throw new ApiError('forbidden')
        if (m.given.length === 0) throw refused('nothing_said', 'Nobody answered this question: there is nothing to make a requirement of.')
        const before = m.outcome
        // pressed twice: the suggestion of the same answers is there, or being written
        if (before?.kind === 'requirement' && before.answersKey === m.answersKey) {
          if (before.suggestionStatus === 'pending' || before.suggestionStatus === 'accepted') return null
          if (before.suggestionId === null && now().getTime() - before.at.getTime() < WRITING_MS) throw refused('being_written', 'The suggestion is being written. Look again in a moment.')
        }
        const source = await sourceOf(tx, actor, projectId, m, now(), named)
        const standard = await projectWritingStandard(tx, projectId)
        return { standard, id: await writeOutcome(tx, env, projectId, m, { kind: 'requirement', documentId, by: actor }, now()), source, m }
      },
      run,
    ),
  )
  if (claim === null) return answer()
  const unclaim = () => env.db.withOrg(orgId, (tx) => tx.named('specs.question_answers.unclaim')`delete from question_outcomes where org_id = ${tx.orgId} and id = ${claim.id} and suggestion_id is null`, run)
  try {
    // where it goes, and so its ID, is known once it is written into the text as it is now
    const sources: Array<{ anchor: string; checked: CheckedSource }> = []
    const made = await createWrittenSuggestion(env.suggestions, actor, orgId, documentId, {
      sources: { items: sources, strict: false },
      write: () => (tr, id) => {
        const language = languageOfDocument(tr.doc, claim.standard.language)
        const place = requirementPlace(tr.doc, claim.standard.requirementIds, language)
        proposeBlockSuggestion(tr, { id, from: place.insertAt, to: place.insertAt, blocks: requirementBlocks(tr.doc.type.schema, place, language, { title: outcome.title, criteria: [outcome.text] }) })
        sources.push({ anchor: place.id, checked: claim.source })
        return true
      },
    })
    if ('skipped' in made) throw new ApiError('conflict', 'The requirement could not be written into this document.', { details: { reason: 'not_written' } })
    await env.db.withOrg(
      orgId,
      async (tx) => {
        await tx.named('specs.question_answers.suggestion')`update question_outcomes set suggestion_id = ${made.row.id} where org_id = ${tx.orgId} and id = ${claim.id}`
        await recordSettled(tx, env, projectId, claim.m, 'requirement', actor)
      },
      run,
    )
  } catch (err) {
    await unclaim()
    throw err
  }
  return answer()
}
