/**
 * SOU-3: the new value goes into the places that a person ticked, and back again (docs/specs/value-changes.md). The job
 * `specs.value_changes.put` writes as that person, with their rights at that moment, one page, test case, work item or term after the other.
 *
 * - A **page** gets it in its sentence (document.ts); for who may only suggest, and for a rule that is gone, it waits there as a suggestion.
 *   Who may do neither leaves a **flag**: a comment that says what the page contradicts, for somebody who may.
 * - A **test case**, a **work item**, a **term** and the **name** of a page are changed as that person would change them by hand; an open
 *   **comment** gets an answer.
 * - Only what still says what was found is written. What somebody changed since, a page that is approved, words on which a suggestion waits:
 *   the place says why it was left. Going back leaves alone what somebody wrote since.
 *
 * Every step can be done twice: a place that has the new value already is only marked so. A job that is cut off goes on with what is left; one
 * that cannot go on gives the rest back to the panel. Logs hold ids, codes and counts.
 */
import { asReader, createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { ValuePlaceReason } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { addTestCaseComment, updateTestCase } from '../../testing/service.ts'
import { readCase } from '../../testing/store.ts'
import { documentActions } from '../authz.ts'
import { applyServerChange, readLiveDocument, ServerChangeStoredError } from '../collab/index.ts'
import { createThread, deleteComment, replyToThread, resolveAnsweredThread } from '../comments.ts'
import { updateProjectDoc } from '../project-docs.ts'
import { updateSpec, type SpecsChangeActor } from '../store.ts'
import { createWrittenSuggestion, decideSuggestion } from '../suggestions.ts'
import { updateTerm } from '../terms.ts'
import { readItem } from '../work-items/records.ts'
import { addComment, updateWorkItem } from '../work-items/service.ts'
import { placeInLive, suggestPlace, writeInText, writePlacesIn, type PlacesWritten } from './document.ts'
import type { ValueChangesEnv } from './env.ts'
import { said } from './events.ts'
import { isForPeople, nowOf, readChange, readPlaces, writeChange, writePlaces, type ChangeRow, type PlaceRow, type SavedPart } from './store.ts'

export const VALUE_CHANGES_PUT_JOB = 'specs.value_changes.put'
/** One job writes for this long and then lets others work. */
const WORKS_FOR_MS = 20_000
const ATTEMPTS = 6

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the writing of a changed value is queued in the transaction of the change only')
    },
  }),
)
export async function queuePut(tx: OrgTx, changeId: string): Promise<void> {
  await IN_TX.enqueue({ kind: VALUE_CHANGES_PUT_JOB, payload: { changeId }, maxAttempts: ATTEMPTS }, tx)
}

interface Writing {
  orgId: string
  change: ChangeRow
  userId: string
  back: boolean
  /** All places of the change, for those with the same words beside them. */
  all: readonly PlaceRow[]
}
const actorOf = (w: Pick<Writing, 'userId'>) => ({ userId: w.userId, source: 'person' }) satisfies SpecsChangeActor

/** It says the new value (or the old one again). */
const isDone = (p: PlaceRow, w: Pick<Writing, 'back'>, parts: SavedPart | null = null): PlaceRow => ({ ...p, state: w.back ? 'open' : 'changed', wanted: null, reason: null, parts: w.back ? null : parts, suggestionId: null })
/** It stays as it is, and the panel says why. */
const isLeft = (p: PlaceRow, w: Pick<Writing, 'back'>, reason: ValuePlaceReason): PlaceRow => ({ ...p, ...(w.back ? { state: 'kept' as const } : {}), wanted: null, reason })

/** What the words of a place are now, and what they shall be. */
const wayOf = (p: PlaceRow, w: Pick<Writing, 'back'>) => (w.back ? { mark: p.parts?.mark ?? { ...p.mark, written: p.nowText ?? '' }, right: p.written } : { mark: p.mark, right: p.nowText ?? '' })
/** Which of the places with the same words beside them it is, now that others of them were written. */
function markOf(p: PlaceRow, w: Writing) {
  const { mark, right } = wayOf(p, w)
  if (w.back) return { mark, right }
  const same = (q: PlaceRow) => q.id !== p.id && q.documentId === p.documentId && q.foundOn === p.foundOn && q.objectId === p.objectId && q.field === p.field && q.mark.written === mark.written && q.mark.before === mark.before && q.mark.after === mark.after
  const written = w.all.filter((q) => same(q) && q.mark.nth < mark.nth && q.state === 'changed').length
  return { mark: { ...mark, nth: Math.max(0, mark.nth - written) }, right }
}

