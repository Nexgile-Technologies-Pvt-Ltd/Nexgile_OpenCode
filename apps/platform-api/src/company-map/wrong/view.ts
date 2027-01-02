/**
 * DRF-5 (#2450): "This is wrong" for somebody, and what they do with it (docs/cloud/company-map-wrong-answers.md). Each function runs in the transaction of whoever calls it.
 *
 * Somebody says it of an answer that is theirs, or open for them. What they wrote is for them, and for the people who write or approve in the map and may ask all of its sources: for anybody else it is
 * not there. Who proposes the change puts it beside its entry as the agent's, with the person who said it as its writer, so that they do not approve it alone.
 */
import { type Change, withChange } from '@nexgile/agent-ontology/repairs'
import { diffContents, type EntryContent } from '@nexgile/agent-ontology/entry'
import type { OrgTx } from '@nexgile/db'
import { MAP_WRONG_LIMITS as L, type CompanyMapKey, type MapWrong, type MapWrongAbout, type MapWrongChange, type MapWrongSaid, type MapWrongSay } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { pageById } from '../../data-connections/pages.ts'
import { questionById as dataQuestionById } from '../../data-connections/store.ts'
import { ApiError } from '../../http/errors.ts'
import { changesJson } from '../../studio/ontology/view.ts'
import { askerOf, isOpen, mayApprove, mayWrite, openSources, type OpenSources, seesDrafts, type Viewer } from '../access.ts'
import { acrossById } from '../across/asked.ts'
import { askedById, HOW_MANY, keyOf, type Plan } from '../ask/store.ts'
import { countingEntries } from '../counting.ts'
import { putFinds } from '../drafts.ts'
import { pageAsker } from '../kept/ask.ts'
import { nameOf } from '../needs.ts'
import * as quality from '../quality/store.ts'
import type { Audit } from '../quality/view.ts'
import type { Decider } from '../service.ts'
import { facesOfKeys } from '../sources/store.ts'
import { readEntries, titleOf } from '../store.ts'
import { mapHere, plainLook, restsOf } from './count.ts'
import type { WrongEnv } from './env.ts'
import { enqueue, lookerOf } from './order.ts'
import { isProposed, settle } from './settle.ts'
import * as store from './store.ts'
import { tellPeople } from './tell.ts'

/** As whom a repair stands beside an entry, and in its history. */
export const FROM = 'wrong-answer'

export interface Looking { viewer: Viewer & { userId: string }; open: OpenSources }
export const lookingFor = async (tx: OrgTx, viewer: Viewer & { userId: string }): Promise<Looking> => ({ viewer, open: await openSources(tx, viewer) })
const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
export const notThere = () => new ApiError('not_found', 'There is no such answer.')
/** The same for an answer of somebody else, such as one in a chat that several people read, and for one that there is not. */
const noAnswer = () => new ApiError('not_found', 'There is no such answer of yours. It can be one that is old and was taken away.', { details: { reason: 'not_yours' } })

const record = <A extends AuditAction>(env: WrongEnv, tx: OrgTx, { viewer }: Looking, audit: Audit, action: A, id: string, details: AuditDetailsOf<A>): Promise<void> =>
  env.audit.record({ orgId: tx.orgId, actor: { type: 'user', id: viewer.userId }, action, target: { type: 'company_map_wrong_answer', id }, outcome: 'success', ...audit, details }, tx)

// ── saying it ────────────────────────────────────────────────────────────────

interface AboutIt { question: string; connectionId: string | null; plan: Plan; needs: string[] }
const words = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 1_000)

