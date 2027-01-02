/**
 * Who outside the company is asked, and when nobody of them can answer any more (docs/agents/outside-answers.md). Everything here works inside
 * the transaction of its caller, which holds the row of the question or of the approval.
 */
import { randomBytes } from 'node:crypto'
import { type ContentNote, noteEvent, ofAnswer, saysSomething } from '../../content-checks/note.ts'
import type { ApprovalRequest, AskedMail, AskedOutside, Json, JsonObject, NotAsked, QuestionRequest, RunScope } from '../../contracts/index.ts'
import { fewestYes, howItStands, type HowItStands, isStillNeeded, type OneAsked } from '@nexgile/agent-spec/mails'
import { signsIn } from '../../content-checks/signs.ts'
import { withFacts } from '../asked-words.ts'
import { type SealedSecret, sealSecret } from '../../secrets/stored.ts'
import {
  addOutside, addOutsideMail, addTrouble, endOutside, getOutsideDomain, getOutsideRules, isOfArea, listOutside, listOutsideMails, noteCanSettle, noteOutsideWord, outsidePerson, packageBehind,
  type ApprovalRow, type AreaTx, type InboxKind, type Kept, type OutsideRow, type OutsideState, type QuestionRow,
} from '../../store/index.ts'
import { ALL_TIME, type AnswerTimes } from '../../work-time/index.ts'
import { type OutsideParts, type PeopleDeps, scopeOf, timesIn } from '../deps.ts'
import { keyOfAddress } from '../who.ts'
import { addressOf, type Address } from './address.ts'

/** What waits for an answer: an approval or a question. */
export type Waiting = ApprovalRow | QuestionRow
export const kindOf = (row: Waiting): InboxKind => ('peopleNeeded' in row ? 'approval' : 'question')
type With = Pick<QuestionRequest | ApprovalRequest, 'mail' | 'outside'>

/** What the rules about classes such as PROTECTED call an email, among the systems to which a case may go. */
export const MAIL = 'mail'

/** Whether an area lets every one of these kinds of values stand in an email now, and an email about this case at all. */
export async function allowsInMail(deps: Pick<PeopleDeps, 'outside' | 'classes'>, tx: AreaTx, caseId: string, kinds: readonly string[]): Promise<boolean> {
  if (!deps.outside?.isOn(tx.area)) return false
  if (((await deps.classes?.whyNotIn(tx, caseId, MAIL)) ?? null) !== null) return false
  if (kinds.length === 0) return true
  const allowed = (await getOutsideRules(tx))?.kinds ?? []
  return kinds.every((kind) => allowed.includes(kind))
}

export interface Looked<R extends With> {
  request: R
  /** What the check of the content found in the words, for the record. */
  note: ContentNote | null
}

/** Whoever is outside sees no more than the people here: what an area hides stays hidden, and a sign says nothing to a stranger. */
function withoutSigns<T extends Json>(value: T): T {
  const hide = (one: Json): Json => {
    if (typeof one === 'string') return signsIn(one).reduceRight((text, { start, end }) => `${text.slice(0, start)}•••${text.slice(end)}`, one)
    if (Array.isArray(one)) return one.map(hide)
    return one !== null && typeof one === 'object' ? Object.fromEntries(Object.entries(one).map(([name, of]) => [name, hide(of)])) : one
  }
  return hide(value) as T
}

/** Without the addresses that the rules of the area have taken out of the text. */
const stillIn = ({ foreign }: Pick<AskedMail, 'foreign'>, text: string): Pick<AskedMail, 'foreign'> => (foreign === undefined ? {} : { foreign: foreign.filter((address) => text.includes(address)) })

/**
 * The words of an email and of the page leave the company, so they go through the checks of the area before anything of them is kept. When a
 * rule refuses them or wants a person to look first, nobody outside is asked, and the people of the area get the email that only says that something waits.
 */
