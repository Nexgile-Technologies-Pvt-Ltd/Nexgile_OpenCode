/**
 * Whether an answer out of the tables of a company was right (DAT-6; docs/agents/questions.md, "Was that right?"). Somebody tries an agent in Studio
 * and says it below the answer.
 *
 * - Right: the question and its query become a draft in the business map, an entry of the kind `example`. It waits there for an approval like every other
 *   draft, and no agent gets it before. What the query was, the service reads in the try itself: nobody can type one in and let it look like one that ran.
 * - Not right: whoever answers for the meaning of the number or the table is told, and it stands at the entry until somebody has looked at it.
 */
import type { OrgTx } from '@nexgile/db'
import { exampleProblems } from '@nexgile/agent-ontology/checks'
import { freeId, idFrom, takenIds, type EntryContent } from '@nexgile/agent-ontology/entry'
import { namedIn } from '@nexgile/agent-spec/asked'
import { PACKAGE_LIMITS, PACKAGE_PARTS, readPart, type PackageExample } from '@nexgile/agent-spec/schema'
import type { TryTool } from '@nexgile/agent-spec/studio-link'
import {
  STUDIO_ANSWER_LIMITS as L, type StudioAnswerMark, type StudioAnswersNotRight, type StudioExamples, type StudioMapKey, type StudioMapState, type StudioMarkAnswer, type StudioPerson,
} from '@nexgile/platform-client'
import type { ProjectStanding } from '../../authz/studio-project.ts'
import { ApiError } from '../../http/errors.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { locksNow } from '../locks/check.ts'
import { currentMap, holdMap } from '../ontology/catch-up.ts'
import { mapOf, putDrafts } from '../ontology/drafts.ts'
import type { MapActor } from '../ontology/service.ts'
import { readEntries, stateOf, type MapRow } from '../ontology/store.ts'
import { earliestToday, entriesNamedIn, mayDecide, ownerPersonOf, problemsOf } from '../ontology/view.ts'
import { holdProject, openProject, type StudioEnv } from '../projects/service.ts'
import { person, type ProjectRow } from '../projects/store.ts'
import { namesOf } from '../releases/store.ts'
import { approvesIn } from '../rights.ts'
import { readTry, refuse } from '../tries/service.ts'
import { findTry, hashOfKey, isOver, readStep, stateOfTry } from '../tries/store.ts'
import { countExamples, countNotRight, deleteMark, dropDraft, endMark, examplesOf, isSaidBefore, MARK_LABEL, markOf, marksOfChat, notRight, writeMark, type MarkRow } from './store.ts'

export interface AnswerEnv extends StudioEnv {
  notifier: Notifier
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
}

/** What is encrypted. */
interface Said { step: string; read: string; question: string; query: string; words: string }

const keyOf = (name: string): StudioMapKey => {
  const at = name.indexOf('/')
  return { kind: name.slice(0, at) as StudioMapKey['kind'], id: name.slice(at + 1) }
}
const lineOf = (text: string): string => text.replace(/\s+/g, ' ').trim()

const open = async (env: Pick<AnswerEnv, 'decryptForOrg'>, tx: OrgTx, { id, said }: Pick<MarkRow, 'id' | 'said'>): Promise<Said> =>
  JSON.parse(new TextDecoder().decode(await env.decryptForOrg(tx, { label: MARK_LABEL, id }, unpackEncrypted(new Uint8Array(said))))) as Said

/** The entries of the map that these marks name, and who answers for them. Each is asked for once. */
class Around {
  private readonly rows: Map<string, MapRow>
  private readonly people = new Map<string, Promise<StudioPerson[]>>()

  private constructor(private readonly tx: OrgTx, private readonly projectId: string, rows: readonly MapRow[]) {
    this.rows = new Map(rows.map((row) => [`${row.entry.kind}/${row.entry.content.id}`, row]))
  }

  static async of(tx: OrgTx, projectId: string, marks: ReadonlyArray<Pick<MarkRow, 'about' | 'example'>>): Promise<Around> {
    const names = [...new Set(marks.flatMap(({ about, example }) => [...about, ...(example === null ? [] : [`example/${example}`])]))]
    return new Around(tx, projectId, names.length === 0 ? [] : await readEntries(tx, projectId, names.map(keyOf)))
  }

  named(name: string): StudioMapKey & { title: string | null } {
    const row = this.rows.get(name)
    return { ...keyOf(name), title: row && !row.removed ? titleOf(row) : null }
  }
  state(name: string): StudioMapState | null {
    const row = this.rows.get(name)
    return row ? stateOf(row) : null
  }
  owner(name: string): string | null {
    const owner = this.rows.get(name)?.entry.content.owner
    return typeof owner === 'string' ? owner : null
  }