/** The answer that somebody means, with how it was counted and which sources it needs. One that is not theirs and not open for them is not there. */
async function aboutIt(env: WrongEnv, tx: OrgTx, { viewer, open }: Looking, { kind, id }: MapWrongAbout, isRead = false): Promise<AboutIt> {
  const ofSource = async (question: string, connectionId: string, plan: Plan): Promise<AboutIt> => {
    const key = await quality.keyOfConnection(tx, connectionId)
    if (key === null || !isOpen(open, [key])) throw noAnswer()
    return { question: words(question), connectionId, plan, needs: [key] }
  }
  const ofMap = async (question: string, plan: Plan): Promise<AboutIt> => {
    const rests = restsOf(plan.statement, (await mapHere(env, tx, viewer)).open, env.now())
    if (rests === null) throw conflict('gone', 'The company map has changed since, and this cannot be counted any more. Ask the question again, and say it of the new answer.')
    return { question: words(question), connectionId: null, plan, needs: rests.sources }
  }
  if (kind === 'asked') {
    const row = await askedById(tx, id)
    if (!row || (row.personId !== viewer.userId && !isRead) || row.state !== 'card' || !row.plan) throw noAnswer()
    // "and in France?" says nothing without the question before it
    const question = row.follows === null ? row.question : row.plan.look.question
    return row.plan.isMap ? ofMap(question, row.plan) : row.connectionId === null ? Promise.reject(noAnswer()) : ofSource(question, row.connectionId, row.plan)
  }
  if (kind === 'page') {
    const page = await pageById(tx, id, await pageAsker(env, tx, askerOf(viewer)))
    if (!page) throw noAnswer()
    const { statement, checkStatement, look, noteIds } = page
    if (page.connection === null) return ofMap(page.title, { statement, checkStatement, look, noteIds, isMap: true, ...(look.valueColumn === HOW_MANY && { isCount: true as const }) })
    return ofSource(page.title, page.connection.id, { statement, checkStatement, look, noteIds })
  }
  if (kind === 'across') {
    const row = await acrossById(tx, id)
    if (row?.person.id !== viewer.userId || row.state !== 'ok') throw noAnswer()
    return ofMap(row.title, { statement: row.question, checkStatement: null, look: plainLook(row.title), noteIds: [], isMap: true })
  }
  const row = await dataQuestionById(tx, id)
  if (row?.person.id !== viewer.userId || row.state !== 'ok') throw noAnswer()
  return ofSource(row.title, row.connectionId, { statement: row.statement, checkStatement: null, look: plainLook(row.title), noteIds: [] })
}

/** Whether this person can call the answer wrong now. `isRead`: whoever calls this knows that they have read it, as somebody in a channel of a chat program. Its sources have to be open for them all the same. */
export const canSay = (env: WrongEnv, tx: OrgTx, looking: Looking, about: MapWrongAbout, { isRead }: { isRead: boolean }): Promise<boolean> =>
  aboutIt(env, tx, looking, about, isRead).then(() => true, (error: unknown) => {
    if (error instanceof ApiError && (error.code === 'not_found' || error.code === 'conflict')) return false
    throw error
  })

/** `isRead`: as above. */
export async function say(env: WrongEnv, tx: OrgTx, looking: Looking, { id, about, said = null, right = null, timeZone = 'UTC' }: z.output<typeof MapWrongSay>, audit: Audit, { isRead = false } = {}): Promise<MapWrongSaid> {
  const { userId } = looking.viewer
  await store.lockWrong(tx)
  const same = await store.saidById(tx, id)
  // the same one sent twice is there once
  if (same) {
    if (same.person.id !== userId || same.about.id !== about.id) throw conflict('id_taken', 'Something else has this id.')
    return saidView(env, tx, looking, same)
  }
  const { question, connectionId, plan, needs } = await aboutIt(env, tx, looking, about, isRead)
  const at = new Date(env.now())
  const questionKey = keyOf(question, null)
  const open = await store.openOne(tx, questionKey, needs)
  const before = open ? await store.saidOf(tx, [open.id], store.ALL_VOICES) : []
  if (!before.some(({ person }) => person.id === userId) && (await store.openOfPerson(tx, userId)) >= L.ofPerson) throw full('company_wrong_answers_person', L.ofPerson, `You have said of ${L.ofPerson} answers that they are wrong, and nobody has looked at them yet. Take some back first.`)
  if (!open && (await store.openOfAll(tx)) >= L.open) throw full('company_wrong_answers', L.open, 'Too many answers wait for somebody to look at them. Say it again when some are done.')
  const wrongId = open?.id ?? Bun.randomUUIDv7()
  if (!open) await store.insertWrong(tx, { id: wrongId, question, questionKey, connectionId, plan, needs, timeZone, lookerId: userId, at })
  await store.putSaid(tx, { id, wrongId, personId: userId, about, question, said, right, at })
  // somebody knows more than those before: then it is looked at from the beginning. What was proposed already waits for a person, who sees what both wrote
  const isNews = open !== null && (open.state === 'unsure' || (open.state === 'looking' && right !== null && !before.some((one) => one.right?.is === right.is && one.right.row === right.row)))
  if (isNews) await store.looksAgain(tx, wrongId, { lookerId: userId, at })
  if (!open || isNews) await enqueue(env, tx, wrongId, at)
  await record(env, tx, looking, audit, 'company_map.wrong_said', wrongId, { about: about.kind, hasRight: right !== null, sources: [...needs] })
  return saidView(env, tx, looking, (await store.saidById(tx, id))!)
}
const full = (limit: string, max: number, message: string) => new ApiError('limit_reached', message, { details: { limit, max } })