const DESIGNS: ReadonlySet<string> = new Set(['design', 'system_design'])
const isPending = (p: PlaceRow, back: boolean): boolean => (back ? p.state === 'changed' || p.state === 'suggested' || p.state === 'flagged' : p.wanted !== null)

export async function putChange(env: ValueChangesEnv, orgId: string, changeId: string): Promise<void> {
  const until = performance.now() + WORKS_FOR_MS
  for (;;) {
    const next = await env.whole(orgId, 'specs.value_changes.put_next', (tx) => takeNext(env, tx, changeId))
    if (!next) return
    const { writing, places } = next
    // as this person in everything, also when they have a role on a part of the project only
    await keep(env, writing, await asReader({ userId: writing.userId, areas: true }, () => writeTogether(env, writing, places)))
    if (performance.now() < until) continue
    await env.whole(orgId, 'specs.value_changes.put_again', (tx) => queuePut(tx, changeId))
    return
  }
}

/** The next page or object with all its places; a suggestion, a flag and everything that is no text of a page goes on its own. Null: it is done. */
async function takeNext(env: ValueChangesEnv, tx: OrgTx, changeId: string): Promise<{ writing: Writing; places: PlaceRow[] } | null> {
  const change = await readChange(tx, changeId, { lock: true })
  if (!change || (change.state !== 'changing' && change.state !== 'going_back')) return null
  const back = change.state === 'going_back'
  const userId = back ? change.backBy : change.putBy
  const all = await readPlaces(tx, changeId)
  const pending = all.filter((p) => isPending(p, back))
  // the account is gone, or the feature was turned off: the panel has the rest again
  const error = userId === null ? 'no_person' : !back && !env.flagEnabled({ orgId: tx.orgId, userId }) ? 'feature_disabled' : null
  // what a design is made for is written before it, or the design would be older than its requirements
  const first = pending.find((p) => p.foundOn !== 'page' || !DESIGNS.has(p.pageKind ?? '')) ?? pending[0]
  if (first === undefined || error !== null) {
    await endWriting(env, tx, change, all, error)
    return null
  }
  const isText = first.wanted !== 'flag' && first.foundOn !== 'comment' && (first.state === 'changed' || !back)
  const isWithIt = (p: PlaceRow) => p.foundOn === first.foundOn && p.objectId === first.objectId && p.documentId === first.documentId && p.specId === first.specId && p.wanted === first.wanted && (p.state === 'changed' || !back)
  const together = isText ? pending.filter(isWithIt) : [first]
  return { writing: { orgId: tx.orgId, change, userId: userId!, back, all }, places: together }
}

/** A place that a person can still do something about. */
const isOpen = (p: PlaceRow): boolean => p.state === 'open' && isForPeople(p) && p.means !== 'other'

/** What a change is, by its places: open while one of them waits for a person. `hasItem`: the lines of code are somebody's work. */
export function statusOf(places: readonly PlaceRow[], { hasItem }: { hasItem: boolean }): 'open' | 'changed' | 'flagged' | 'over' {
  const has = (is: (p: PlaceRow) => boolean) => places.some(is)
  if (has((p) => isOpen(p) && isWritable(p))) return 'open'
  if (has((p) => p.state === 'changed' || p.state === 'suggested')) return 'changed'
  if (has((p) => p.state === 'flagged')) return 'flagged'
  if (has((p) => isOpen(p) && !(hasItem && p.foundOn === 'code'))) return 'open'
  return hasItem || has((p) => p.state === 'left') ? 'flagged' : 'over'
}