  /** Whoever answers for one of these entries and may decide about it. Where it is nobody, those who may approve in the project. */
  goesTo(about: readonly string[]): Promise<StudioPerson[]> {
    const key = about.join(' ')
    const known = this.people.get(key)
    if (known) return known
    const found = this.whoAnswers(about)
    this.people.set(key, found)
    return found
  }
  private async whoAnswers(about: readonly string[]): Promise<StudioPerson[]> {
    const found = new Map<string, StudioPerson>()
    let isLeft = about.length === 0
    for (const name of about) {
      const owner = this.owner(name)
      const one = owner?.startsWith('person:') ? await ownerPersonOf(this.tx, this.projectId, owner) : null
      if (one && mayDecide(one)) found.set(one.id, person(one.id, one.name)!)
      else isLeft = true
    }
    if (isLeft) for (const { id, name } of await approversOf(this.tx, this.projectId)) if (found.size < L.told) found.set(id, person(id, name)!)
    return [...found.values()]
  }
}
const titleOf = ({ entry: { content } }: MapRow): string => (typeof content.title === 'string' && content.title.trim() !== '' ? content.title : content.id)

const approversOf = (tx: OrgTx, projectId: string) => tx.named('studio.answers.approvers')<{ id: string; name: string | null }>`
  select u.id, u.display_name as name from memberships m join users u on u.id = m.user_id
  where m.org_id = ${tx.orgId} and (m.ends_at is null or m.ends_at > now()) and ${approvesIn(tx, projectId, 'studio.entry.approve')} order by m.created_at, u.id limit ${L.told}`

/** Whether an example is new is told to whoever has just pressed. */
async function markJson(env: Pick<AnswerEnv, 'decryptForOrg'>, tx: OrgTx, around: Around, row: MarkRow, userId: string, isNew = false): Promise<StudioAnswerMark> {
  const { read, words } = await open(env, tx, row)
  return {
    id: row.id, tryId: row.tryId!, read, right: row.right, what: row.what, words, by: person(row.by, row.byName), mine: row.by === userId, at: row.at.toISOString(),
    example: row.example === null ? null : { ...around.named(`example/${row.example}`), state: around.state(`example/${row.example}`), isNew },
    about: row.right ? [] : row.about.map((name) => around.named(name)), goesTo: row.right ? [] : await around.goesTo(row.about),
    done: row.doneAt && { by: person(row.doneBy, row.doneByName), at: row.doneAt.toISOString() },
  }
}

export async function marksIn(env: AnswerEnv, tx: OrgTx, projectId: string, chatId: string, userId: string): Promise<{ marks: StudioAnswerMark[] }> {
  await openProject(tx, projectId)
  const rows = await marksOfChat(tx, projectId, chatId)
  const around = await Around.of(tx, projectId, rows)
  return { marks: await Promise.all(rows.map((row) => markJson(env, tx, around, row, userId))) }
}

// ── saying it ────────────────────────────────────────────────────────────────

/** `place`: which answer it is, for the source of an example. */
interface Answered { question: string; query: string; place: string; tool: TryTool & { query: NonNullable<TryTool['query']> }; version: number }

/** The project and its map as they are now. Of two people, or two presses, the second one waits here for the first. */
async function hold(tx: OrgTx, projectId: string): Promise<ProjectRow> {
  const project = await holdProject(tx, projectId)
  await holdMap(tx, project)
  return project
}

/** What was asked and answered, as the try has it. */
async function answeredIn(env: AnswerEnv, tx: OrgTx, projectId: string, tryId: string, { step: stepKey, read }: Pick<Said, 'step' | 'read'>): Promise<Answered> {
  const row = await findTry(tx, projectId, tryId)
  if (!row) throw new ApiError('not_found', 'There is no such answer any more. What was tried is deleted after 30 days.')
  if (!isOver(stateOfTry(row))) refuse('try_not_over', 'The answer is still being written. Wait for it, and then say whether it was right.')
  const [step, order] = [await readStep(env.decryptForOrg, tx, tryId, stepKey), await readTry(env, tx, tryId)]
  const tool = step?.tools.find(({ key }) => key === read)
  if (!tool || !order?.chat) throw new ApiError('not_found', 'This answer is not in the try.')
  const input = tool.input && 'value' in tool.input ? (tool.input.value as { query?: unknown } | null) : null
  if (tool.state !== 'done' || !tool.query || typeof input?.query !== 'string') return refuse('no_query', 'No table was asked for this answer, so nobody can say whether its rows are right.')
  const nth = step!.tools.indexOf(tool) + 1
  return { question: lineOf(order.chat.text), query: input.query.trim(), place: `try ${tryId}${nth === 1 ? '' : `, request ${nth}`}`, tool: tool as Answered['tool'], version: row.version }
}