export async function takeBack(env: WrongEnv, tx: OrgTx, looking: Looking, id: string, audit: Audit): Promise<void> {
  await store.lockWrong(tx)
  const said = await store.saidById(tx, id)
  if (said?.person.id !== looking.viewer.userId) throw notThere()
  await store.takeBackSaid(tx, said)
  await record(env, tx, looking, audit, 'company_map.wrong_taken_back', said.wrongId, {})
}

// ── reading ──────────────────────────────────────────────────────────────────

/** The titles of entries, for whoever sees them. */
async function titlesOf(tx: OrgTx, open: OpenSources, keys: readonly CompanyMapKey[]): Promise<Map<string, string>> {
  return new Map((await readEntries(tx, keys, open)).map(({ entry }) => [nameOf({ kind: entry.kind, id: entry.content.id }), titleOf(entry.content)]))
}
const entryJson = (key: CompanyMapKey | null, titles: ReadonlyMap<string, string>): MapWrong['entry'] => (key !== null && titles.has(nameOf(key)) ? { kind: key.kind, id: key.id, title: titles.get(nameOf(key))! } : null)

async function saidsJson(tx: OrgTx, { viewer, open }: Looking, rows: readonly store.SaidRow[]): Promise<MapWrongSaid[]> {
  const wrongs = new Map((await store.wrongByIds(tx, [...new Set(rows.map(({ wrongId }) => wrongId))])).map((row) => [row.id, row]))
  const titles = await titlesOf(tx, open, [...wrongs.values()].flatMap(({ entry }) => entry ?? []))
  return rows.map(({ id, wrongId, about, question, said, right, at }) => {
    const wrong = wrongs.get(wrongId)!
    // whoever may not ask one of its sources any more sees their own words, and that somebody looks
    const isForThem = isOpen(open, wrong.needs)
    return {
      id, wrongId, about, question, said, right, at: at.toISOString(), state: wrong.state, cause: isForThem ? wrong.cause : null, reason: wrong.reason,
      // it was written for the one in whose name the agent looked, out of what that one may see
      sentence: isForThem && (wrong.lookerId === viewer.userId || seesDrafts(viewer)) ? wrong.sentence : null, entry: isForThem ? entryJson(wrong.entry, titles) : null, endedAt: wrong.endedAt?.toISOString() ?? null,
    }
  })
}
async function saidView(_env: WrongEnv, tx: OrgTx, looking: Looking, row: store.SaidRow): Promise<MapWrongSaid> {
  return (await saidsJson(tx, looking, [row]))[0]!
}
export async function saidsView(tx: OrgTx, looking: Looking, page: Omit<store.SaidPage, 'personId'>): Promise<{ items: MapWrongSaid[]; next: store.SaidRow | null }> {
  const found = await store.pageOfSaid(tx, { ...page, personId: looking.viewer.userId, limit: page.limit + 1 })
  const rows = found.slice(0, page.limit)
  return { items: await saidsJson(tx, looking, rows), next: found.length > page.limit ? rows.at(-1)! : null }
}