export async function lookedAt<R extends With>(deps: Pick<PeopleDeps, 'content' | 'outside' | 'classes'>, { areaId, caseId, runId }: RunScope, request: R): Promise<Looked<R>> {
  const { mail, outside, ...rest } = request
  if (!mail && !outside) return { request, note: null }
  const without = { request: rest as unknown as R, note: null }
  if (!deps.outside?.isOn(areaId)) return without
  const ofClass = (await deps.classes?.whyNoSystem(areaId, { runId }, MAIL)) ?? null
  if (ofClass !== null) return { ...without, note: { verdict: 'refuse', found: [], marks: [], raisesApproval: false, gaps: [], refusedBy: { name: 'classes', reason: ofClass } } }
  const words = { mail: mail ? { subject: mail.subject, text: mail.text } : null, people: (outside?.people ?? []).map(({ subject, text, page, fields, facts }) => ({ subject, text, page, fields: fields ?? null, ...(facts && { facts }) })) }
  const { value, ...note } = await deps.content.check({ areaId, caseId, place: 'to_system', value: words as unknown as JsonObject, about: { run: runId } })
  // nobody can be asked whether it may leave: whoever decides that is in the area, and gets the question itself
  if (note.verdict !== 'pass') return { ...without, note }
  const checked = withoutSigns(value) as unknown as { mail: Pick<AskedMail, 'subject' | 'text'> | null; people: Array<Pick<AskedOutside['people'][number], 'subject' | 'text' | 'page' | 'facts'> & { fields: AskedOutside['people'][number]['fields'] | null }> }
  return {
    note,
    request: {
      ...rest,
      ...(mail && { mail: { ...mail, ...checked.mail, ...stillIn(mail, checked.mail!.text) } }),
      ...(outside && { outside: { ...outside, people: outside.people.map((one, index) => { const { fields, ...said } = checked.people[index]!; return { ...one, ...said, ...(fields && { fields }), ...stillIn(one, withFacts(said.text, said.facts)) } }) } }),
    } as unknown as R,
  }
}

/** Writes down what the check has found in the words that leave, or in what somebody outside has written. */
export async function noteLooked(deps: Pick<PeopleDeps, 'record'>, tx: AreaTx, row: Waiting, note: ContentNote | null, place: 'to_system' | 'input' = 'to_system', /** Of one of several. */ outsideId?: string): Promise<void> {
  if (note === null || !saysSomething(note)) return
  const { eventKey, event } = noteEvent(row.requestKey, place, place === 'input' ? ofAnswer(note) : note)
  await deps.record.appendIn(tx, { scope: scopeOf(tx, row), eventKey: `${eventKey}:${place === 'input' ? 'outside' : 'mail'}${outsideId === undefined ? '' : `:${outsideId}`}`, actor: { kind: 'system' }, event })
}

export interface Known {
  /** Null: it is no address, or it is one that nobody knows any more. */
  to: Address | null
  name: string | null
}

/** Whom a question or an approval asks outside, with the words for each. The request of both has it at the same place. */
export const outsideOf = async ({ store }: Pick<PeopleDeps, 'store'>, areaId: string, { request }: Pick<Waiting, 'request'>): Promise<AskedOutside> => ((await store.load(areaId, request)) as unknown as { outside: AskedOutside }).outside

/** Somebody who was asked: as the request has them, or as a person of the area has added them. */
export function personAt({ people }: AskedOutside, { place, given }: Pick<OutsideRow, 'place' | 'given'>): AskedOutside['people'][number] {
  if (given === null) return people[place]!
  const { like, group, ...own } = given
  const { group: _, ...words } = people[like]!
  return { ...words, ...own, ...(group !== undefined && { group }) }
}