export async function markAnswer(env: AnswerEnv, tx: OrgTx, actor: MapActor, projectId: string, tryId: string, body: StudioMarkAnswer): Promise<StudioAnswerMark> {
  const project = await hold(tx, projectId)
  const answered = await answeredIn(env, tx, projectId, tryId, body)
  const { numbers, tables } = answered.tool.query
  const tool = hashOfKey(body.read)
  const before = await markOf(tx, tryId, tool, actor.userId)
  const question = body.right ? lineOf(body.question ?? answered.question).slice(0, L.question) : answered.question.slice(0, L.question)
  if (body.right && question === '') throw new ApiError('validation_failed', undefined, { details: [{ path: 'question', message: 'says what somebody asks to get this answer' }] })
  const id = before?.id ?? Bun.randomUUIDv7()
  const said: Said = { step: body.step, read: body.read, question, query: answered.query, words: body.right ? '' : (body.words ?? '') }
  const known = before && (await open(env, tx, before))
  // which rows count, the table says. What a number means and which day it goes by, the number does
  const about = (!body.right && body.what === 'rows' ? [] : numbers.map((one) => `number/${one}`)).slice(0, L.about)
  if (about.length === 0) about.push(...tables.map((one) => `object/${one}`).slice(0, L.about))
  const what = body.right ? null : body.what
  const isSame = before !== null && before.right === body.right && before.what === what && Bun.deepEquals(known, said)
  let isNew = false
  if (!isSame) {
    // with another question it is another example
    if (before?.example && (!body.right || known!.question !== question)) await forget(env, tx, projectId, before)
    let example: string | null = null
    if (body.right) ({ id: example, isNew } = await exampleFor(env, tx, actor, projectId, { ...answered, question }, about))
    const closed = packEncrypted(await env.encryptForOrg(tx, { label: MARK_LABEL, id }, JSON.stringify(said)))
    await writeMark(tx, { id, projectId, tryId, tool, userId: actor.userId, right: body.right, what, about, example, said: closed, version: answered.version, at: new Date(env.now()) })
  }
  const row = (await markOf(tx, tryId, tool, actor.userId))!
  const around = await Around.of(tx, projectId, [row])
  const mark = await markJson(env, tx, around, row, actor.userId, isNew)
  const told = mark.goesTo.filter((one) => one.id !== actor.userId)
  if (!isSame && !body.right && told.length > 0) {
    const [first] = mark.about
    await env.notifier.notify(tx, {
      type: 'studio.answer.not_right', orgId: tx.orgId, recipients: told.map((one) => one.id), actorId: actor.userId, dedupeKey: `studio:answer:not-right:${id}:${body.what}`,
      payload: { projectId, name: project.title, actorName: (await namesOf(tx, [actor.userId])).get(actor.userId) ?? null, what: body.what, kind: first!.kind as 'number' | 'object', entryId: first!.id, entryTitle: (first!.title ?? first!.id).slice(0, 200) },
    })
  }
  return mark
}

export async function unmarkAnswer(env: AnswerEnv, tx: OrgTx, userId: string, projectId: string, tryId: string, read: string): Promise<void> {
  await holdProject(tx, projectId)
  if (!(await findTry(tx, projectId, tryId))) throw new ApiError('not_found', 'There is no such answer any more. What was tried is deleted after 30 days.')
  const before = await markOf(tx, tryId, hashOfKey(read), userId)
  if (!before) return
  await forget(env, tx, projectId, before)
  await deleteMark(tx, before.id)
}

/**
 * Somebody takes back that an answer was right. The draft that came of it goes too, as long as nobody else said the same and nobody worked on it. In a
 * project that is locked it stays, as every other draft does: whoever reviews it removes it.
 */
async function forget(env: AnswerEnv, tx: OrgTx, projectId: string, { id, example }: Pick<MarkRow, 'id' | 'example'>): Promise<void> {
  if (example === null || (await isSaidBefore(tx, projectId, example, id)) || (await locksNow(env, tx, projectId)).some(({ path }) => path === '')) return
  await dropDraft(tx, projectId, example)
}

const sourceOf = ({ source }: EntryContent) => (Array.isArray(source) ? source[0] : source)