/** All of it is written, or no more can be: what is left is in the panel again. */
export async function endWriting(env: ValueChangesEnv, tx: OrgTx, change: ChangeRow, all: readonly PlaceRow[], error: string | null): Promise<void> {
  const at = await nowOf(tx)
  const back = change.state === 'going_back'
  const left = all.filter((p) => isPending(p, back))
  // what was left where no comment can be is a question again when the flags go
  const places = all.map((p): PlaceRow => (back ? (p.state === 'left' && left.length === 0 ? { ...p, state: 'open', reason: null } : p) : { ...p, wanted: null }))
  await writePlaces(tx, places.filter((p, i) => p.state !== all[i]!.state || p.wanted !== all[i]!.wanted), at)
  const n = (state: PlaceRow['state']) => places.filter((p) => p.state === state).length
  const [changed, suggested, flagged] = [n('changed'), n('suggested'), n('flagged')]
  const now = statusOf(places, { hasItem: change.itemId !== null })
  const state: ChangeRow['state'] = back && left.length === 0 ? 'back' : now === 'over' ? 'changed' : now
  await writeChange(tx, { ...change, state, error, ...(back ? { backAt: at } : { putAt: at }) }, at)
  await said(tx, env.events, null, change, back ? 'back' : changed + suggested > 0 ? 'changed' : 'flagged', { changed, suggested, flagged, left: places.filter(isOpen).length })
  env.logger.info('Changed value: the places are written', { event: 'specs.value_changes.written', change_id: change.id, back, changed, suggested, flagged, left: left.length, kept: n('kept'), ...(error ? { error } : {}) })
}
const WRITTEN_ON: ReadonlySet<PlaceRow['foundOn']> = new Set(['page', 'title', 'test', 'item', 'term', 'comment'])
/** Whether a program can write it: the data of a test, a drawing and code are made anew by whoever makes them. */
export const isWritable = (p: Pick<PlaceRow, 'foundOn' | 'nowText' | 'stays'>): boolean => WRITTEN_ON.has(p.foundOn) && p.nowText !== null && p.stays === null
/** Whether a comment can be left there. */
export const isFlaggable = (p: Pick<PlaceRow, 'foundOn' | 'documentId' | 'stays'>): boolean => isForPeople(p) && ((p.documentId !== null && (p.foundOn === 'page' || p.foundOn === 'title')) || p.foundOn === 'test' || p.foundOn === 'item')

/** Keeps what became of places, with the row of their change held. What another job wrote of one meanwhile holds. */
async function keep(env: ValueChangesEnv, w: Writing, places: readonly PlaceRow[]): Promise<void> {
  await env.whole(w.orgId, 'specs.value_changes.keep_written', async (tx) => {
    await readChange(tx, w.change.id, { lock: true })
    const now = new Map((await readPlaces(tx, w.change.id)).map((p) => [p.id, p]))
    await writePlaces(tx, places.filter((p) => isPending(now.get(p.id) ?? p, w.back)), await nowOf(tx))
  })
}

async function writeTogether(env: ValueChangesEnv, w: Writing, places: readonly PlaceRow[]): Promise<PlaceRow[]> {
  const first = places[0]!
  if (!w.back && first.wanted === 'flag') return [await flag(env, w, first)]
  if (w.back && first.state === 'suggested') return [await withdrawn(env, w, first)]
  if (w.back && first.state === 'flagged') return [await unflagged(env, w, first)]
  if (!w.back && !isWritable(first)) return places.map((p) => isLeft(p, w, 'refused'))
  try {
    switch (first.foundOn) {
      case 'page':
        return await writePage(env, w, first.documentId!, places)
      case 'title':
        return await writeTitle(env, w, places)
      case 'test':
        return await writeTest(env, w, places)
      case 'item':
        return await writeItem(env, w, places)
      case 'term':
        return await writeTerm(env, w, places)
      default:
        return [await answerComment(env, w, first)]
    }
  } catch (err) {
    if (!(err instanceof ApiError) || err.code === 'unavailable') throw err
    if (err.code === 'forbidden') return noRight(env, w, places)
    if (places.length > 1 && first.foundOn !== 'page') return (await Promise.all(places.map((p) => writeTogether(env, w, [p])))).flat()
    const reason: ValuePlaceReason = err.code === 'not_found' ? 'gone' : err.code === 'document_locked' || err.code === 'phase_approved' ? 'approved' : 'refused'
    return places.map((p) => isLeft(p, w, reason))
  }
}