type Known = NonNullable<MapWrongChange['known']>
async function wrongsJson(env: WrongEnv, tx: OrgTx, { viewer, open }: Looking, rows: readonly store.WrongRow[]): Promise<MapWrong[]> {
  const ids = rows.map(({ id }) => id)
  const isKeeper = seesDrafts(viewer)
  const [voices, counts] = [await store.saidOf(tx, ids, L.voices), await store.countSaid(tx, ids)]
  const faces = new Map((await facesOfKeys(tx, askerOf(viewer), [...new Set(rows.flatMap(({ needs }) => needs))])).map(({ key, name }) => [key, name]))
  const keys = rows.flatMap(({ entry, change }) => [...(entry ? [entry] : []), ...(change?.entries ?? [])]).map(({ kind, id }) => ({ kind, id }) as CompanyMapKey)
  const titles = await titlesOf(tx, open, keys)
  const counting = new Map(isKeeper && keys.length > 0 ? (await countingEntries(tx, viewer, { now: env.now(), keys })).entries.filter(({ more }) => !more).map((one) => [nameOf(one), one.content]) : [])
  const changing = rows.flatMap(({ change }) => change ?? [])
  const known = changing.length === 0 || !isKeeper ? null : await quality.countQuestions(tx, open)
  const seen = known === null ? new Set<string>() : await store.seenQuestions(tx, open, changing.flatMap(({ better, worse }) => [...better, ...worse]))
  const among = isKeeper ? await quality.knownAmong(tx, open, rows) : new Set<string>()
  const of = known && { of: known.answers + known.refusals, before: known.answersRight + known.refusalsRight }
  const knownJson = ({ better, worse }: store.KeptChange): Known | null => {
    if (!of || of.of === 0) return null
    const [more, less] = [better.filter((id) => seen.has(id)).length, worse.filter((id) => seen.has(id)).length]
    return { ...of, after: Math.max(0, Math.min(of.of, of.before + more - less)), worse: less }
  }
  return rows.map((row) => {
    const { id, question, state, needs, cause, reason, sentence, change, createdAt, endedAt, tries, heldBy, nextTryAt, usd, lookerId } = row
    const own = voices.filter(({ wrongId }) => wrongId === id).filter(({ person }) => isKeeper || person.id === viewer.userId)
    const isShown = isKeeper && change !== null && change.entries.every((one) => counting.has(nameOf(one as CompanyMapKey)))
    return {
      id, question, state, sources: needs.map((key) => ({ key, name: faces.get(key) ?? null })),
      voices: own.map((one) => ({ id: one.id, person: one.person, said: one.said, right: one.right, at: one.at.toISOString(), isYours: one.person.id === viewer.userId })),
      people: isKeeper ? (counts.get(id)?.people ?? 0) : own.length, differs: isKeeper && counts.get(id)?.differs === true,
      cause, reason, sentence: isKeeper || lookerId === viewer.userId ? sentence : null, entry: entryJson(row.entry, titles),
      change: !isShown ? null : {
        entries: change.entries.map((one) => { const key = { kind: one.kind, id: one.id }; const before = counting.get(nameOf(key))!; return { ...key, title: titles.get(nameOf(key)) ?? one.id, changes: changesJson(diffContents(before, withChange(before, one))).slice(0, 40) } }),
        fits: change.fits, known: knownJson(change), isOfWords: change.isOfWords,
      },
      isKnown: among.has(id), at: createdAt.toISOString(), endedAt: endedAt?.toISOString() ?? null, triesAgainAt: state === 'looking' && tries > 0 && heldBy === null ? nextTryAt!.toISOString() : null, usd: isKeeper ? usd : null,
      may: { propose: isShown && state === 'found' && mayWrite(viewer), refuse: (state === 'found' || state === 'unsure') && mayApprove(viewer), again: (state === 'found' || state === 'unsure') && mayWrite(viewer) },
    }
  })
}

/** One that somebody may see: whoever looks after the map and may ask its sources, and whoever said something of it. */
async function seenRow(tx: OrgTx, { viewer, open }: Looking, id: string, lock = false): Promise<store.WrongRow> {
  const row = await store.wrongById(tx, id, { open, lock })
  if (!row || (!seesDrafts(viewer) && !(await store.saidOf(tx, [id], store.ALL_VOICES)).some(({ person }) => person.id === viewer.userId))) throw notThere()
  return row
}
export const wrongView = async (env: WrongEnv, tx: OrgTx, looking: Looking, id: string): Promise<MapWrong> => (await wrongsJson(env, tx, looking, [await seenRow(tx, looking, id)]))[0]!
export async function wrongsView(env: WrongEnv, tx: OrgTx, looking: Looking, page: store.WrongPage): Promise<{ items: MapWrong[]; next: store.WrongRow | null }> {
  // what others wrote is for the people who look after the map
  if (!seesDrafts(looking.viewer)) return { items: [], next: null }
  const found = await store.pageOfWrong(tx, looking.open, { ...page, limit: page.limit + 1 })
  const rows = found.slice(0, page.limit)
  return { items: await wrongsJson(env, tx, looking, rows), next: found.length > page.limit ? rows.at(-1)! : null }
}