/**
 * The example of this question: the one whose query the answer followed, one with the same query that is there already, or a new draft. One that somebody
 * has rejected stays rejected: neither the same answer nor the same question with the same query brings it back.
 */
async function exampleFor(env: AnswerEnv, tx: OrgTx, actor: MapActor, projectId: string, { tool, query, question, place }: Omit<Answered, 'version'>, about: readonly string[]): Promise<{ id: string; isNew: boolean }> {
  if (tool.query.example !== undefined) return { id: tool.query.example, isNew: false }
  const rows = await readEntries(tx, projectId)
  const same = rows.filter(({ entry: { kind, content } }) => kind === 'example' && typeof content.query === 'string' && lineOf(content.query) === lineOf(query))
  const there = same.find(({ removed }) => !removed) ?? same.find(({ entry: { content } }) => content.question === question || sourceOf(content)?.place === place)
  if (there) return { id: there.entry.content.id, isNew: false }
  const byName = new Map(rows.map((row) => [`${row.entry.kind}/${row.entry.content.id}`, row]))
  const owner = about.map((name) => byName.get(name)?.entry.content.owner).find((one) => typeof one === 'string')
  const title = [...question].slice(0, PACKAGE_LIMITS.title).join('').trim()
  const id = freeId(idFrom(title, 'example'), takenIds(mapOf(rows), 'example'))
  const name = (await namesOf(tx, [actor.userId])).get(actor.userId)?.trim() || 'A person'
  const content: EntryContent = {
    id, title, question, query, source: { kind: 'person', ref: name.slice(0, PACKAGE_LIMITS.title), place, quote: 'This answer was right.' },
    // today by every clock: in the evening in America it is the next day in UTC already, and the example would count for nobody until midnight
    valid: { from: earliestToday(env.now()), until: null }, ...(typeof owner === 'string' && { owner }),
  }
  await putDrafts(env, tx, actor, projectId, { from: 'right-answer', finds: [{ kind: 'example', content }] })
  return { id, isNew: true }
}

// ── for whoever answers for a meaning ────────────────────────────────────────

export async function answersNotRight(env: AnswerEnv, tx: OrgTx, projectId: string, caller: ProjectStanding, about: string | null): Promise<StudioAnswersNotRight> {
  await openProject(tx, projectId)
  const rows = await notRight(tx, projectId, about)
  const around = await Around.of(tx, projectId, rows)
  return {
    answers: await Promise.all(rows.map(async (row) => {
      const { question, query, words } = await open(env, tx, row)
      return { id: row.id, by: person(row.by, row.byName), at: row.at.toISOString(), what: row.what!, words, question, query, version: row.version, chatId: row.chatId, about: row.about.map((name) => around.named(name)) }
    })),
    total: rows.length < L.list ? rows.length : await countNotRight(tx, projectId, about),
    mayEnd: mayDecide(caller),
  }
}

export async function endNotRight(env: AnswerEnv, tx: OrgTx, userId: string, projectId: string, markId: string): Promise<void> {
  await openProject(tx, projectId)
  if (!(await endMark(tx, projectId, markId, userId, new Date(env.now())))) throw new ApiError('not_found', 'There is no such answer any more: somebody has taken back that it was not right.')
}

/** The examples of right answers. One whose query does not fit the map any more says why nobody gets it. */
export async function listExamples(tx: OrgTx, projectId: string, { search, limit }: { search: string; limit: number }, now: number): Promise<StudioExamples> {
  await currentMap(tx, await openProject(tx, projectId))
  const rows = await examplesOf(tx, projectId, { search, limit })
  const read = rows.map((row) => {
    const part = readPart(PACKAGE_PARTS.examples.schema, { ...(JSON.parse(row.content) as object), state: 'draft' })
    return { row, example: part.ok ? (part.value as PackageExample) : null }
  })
  const names = [...new Set(read.flatMap(({ example }) => (example ? [...namedIn(example.query)] : [])))]
  const entries = names.length === 0 ? [] : await entriesNamedIn(tx, projectId, names.join(' '))
  const today = new Date(now).toISOString().slice(0, 10)
  const examples: StudioExamples['examples'] = []
  for (const { row, example } of read) {
    // one over several sources needs more of the map than the tables that it names
    const fits = example !== null && (exampleProblems(example, entries, today).length === 0 || (await problemsOf(tx, projectId, { kind: 'example', content: JSON.parse(row.content) as EntryContent })).length === 0)
    examples.push({ id: row.id, title: row.title, question: example?.question ?? '', state: row.state, used: row.used, fits })
  }
  return {
    examples,
    ...(await countExamples(tx, projectId, search)),
  }
}