const asPerson = <T>(env: ValueChangesEnv, w: Writing, name: string, fn: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(w.orgId, fn, { userId: w.userId, name: `specs.value_changes.${name}` })

/** Who may not change it says so to somebody who may. */
async function noRight(env: ValueChangesEnv, w: Writing, places: readonly PlaceRow[]): Promise<PlaceRow[]> {
  if (w.back) return places.map((p) => isLeft(p, w, 'no_right'))
  const out: PlaceRow[] = []
  for (const p of places) out.push(await flag(env, w, p, 'no_right'))
  return out
}

// ---- pages ----

class PageIsClosed extends Error {
  constructor(readonly reason: ValuePlaceReason) {
    super('the page cannot be changed now')
  }
}
/** Why nobody may write into a page now; null when they may. */
async function closed(tx: OrgTx, documentId: string): Promise<ValuePlaceReason | null> {
  const [doc] = await tx.named('specs.value_changes.page_state')<{ isApproved: boolean; isFinished: boolean }>`
    select d.lock = 'approved' as "isApproved", coalesce(s.finished_at is not null, false) as "isFinished" from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null and d.retired_at is null and s.deleted_at is null`
  return !doc ? 'gone' : doc.isFinished ? 'finished' : doc.isApproved ? 'approved' : null
}

async function writePage(env: ValueChangesEnv, w: Writing, documentId: string, places: readonly PlaceRow[]): Promise<PlaceRow[]> {
  const { why, may } = await asPerson(env, w, 'page', async (tx) => ({ why: await closed(tx, documentId), may: await documentActions(tx, { userId: w.userId }, documentId) }))
  if (why) return places.map((p) => isLeft(p, w, why))
  if (!may.includes('document.read')) return places.map((p) => isLeft(p, w, 'no_right'))
  // what a rule said that is gone is not taken out of a page without somebody who reads it there
  const suggests = !w.back && (w.change.kind === 'rule' || !may.includes('document.edit'))
  if (suggests && may.includes('document.suggest')) {
    const out: PlaceRow[] = []
    for (const p of places) {
      // no suggestion fits in a block of code
      const made = p.field === 'code' ? await flag(env, w, p, 'no_right') : await suggest(env, w, documentId, p)
      out.push(made)
      // each is a change of the page of its own: it is kept at once
      await keep(env, w, [made])
    }
    return out
  }
  if (!may.includes('document.edit')) return noRight(env, w, places)
  let written: PlacesWritten | null = null
  try {
    await (env.suggestions.applyServerChange ?? applyServerChange)(
      w.orgId,
      documentId,
      { kind: 'api', actorUserId: w.userId, ref: w.change.id },
      (live) => {
        written = writePlacesIn(live, places.map((p) => ({ id: p.id, ...markOf(p, w), saved: w.back ? (p.parts?.line ?? null) : null })))
      },
      {
        async precondition(tx) {
          const now = await closed(tx, documentId)
          if (now) throw new PageIsClosed(now)
        },
      },
    )
  } catch (err) {
    if (err instanceof PageIsClosed) return places.map((p) => isLeft(p, w, err.reason))
    // it is stored, and its copy as Markdown follows
    if (!(err instanceof ServerChangeStoredError)) throw err
  }
  const { done, refused } = written as unknown as PlacesWritten
  if (!w.back) await settleFlags(env, w, places.filter((p) => done.has(p.id)))
  return places.map((p) => {
    const parts = done.get(p.id)
    if (parts) return isDone(p, w, parts)
    const why = refused.get(p.id)
    return why === 'there' ? isDone(p, w, { mark: { ...p.mark, written: p.nowText! }, line: null }) : isLeft(p, w, why ?? 'changed_meanwhile')
  })
}

/** The new value as a suggestion, for somebody who may change the page. */
async function suggest(env: ValueChangesEnv, w: Writing, documentId: string, p: PlaceRow): Promise<PlaceRow> {
  // the suggestion has the place's own id: one that was written before the job was cut off is found again
  const suggested: PlaceRow = { ...p, state: 'suggested', wanted: null, reason: null, suggestionId: p.id }
  const known = await asPerson(env, w, 'suggestion', (tx) => tx.named('specs.value_changes.suggestion')<{ status: string }>`select status from spec_suggestions where org_id = ${tx.orgId} and id = ${p.id}`)
  if (known[0] && (known[0].status === 'pending' || known[0].status === 'accepted')) return suggested
  // one that was taken back or rejected keeps the id: the next one has another
  const id = known[0] ? Bun.randomUUIDv7() : p.id
  const { mark, right } = markOf(p, w)
  // an agent worded the sentences that tell a rule that was decided anew
  const isWorded = w.change.kind === 'rule' && w.change.now !== null
  const made = await createWrittenSuggestion(env.suggestions, { userId: w.userId, source: isWorded ? 'agent' : 'person' }, w.orgId, documentId, { id, write: suggestPlace(mark, right), ...(isWorded ? { note: decidedWords(w.change) } : {}) })
  return 'skipped' in made ? isLeft(p, w, made.skipped === 'changed' ? 'in_the_way' : 'changed_meanwhile') : { ...suggested, suggestionId: id }
}

/** A suggestion that nobody decided is taken away. One that somebody accepted is in the page: the old words come back as a change of it. */
async function withdrawn(env: ValueChangesEnv, w: Writing, p: PlaceRow): Promise<PlaceRow> {
  const [now] = await asPerson(env, w, 'suggestion', (tx) => tx.named('specs.value_changes.suggestion')<{ status: string }>`select status from spec_suggestions where org_id = ${tx.orgId} and id = ${p.suggestionId}`)
  if (now?.status === 'accepted') {
    // a sentence that went out of the page has no place any more
    if (!p.nowText) return isLeft(p, w, 'gone')
    return (await writePage(env, w, p.documentId!, [p]))[0]!
  }
  if (now?.status === 'pending') {
    try {
      await decideSuggestion(env.suggestions, { userId: w.userId, source: 'person' }, w.orgId, p.suggestionId!, 'reject')
    } catch (err) {
      if (!(err instanceof ApiError) || err.code === 'unavailable') throw err
      return isLeft(p, w, err.code === 'forbidden' ? 'no_right' : err.code === 'document_locked' ? 'approved' : 'changed_meanwhile')
    }
  }
  return isDone(p, w)
}

// ---- names, tests, work items, terms, comments ----

/** The places in the texts of an object: what becomes of each, and the texts that are other ones then. */
function writeTexts(w: Writing, places: readonly PlaceRow[], textOf: (field: string) => string | null | undefined): { rows: PlaceRow[]; texts: Map<string, string> } {
  const texts = new Map<string, string>()
  const rows = new Map<string, PlaceRow>()
  for (const [field, group] of Map.groupBy(places, (p) => p.field ?? '')) {
    const now = textOf(field)
    const written = now == null ? null : writeInText(now, group.map((p) => markOf(p, w)))
    if (written && written.text !== now) texts.set(field, written.text)
    group.forEach((p, i) => {
      const place = written?.places[i] ?? null
      rows.set(p.id, place === null ? isLeft(p, w, 'changed_meanwhile') : isDone(p, w, { mark: place === 'there' ? { ...p.mark, written: p.nowText! } : place.mark, line: null }))
    })
  }
  return { rows: places.map((p) => rows.get(p.id)!), texts }
}
const allLeft = (places: readonly PlaceRow[], w: Writing, reason: ValuePlaceReason) => places.map((p) => isLeft(p, w, reason))

async function writeTitle(env: ValueChangesEnv, w: Writing, places: readonly PlaceRow[]): Promise<PlaceRow[]> {
  const { specId, documentId } = places[0]!
  return asPerson(env, w, 'title', async (tx) => {
    const [row] = specId
      ? await tx.named('specs.value_changes.spec_title')<{ title: string }>`select title from specs where org_id = ${tx.orgId} and id = ${specId} and deleted_at is null`
      : await tx.named('specs.value_changes.page_title')<{ title: string }>`select title from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null and retired_at is null`
    if (!row) return allLeft(places, w, 'gone')
    const why = documentId ? await closed(tx, documentId) : null
    if (why && !(specId && why === 'gone')) return allLeft(places, w, why)
    await env.check(tx, actorOf(w), 'document.edit', { projectId: w.change.projectId })
    const { rows, texts } = writeTexts(w, places, () => row.title)
    for (const title of texts.values()) await (specId ? updateSpec(tx, env.specs, actorOf(w), specId, { title }) : updateProjectDoc(tx, env.specs, actorOf(w), documentId!, { title }))
    return rows
  })
}

async function writeTest(env: ValueChangesEnv, w: Writing, places: readonly PlaceRow[]): Promise<PlaceRow[]> {
  const id = places[0]!.objectId!
  return asPerson(env, w, 'test_case', async (tx) => {
    const row = await readCase(tx, id, { forUpdate: true })
    if (!row) return allLeft(places, w, 'gone')
    if (!env.testsOn({ orgId: w.orgId, userId: w.userId }) || !(await mayOnTests(tx, w.userId, w.change.projectId, 'tests.write'))) throw new ApiError('forbidden')
    const { rows, texts } = writeTexts(w, places, (field) => {
      const [part, n, side] = field.split('.')
      return part === 'steps' ? row.steps[Number(n)]?.[side as 'action' | 'expected'] : row[part as 'title' | 'description' | 'preconditions']
    })
    if (texts.size === 0) return rows
    const steps = row.steps.map((step, i) => ({ ...step, action: texts.get(`steps.${i}.action`) ?? step.action, expected: texts.get(`steps.${i}.expected`) ?? step.expected }))
    const whole = Object.fromEntries([...texts].filter(([field]) => !field.startsWith('steps.')))
    await updateTestCase(tx, env.tests, actorOf(w), row.id, { version: row.version, ...whole, ...([...texts.keys()].some((field) => field.startsWith('steps.')) ? { steps } : {}) })
    return rows
  })
}

async function writeItem(env: ValueChangesEnv, w: Writing, places: readonly PlaceRow[]): Promise<PlaceRow[]> {
  const id = places[0]!.objectId!
  return asPerson(env, w, 'work_item', async (tx) => {
    const row = await readItem(tx, id, { forUpdate: true })
    if (!row) return allLeft(places, w, 'gone')
    await env.check(tx, actorOf(w), 'workItem.write', { projectId: w.change.projectId })
    // work that is done said what was true then
    if (!w.back && (row.status === 'done' || row.status === 'canceled')) return allLeft(places, w, 'finished')
    const { rows, texts } = writeTexts(w, places, (field) => {
      const [part, n] = field.split('.')
      return part === 'acceptance' ? row.acceptance[Number(n)] : row[part as 'title' | 'purpose' | 'outOfScope']
    })
    if (texts.size === 0) return rows
    const { title, ...parts } = Object.fromEntries(texts) as { title?: string; purpose?: string; outOfScope?: string }
    const description = { purpose: parts.purpose ?? row.purpose, acceptance: row.acceptance.map((text, i) => texts.get(`acceptance.${i}`) ?? text), outOfScope: parts.outOfScope ?? row.outOfScope }
    await updateWorkItem(tx, env.items, actorOf(w), row.id, { version: row.version, ...(title === undefined ? {} : { title }), ...(texts.size > (title === undefined ? 0 : 1) ? { description } : {}) })
    return rows
  })
}

async function writeTerm(env: ValueChangesEnv, w: Writing, places: readonly PlaceRow[]): Promise<PlaceRow[]> {
  const id = places[0]!.objectId!
  return asPerson(env, w, 'term', async (tx) => {
    const [row] = await tx.named('specs.value_changes.term')<{ term: string; language: 'en' | 'de' | 'fr'; meaning: string; allowed: string[]; avoid: string[]; exceptions: string[]; codeName: string | null; state: 'proposed' | 'agreed'; ownerUserId: string | null; revision: number }>`
      select term, language, meaning, allowed, avoid, exceptions, code_name as "codeName", state, owner_user_id as "ownerUserId", revision from spec_terms
      where org_id = ${tx.orgId} and project_id = ${w.change.projectId} and id = ${id}`
    if (!row) return allLeft(places, w, 'gone')
    await env.check(tx, actorOf(w), 'document.edit', { projectId: w.change.projectId })
    const { rows, texts } = writeTexts(w, places, () => row.meaning)
    for (const meaning of texts.values()) await updateTerm(tx, env.specs, actorOf(w), w.change.projectId, id, { ...row, meaning })
    return rows
  })
}

const quoted = (words: string): string => `“${words.replace(/\s+/g, ' ').replace(/[`*_[\]<>]/g, '\\$&').slice(0, 300)}”`
/** What a comment says of the change: nobody has to look it up. */
function decidedWords({ kind, was, now }: Pick<ChangeRow, 'kind' | 'was' | 'now'>): string {
  if (kind !== 'rule') return `It is ${quoted(now!)} now, and no longer ${quoted(was)}.`
  if (now === null) return `The rule ${quoted(was)} was taken back.`
  return now === was ? `It was decided: ${quoted(now)}` : `A rule says something else now: ${quoted(now)} It said: ${quoted(was)}`
}

/** An open comment that quotes the old value gets an answer; going back takes the answer away. */
async function answerComment(env: ValueChangesEnv, w: Writing, p: PlaceRow): Promise<PlaceRow> {
  const actor = actorOf(w)
  if (w.back) {
    if (!p.flagId) return isLeft(p, w, 'gone')
    await deleteComment(env.comments, actor, w.orgId, p.flagId)
    return { ...isDone(p, w), flagId: null }
  }
  await asPerson(env, w, 'comment', async (tx) => {
    if (!(await documentActions(tx, { userId: w.userId }, p.documentId!)).includes('document.comment')) throw new ApiError('forbidden')
  })
  const body = decidedWords(w.change)
  // an answer that was written before the job was cut off is the answer
  const [there] = await asPerson(env, w, 'answer', (tx) => tx.named('specs.value_changes.answer')<{ id: string }>`
    select id from spec_comments where org_id = ${tx.orgId} and thread_id = ${p.objectId} and author_user_id = ${w.userId} and body = ${body} and deleted_at is null order by seq desc limit 1`)
  if (there) return { ...isDone(p, w), flagId: there.id }
  const thread = await replyToThread(env.comments, actor, w.orgId, p.objectId!, { body })
  return { ...isDone(p, w), flagId: thread.comments.at(-1)?.id ?? null }
}

// ---- flags ----

/** A comment on a test case or a work item; one that was written before the job was cut off is the one. */
async function commentOn(env: ValueChangesEnv, w: Writing, p: PlaceRow, body: string): Promise<string> {
  const isTest = p.foundOn === 'test'
  // the clock of the service and that of the database may differ by some seconds
  const since = new Date(((w.back ? w.change.backAt : w.change.putAt) ?? w.change.createdAt).getTime() - 60_000)
  return asPerson(env, w, 'comment_on', async (tx) => {
    if (isTest && !(env.testsOn({ orgId: w.orgId, userId: w.userId }) && (await mayOnTests(tx, w.userId, w.change.projectId, 'tests.comment')))) throw new ApiError('forbidden')
    if (!isTest) await env.check(tx, actorOf(w), 'document.comment', { projectId: w.change.projectId })
    const [there] = isTest
      ? await tx.named('specs.value_changes.test_comment')<{ id: string }>`select id from test_comments where org_id = ${tx.orgId} and target_type = 'test_case' and target_id = ${p.objectId} and author_user_id = ${w.userId} and body = ${body} and created_at >= ${since} limit 1`
      : await tx.named('specs.value_changes.item_comment')<{ id: string }>`select id from work_item_comments where org_id = ${tx.orgId} and item_id = ${p.objectId} and author_user_id = ${w.userId} and body = ${body} and created_at >= ${since} limit 1`
    if (there) return there.id
    return (isTest ? await addTestCaseComment(tx, env.tests, actorOf(w), p.objectId!, { body }) : await addComment(tx, env.items, actorOf(w), p.objectId!, { body })).id
  })
}

/** A comment that says what the place contradicts, with the new words to accept. `reason`: why it is one instead of the change that was asked for. */
async function flag(env: ValueChangesEnv, w: Writing, p: PlaceRow, reason: ValuePlaceReason | null = null): Promise<PlaceRow> {
  const actor = actorOf(w)
  if (!isFlaggable(p)) return reason ? isLeft(p, w, reason) : { ...p, state: 'left', wanted: null, reason: null }
  const flagged = (flagId: string): PlaceRow => ({ ...p, state: 'flagged', wanted: null, reason, flagId })
  const body = `This still says ${quoted(p.written)}. ${decidedWords(w.change)}`
  try {
    if (p.foundOn === 'test' || p.foundOn === 'item') return flagged(await commentOn(env, w, p, body))
    const documentId = p.documentId!
    await asPerson(env, w, 'flag', async (tx) => {
      if (!(await documentActions(tx, { userId: w.userId }, documentId)).includes('document.comment')) throw new ApiError('forbidden')
    })
    const origin = w.change.origins.at(-1)!
    const anchor =
      p.foundOn === 'title'
        ? null
        : await (env.comments.readLiveDocument ?? readLiveDocument)(w.orgId, documentId, (live) => {
            const at = placeInLive(live, markOf(p, w).mark)
            return at && live.adapter.anchorAt(live.doc, live.kind, at.from, at.to)
          })
    if (p.foundOn === 'page' && !anchor) return isLeft(p, w, 'changed_meanwhile')
    if (p.flagId) await asPerson(env, w, 'old_flag', (tx) => resolveAnsweredThread(env.comments, tx, actor, { threadId: p.flagId!, documentId, note: decidedWords(w.change) }))
    const thread = await createThread(env.comments, actor, w.orgId, documentId, {
      anchor: anchor ? { type: 'range', start: anchor.start, end: anchor.end, quote: anchor.quote } : { type: 'document' },
      body,
      kind: 'contradicts',
      ...(anchor && p.nowText !== null ? { offer: p.nowText === '' ? { change: 'delete', text: '', label: 'Take it out' } : { change: 'replace', text: p.nowText, label: 'Change it' } } : {}),
      ...(origin.documentId === documentId ? {} : { other: { type: 'document', documentId: origin.documentId, ...(origin.ref ? { anchor: origin.ref } : {}), ...(origin.now ? { quote: origin.now.slice(0, 1000) } : {}) } }),
    } as Parameters<typeof createThread>[4])
    return flagged(thread.id)
  } catch (err) {
    if (!(err instanceof ApiError) || err.code === 'unavailable') throw err
    const threadId = (err.details as { threadId?: unknown } | undefined)?.threadId
    // somebody left one there already
    if (err.code === 'conflict' && typeof threadId === 'string') return flagged(threadId)
    // the page where it changed cannot be quoted by this person, or the words are not there: the comment says it alone
    return isLeft(p, w, err.code === 'forbidden' ? 'no_right' : err.code === 'not_found' ? 'gone' : 'refused')
  }
}

/** A flag that was a mistake: its comment is settled, or answered where a comment is a line of a list. */
async function unflagged(env: ValueChangesEnv, w: Writing, p: PlaceRow): Promise<PlaceRow> {
  const isOff: PlaceRow = { ...p, state: 'open', wanted: null, reason: null, flagId: null }
  if (!p.flagId) return isOff
  const { flagId } = p
  try {
    if (p.foundOn === 'test' || p.foundOn === 'item') await commentOn(env, w, p, w.change.kind === 'rule' ? (w.change.now === w.change.was ? 'This was taken back.' : `The rule ${quoted(w.change.was)} holds again.`) : `This was taken back. It is ${quoted(w.change.was)} again.`)
    else await asPerson(env, w, 'unflag', (tx) => resolveAnsweredThread(env.comments, tx, actorOf(w), { threadId: flagId, documentId: p.documentId!, note: 'This was taken back.' }))
  } catch (err) {
    if (!(err instanceof ApiError) || err.code === 'unavailable') throw err
    // somebody deleted it already
    if (err.code !== 'not_found') return { ...isLeft(p, w, err.code === 'forbidden' ? 'no_right' : 'refused') }
  }
  return isOff
}

/** The flags on places that say the new value now have been answered. */
async function settleFlags(env: ValueChangesEnv, w: Writing, places: readonly PlaceRow[]): Promise<void> {
  for (const p of places) {
    if (!p.flagId || p.documentId === null) continue
    await asPerson(env, w, 'settle_flag', (tx) => resolveAnsweredThread(env.comments, tx, actorOf(w), { threadId: p.flagId!, documentId: p.documentId!, note: `It says ${quoted(p.nowText ?? '')} now.` })).catch((err) => {
      if (!(err instanceof ApiError) || err.code === 'unavailable') throw err
    })
  }
}

export function registerPut(registry: JobRegistry, envOf: () => ValueChangesEnv): void {
  if (registry.has(VALUE_CHANGES_PUT_JOB)) return
  registry.register(VALUE_CHANGES_PUT_JOB, {
    samplePayload: { changeId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: ATTEMPTS,
    async handler(payload, ctx) {
      if (!ctx.orgId || typeof payload.changeId !== 'string') return
      const { orgId } = ctx
      const { changeId } = payload
      const env = envOf()
      try {
        await putChange(env, orgId, changeId)
      } catch (err) {
        if (ctx.attempt < ctx.maxAttempts) throw err
        ctx.log.warn('Changed value: the writing stopped', { event: 'specs.value_changes.stopped', change_id: changeId, err })
        await env.whole(orgId, 'specs.value_changes.stop', async (tx) => {
          const change = await readChange(tx, changeId, { lock: true })
          if (change?.state === 'changing' || change?.state === 'going_back') await endWriting(env, tx, change, await readPlaces(tx, changeId), 'stopped')
        })
      }
    },
  })
}