// ── deciding ─────────────────────────────────────────────────────────────────

/** As it is at this moment: what the map says now can have answered it already. `hasMoved`: it has, and whoever pressed gets what became of it, because a refusal would take it back. */
async function nowRow(env: WrongEnv, tx: OrgTx, looking: Looking, id: string): Promise<{ row: store.WrongRow; hasMoved: boolean }> {
  await store.lockWrong(tx)
  const before = await seenRow(tx, looking, id, true)
  await settle(env, tx, id)
  const row = await seenRow(tx, looking, id)
  return { row, hasMoved: row.state !== before.state && row.state !== 'found' }
}

/** The change goes beside its entry as a proposal of the agent, where somebody approves it or not, as everything that comes into the map. */
export async function propose(env: WrongEnv, tx: OrgTx, act: Decider, looking: Looking, id: string, audit: Audit): Promise<MapWrong> {
  const { row, hasMoved } = await nowRow(env, tx, looking, id)
  // pressed twice, or by two people: it stands there once
  if (row.state === 'in_map' || hasMoved) return wrongView(env, tx, looking, id)
  if (row.state !== 'found' || !row.change) throw conflict('changed', 'This has changed a moment ago. Look at it again.')
  const changes = row.change.entries
  const entries = new Map((await readEntries(tx, changes.map(({ kind, id: of }) => ({ kind, id: of })), looking.open)).map((one) => [nameOf({ kind: one.entry.kind, id: one.entry.content.id }), one]))
  const finds = changes.map((change: Change) => {
    const entry = entries.get(nameOf(change as CompanyMapKey))
    if (!entry) throw conflict('closed', 'You do not see every entry that this changes.')
    // onto the newest words of the entry, so that a draft that somebody writes there is not thrown back
    return { kind: change.kind, content: withChange(entry.entry.content, change) as EntryContent & { id: string } }
  })
  const writer = (await lookerOf(tx, row))?.asker.userId ?? row.lookerId ?? looking.viewer.userId
  await putFinds({ audit: env.audit, now: env.now }, tx, act, looking.viewer, { from: FROM, finds, writer, named: true })
  const after = await readEntries(tx, changes.map(({ kind, id: of }) => ({ kind, id: of })), looking.open)
  if (!changes.every((change) => after.some((one) => one.entry.kind === change.kind && one.entry.content.id === change.id && isProposed(one, change)))) throw conflict('closed', 'This change could not be put beside its entry. Somebody may have turned down the same one there.')
  await store.putState(tx, id, { state: 'in_map', at: new Date(env.now()), by: null })
  await record(env, tx, looking, audit, 'company_map.wrong_proposed', id, { entries: changes.map((change) => nameOf(change as CompanyMapKey)) })
  return wrongView(env, tx, looking, id)
}
/** The map stays as it is, and whoever said it hears that. */
export async function refuse(env: WrongEnv, tx: OrgTx, looking: Looking, id: string, audit: Audit): Promise<MapWrong> {
  const { row, hasMoved } = await nowRow(env, tx, looking, id)
  if (row.state === 'refused' || hasMoved) return wrongView(env, tx, looking, id)
  if (row.state !== 'found' && row.state !== 'unsure') throw conflict('changed', 'This has changed a moment ago. Look at it again.')
  await store.putState(tx, id, { state: 'refused', at: new Date(env.now()), by: looking.viewer.userId })
  await tellPeople(env, tx, id)
  await record(env, tx, looking, audit, 'company_map.wrong_refused', id, { had: row.change !== null })
  return wrongView(env, tx, looking, id)
}
export async function lookAgain(env: WrongEnv, tx: OrgTx, looking: Looking, id: string): Promise<MapWrong> {
  const { row, hasMoved } = await nowRow(env, tx, looking, id)
  if (row.state === 'looking' || hasMoved) return wrongView(env, tx, looking, id)
  if (row.state !== 'found' && row.state !== 'unsure') throw conflict('changed', 'This has changed a moment ago. Look at it again.')
  const looker = await lookerOf(tx, row)
  if (!looker) throw conflict('nobody', 'Nobody who said this may ask its sources any more, and the agent looks with their rights.')
  const at = new Date(env.now())
  await store.looksAgain(tx, id, { lookerId: looker.asker.userId, at })
  await enqueue(env, tx, id, at)
  return wrongView(env, tx, looking, id)
}