/** The true addresses and names: an area can hide both, and then the request has their signs. Ask this outside of a transaction. */
export async function addressesOf(deps: Pick<PeopleDeps, 'content'>, { areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, people: AskedOutside['people']): Promise<Known[]> {
  const given = people.map(({ email, name }) => ({ email, name }))
  const hides = signsIn(JSON.stringify(given)).length > 0
  const value = hides ? ((await deps.content.reveal?.({ areaId, caseId, value: given as unknown as Json[] }))?.value ?? given) : given
  return (value as unknown as typeof given).map(({ email, name }) => ({ to: addressOf(email), name: name !== null && signsIn(name).length === 0 ? name : null }))
}

export const newLink = (keys: OutsideParts['keys'], areaId: string, id: string): SealedSecret => sealSecret(keys, ['outside_link', areaId, id], randomBytes(32).toString('base64url'))

/** Whether somebody at this address may be asked at this moment. Null: they may. */
export async function whyNotAsked(deps: Pick<PeopleDeps, 'outside'>, tx: AreaTx, { to }: Known, row: Waiting, pkg: string): Promise<NotAsked | null> {
  if (to === null) return 'address'
  if (deps.outside!.isInTests) return null
  const allowed = await getOutsideDomain(tx, to.domain)
  if (allowed === null || (allowed.packages !== null && !allowed.packages.includes(pkg))) return 'domain'
  // who has a role here answers with it, and whoever wanted something cannot approve it from outside either
  if (row.neverBy.includes(keyOfAddress(to.address)) || (await isOfArea(tx, to.address, 'notBy' in row ? row.notBy : []))) return 'account'
  if (await deps.outside!.refusesLetters?.(tx, to.address)) return 'said_no'
  return deps.outside!.sends ? null : 'no_mail'
}

const SAYS: Record<NotAsked, (domain: string) => string> = {
  address: () => 'There is no email address that can be used.',
  twice: () => 'The same address stands there twice.',
  domain: (domain) => `This area does not let it ask people at "${domain}". An administrator allows that on the page "People outside".`,
  account: () => 'This person has an account here, or must not decide about this. So they are not asked from outside.',
  no_mail: () => 'The settings of the Runtime name no mail server, so nobody gets an email.',
  said_no: () => 'They have said that no agent writes to them.',
  content: () => 'The rules of the area for what leaves do not let the words of the email go out.',
}
/** The operators hear once for each package and each reason that somebody outside was not asked. People of the area are asked in their place. */
export async function tellNotAsked(tx: AreaTx, pkg: string, why: NotAsked, domain: string, at: Date): Promise<void> {
  if (why === 'twice') return
  await addTrouble(tx, { code: 'outside.not_asked', about: { package: pkg, why, ...(why === 'domain' && { domain }) }, message: `"${pkg}" wanted to ask somebody outside the company, and did not. ${SAYS[why](domain)} People of the area are asked in their place.`, at })
}

/** Asks those outside whom the package names and the area allows. Returns whether anybody of them was asked. */
export async function askOutside(deps: PeopleDeps, tx: AreaTx, row: Waiting, asked: AskedOutside, known: readonly Known[], until: Date, now: Date): Promise<boolean> {
  const { outside, record } = deps
  if (!outside) return false
  const pkg = await packageBehind(tx, row.runId)
  const { enough } = asked
  const ids = asked.people.map(() => Bun.randomUUIDv7())
  const first = firstWithAddress(known)
  const times = timesFor(asked, now, until, timesIn(deps, tx.area)(row.clock))
  for (const [place, person] of asked.people.entries()) {
    const [one, id] = [known[place]!, ids[place]!]
    const isTwice = first[place] !== place
    const why = isTwice ? 'twice' : await whyNotAsked(deps, tx, one, row, pkg)
    await addOutside(tx, {
      id, about: kindOf(row), aboutId: row.id, place, at: now, endsAt: times.endsAt, is: why === null ? { link: newLink(outside.keys, tx.area, id), remindAt: times.remindAt } : { why },
      ...(enough !== undefined && { enough, group: person.group }), ...(isTwice && { sameAs: ids[first[place]!]! }),
    })
    await noteAsked({ record }, tx, row, { id, person, until: times.endsAt, link: 1, by: null, refused: why, ...(enough !== undefined && { group: person.group ?? null }) })
    if (why === null) await addOutsideMail(tx, { outsideId: id, kind: 'asked', linkNumber: 1 }, now)
    else await tellNotAsked(tx, pkg, why, one.to?.domain ?? '', now)
  }
  await lookWhetherEnough(tx, row)
  return await isOpenOutside(tx, row)
}

export interface AskedNow {
  id: string
  person: AskedOutside['people'][number]
  until: Date
  link: number
  by: string | null
  refused: NotAsked | null
  /** With one of these two it is one of several, or somebody who was added. */
  group?: string | null
  insteadOf?: string | null
}
export async function noteAsked({ record }: Pick<PeopleDeps, 'record'>, tx: AreaTx, row: Waiting, { id, person, until, link, by, refused, group, insteadOf }: AskedNow): Promise<void> {
  const said = { type: 'outside.asked', outsideId: id, about: kindOf(row), askedId: row.id, address: person.email, name: person.name, language: person.language, until: until.toISOString(), link, by } as const
  const ofSeveral = { group: group ?? null, insteadOf: insteadOf ?? null }
  await record.appendIn(tx, {
    scope: scopeOf(tx, row), eventKey: `outside.asked:${id}:${link}`, actor: by === null ? { kind: 'system' } : { kind: 'person', id: by },
    // the newest version only where it says what the ones before cannot
    event: refused === 'said_no' ? { ...said, v: 3, refused, ...ofSeveral } : group === undefined && insteadOf === undefined ? { ...said, v: 1, refused } : { ...said, v: 2, refused, ...ofSeveral },
  })
}

/** For each place the first one with the same address. One that is no address is nobody else's. */
function firstWithAddress(known: readonly Known[]): number[] {
  const seen = new Map<string, number>()
  return known.map(({ to }, place) => {
    const address = to?.address.toLowerCase()
    if (address === undefined) return place
    if (!seen.has(address)) seen.set(address, place)
    return seen.get(address)!
  })
}

/** The fewest people outside who have to say yes, for the record. Null: the first answer counts. */
export function outsideNeeded(asked: AskedOutside | undefined, known: readonly Known[]): number | null {
  if (asked?.enough === undefined) return null
  const first = firstWithAddress(known)
  return fewestYes(asked.enough, asked.people.filter((_, place) => asked.enough === 'each_group' || first[place] === place).map(({ group }) => ({ group: group ?? null })))
}

/**
 * Until when a link is good that goes out now, and when its reader is reminded. `until`: nobody can answer longer than that. `times`: which part of the time
 * counts, as for the question itself.
 */
export function timesFor({ remindMs, endMs }: Pick<AskedOutside, 'remindMs' | 'endMs'>, now: Date, until: Date, times: AnswerTimes = ALL_TIME): { endsAt: Date; remindAt: Date } {
  const endsAt = endMs === undefined ? until : new Date(Math.min(until.getTime(), times.later(now, endMs).getTime()))
  const remindAt = remindMs === undefined ? endsAt : times.later(now, remindMs)
  return { endsAt, remindAt: remindAt < endsAt ? remindAt : times.middle(now, endsAt) }
}

// --- Several of them (STP-3) -----------------------------------------------------------------------------------------------------------------

export interface Stands {
  enough: NonNullable<OutsideRow['enough']>
  /** Everybody who counts, each address once: whoever took the place of another one stands for both. */
  all: OneAsked[]
  how: HowItStands
  /** Those who can still answer are enough to settle it. */
  canSettle: boolean
}

/** How it stands among those outside, from their rows. Null: no rule says how many of them have to say yes, so the first answer counts. */
export function standsOf(rows: readonly OutsideRow[]): Stands | null {
  const enough = rows[0]?.enough ?? null
  if (enough === null) return null
  const byId = new Map(rows.map((one) => [one.id, one]))
  const replaced = new Set(rows.flatMap(({ insteadOf }) => insteadOf ?? []))
  /** The one who took the place of the first one with this address, if somebody did. */
  const speaks = (one: OutsideRow): OutsideRow => {
    const same = one.sameAs === null ? one : (byId.get(one.sameAs) ?? one)
    const next = rows.find(({ insteadOf }) => insteadOf === same.id)
    return next === undefined ? same : speaks(next)
  }
  const all = rows.filter(({ id, sameAs }) => !replaced.has(id) && (sameAs === null || enough === 'each_group')).map((one): OneAsked => {
    const { said, state } = speaks(one)
    return { group: one.group, is: said ?? (state === 'asked' ? 'open' : 'gone') }
  })
  return { enough, all, how: howItStands(enough, all), canSettle: howItStands(enough, all.map((one) => (one.is === 'open' ? { ...one, is: 'yes' } : one))).kind === 'reached' }
}

/** Keeps in the rows whether those who can still answer are enough: people of the area are asked while they are not. */
export async function lookWhetherEnough(tx: AreaTx, row: Waiting): Promise<void> {
  const stands = standsOf(await listOutside(tx, kindOf(row), row.id))
  if (stands) await noteCanSettle(tx, kindOf(row), row.id, stands.canSettle)
}

/** After the word of one of several: with one of each group, the others of a settled group are asked no more. Returns how it stands. Null: the first answer counts. */
export async function countOutside(deps: Pick<PeopleDeps, 'record'>, tx: AreaTx, row: Waiting, now: Date): Promise<HowItStands | null> {
  const rows = await listOutside(tx, kindOf(row), row.id, { hold: true })
  const stands = standsOf(rows)
  if (stands?.how.kind === 'open') for (const one of rows) if (one.state === 'asked' && !isStillNeeded(stands.enough, one.group, stands.all)) await endOne(deps, tx, row, one, { state: 'not_needed' }, now)
  return stands?.how ?? null
}

/** Whether those outside can still settle this. */
export async function isOpenOutside(tx: AreaTx, row: Waiting): Promise<boolean> {
  return (await listOutside(tx, kindOf(row), row.id)).some(({ state, canSettle }) => state === 'asked' && canSettle)
}

/** Ends one invitation, with its event. Whoever got an email hears that their answer is not needed when it was taken back. */
export async function endOne(deps: Pick<PeopleDeps, 'record'>, tx: AreaTx, row: Waiting, one: OutsideRow, end: { state: Exclude<OutsideState, 'asked' | 'answered'>; by?: string; why?: NotAsked }, now: Date): Promise<void> {
  await endOutside(tx, one.id, { ...end, at: now })
  await deps.record.appendIn(tx, {
    scope: scopeOf(tx, row), eventKey: `outside.ended:${one.id}:${one.linkNumber}`,
    actor: end.by !== undefined ? { kind: 'person', id: end.by } : end.state === 'closed' ? { kind: 'person', id: outsidePerson(one.id) } : { kind: 'system' },
    event: { type: 'outside.ended', v: 1, outsideId: one.id, result: end.state, by: end.by ?? null },
  })
  // one of several hears that it is settled. Where the first answer counts, nobody hears that somebody else was faster, as before
  const tells = end.state === 'taken_back' ? end.state : end.state === 'not_needed' && one.enough !== null ? 'settled' : null
  if (tells !== null && (await listOutsideMails(tx, [one.id])).some(({ result, begun }) => result === 'sent' || (begun && result === null))) await addOutsideMail(tx, { outsideId: one.id, kind: tells, linkNumber: one.linkNumber }, now)
}

/** What one of several has said, or that somebody does not answer the question. `kept`: the form and the reason, as they stand in the row. */
export interface Word {
  said: 'yes' | 'no'
  answer: Json
  reason: string | null
  kept: Kept
}

/** They have answered. `address`: as the request has it, which can be a sign. */
export async function answeredOutside(deps: Pick<PeopleDeps, 'record'>, tx: AreaTx, row: Waiting, one: OutsideRow, address: string, saw: string, now: Date, { word, turn = 0 }: { word?: Word | undefined; /** Of their words, when they have taken one back. */ turn?: number } = {}): Promise<void> {
  await endOutside(tx, one.id, { state: 'answered', at: now })
  if (word) await noteOutsideWord(tx, { id: one.id, runId: row.runId }, { said: word.said, answer: word.kept })
  const said = { type: 'outside.answered', outsideId: one.id, address, openedAt: (one.openedAt ?? now).toISOString(), saw } as const
  await deps.record.appendIn(tx, {
    scope: scopeOf(tx, row), eventKey: `outside.answered:${one.id}${turn === 0 ? '' : `:${turn}`}`, actor: { kind: 'person', id: outsidePerson(one.id) },
    event: word ? { ...said, v: 2, about: kindOf(row), askedId: row.id, said: word.said, answer: word.answer, reason: word.reason } : { ...said, v: 1 },
  })
}

/** The question or the approval is over, so nobody outside can answer it any more. */
export async function closeOutside(deps: Pick<PeopleDeps, 'record'>, tx: AreaTx, row: Waiting, state: 'not_needed' | 'taken_back' | 'over', now: Date): Promise<void> {
  for (const one of await listOutside(tx, kindOf(row), row.id, { hold: true })) if (one.state === 'asked') await endOne(deps, tx, row, one, { state }, now)
}
