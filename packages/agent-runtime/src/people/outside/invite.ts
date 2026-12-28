/**
 * Who outside the company is asked, and when nobody of them can answer any more (docs/agents/outside-answers.md). Everything here works inside
 * the transaction of its caller, which holds the row of the question or of the approval.
 */
import { randomBytes } from 'node:crypto'
import { type ContentNote, noteEvent, ofAnswer, saysSomething } from '../../content-checks/note.ts'
import type { ApprovalRequest, AskedMail, AskedOutside, Json, JsonObject, NotAsked, QuestionRequest, RunScope } from '../../contracts/index.ts'
import { signsIn } from '../../content-checks/signs.ts'
import { type SealedSecret, sealSecret } from '../../secrets/stored.ts'
import {
  addOutside, addOutsideMail, addTrouble, endOutside, getOutsideDomain, getOutsideRules, isOfArea, listOutside, listOutsideMails, outsidePerson, packageBehind,
  type ApprovalRow, type AreaTx, type InboxKind, type OutsideRow, type OutsideState, type QuestionRow,
} from '../../store/index.ts'
import { type OutsideParts, type PeopleDeps, scopeOf } from '../deps.ts'
import { addressOf, type Address } from './address.ts'

/** What waits for an answer: an approval or a question. */
export type Waiting = ApprovalRow | QuestionRow
export const kindOf = (row: Waiting): InboxKind => ('peopleNeeded' in row ? 'approval' : 'question')
type With = Pick<QuestionRequest | ApprovalRequest, 'mail' | 'outside'>

/** Whether an area lets every one of these kinds of values stand in an email now. */
export async function allowsInMail(deps: Pick<PeopleDeps, 'outside'>, tx: AreaTx, kinds: readonly string[]): Promise<boolean> {
  if (!deps.outside?.isOn(tx.area)) return false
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

/**
 * The words of an email and of the page leave the company, so they go through the checks of the area before anything of them is kept. When a
 * rule refuses them or wants a person to look first, nobody outside is asked, and the people of the area get the email that only says that something waits.
 */
export async function lookedAt<R extends With>(deps: Pick<PeopleDeps, 'content' | 'outside'>, { areaId, caseId, runId }: RunScope, request: R): Promise<Looked<R>> {
  const { mail, outside, ...rest } = request
  if (!mail && !outside) return { request, note: null }
  const without = { request: rest as unknown as R, note: null }
  if (!deps.outside?.isOn(areaId)) return without
  const words = { mail: mail ? { subject: mail.subject, text: mail.text } : null, people: (outside?.people ?? []).map(({ subject, text, page, fields }) => ({ subject, text, page, fields: fields ?? null })) }
  const { value, ...note } = await deps.content.check({ areaId, caseId, place: 'to_system', value: words as unknown as JsonObject, about: { run: runId } })
  // nobody can be asked whether it may leave: whoever decides that is in the area, and gets the question itself
  if (note.verdict !== 'pass') return { ...without, note }
  const checked = withoutSigns(value) as unknown as { mail: Pick<AskedMail, 'subject' | 'text'> | null; people: Array<Pick<AskedOutside['people'][number], 'subject' | 'text' | 'page'> & { fields: AskedOutside['people'][number]['fields'] | null }> }
  return {
    note,
    request: {
      ...rest,
      ...(mail && { mail: { ...mail, ...checked.mail } }),
      ...(outside && { outside: { ...outside, people: outside.people.map((one, index) => { const { fields, ...said } = checked.people[index]!; return { ...one, ...said, ...(fields && { fields }) } }) } }),
    } as unknown as R,
  }
}

/** Writes down what the check has found in the words that leave, or in what somebody outside has written. */
export async function noteLooked(deps: Pick<PeopleDeps, 'record'>, tx: AreaTx, row: Waiting, note: ContentNote | null, place: 'to_system' | 'input' = 'to_system'): Promise<void> {
  if (note === null || !saysSomething(note)) return
  const { eventKey, event } = noteEvent(row.requestKey, place, place === 'input' ? ofAnswer(note) : note)
  await deps.record.appendIn(tx, { scope: scopeOf(tx, row), eventKey: `${eventKey}:${place === 'input' ? 'outside' : 'mail'}`, actor: { kind: 'system' }, event })
}

export interface Known {
  /** Null: it is no address, or it is one that nobody knows any more. */
  to: Address | null
  name: string | null
}

/** Whom a question or an approval asks outside, with the words for each. The request of both has it at the same place. */
export const outsideOf = async ({ store }: Pick<PeopleDeps, 'store'>, areaId: string, { request }: Pick<Waiting, 'request'>): Promise<AskedOutside> => ((await store.load(areaId, request)) as unknown as { outside: AskedOutside }).outside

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
  if (await isOfArea(tx, to.address, 'notBy' in row ? row.notBy : [])) return 'account'
  return deps.outside!.sends ? null : 'no_mail'
}

const SAYS: Record<NotAsked, (domain: string) => string> = {
  address: () => 'There is no email address that can be used.',
  twice: () => 'The same address stands there twice.',
  domain: (domain) => `This area does not let it ask people at "${domain}". An administrator allows that on the page "People outside".`,
  account: () => 'This person has an account here, so they are asked with a role and not from outside.',
  no_mail: () => 'The settings of the Runtime name no mail server, so nobody gets an email.',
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
  const seen = new Set<string>()
  const scope = scopeOf(tx, row)
  for (const [place, person] of asked.people.entries()) {
    const one = known[place]!
    const id = Bun.randomUUIDv7()
    const address = one.to?.address.toLowerCase() ?? ''
    const why = seen.has(address) && one.to ? 'twice' : await whyNotAsked(deps, tx, one, row, pkg)
    seen.add(address)
    await addOutside(tx, { id, about: kindOf(row), aboutId: row.id, place, at: now, endsAt: until, is: why === null ? { link: newLink(outside.keys, tx.area, id), remindAt: middle(now, until) } : { why } })
    await record.appendIn(tx, {
      scope, eventKey: `outside.asked:${id}:1`, actor: { kind: 'system' },
      event: { type: 'outside.asked', v: 1, outsideId: id, about: kindOf(row), askedId: row.id, address: person.email, name: person.name, language: person.language, until: until.toISOString(), link: 1, by: null, refused: why },
    })
    if (why === null) await addOutsideMail(tx, { outsideId: id, kind: 'asked', linkNumber: 1 }, now)
    else await tellNotAsked(tx, pkg, why, one.to?.domain ?? '', now)
  }
  return (await listOutside(tx, kindOf(row), row.id)).some(({ state }) => state === 'asked')
}

export const middle = (from: Date, to: Date): Date => new Date(from.getTime() + Math.floor((to.getTime() - from.getTime()) / 2))

/** Whether somebody outside can still answer this. */
export async function isOpenOutside(tx: AreaTx, row: Waiting): Promise<boolean> {
  return (await listOutside(tx, kindOf(row), row.id)).some(({ state }) => state === 'asked')
}

/** Ends one invitation, with its event. Whoever got an email hears that their answer is not needed when it was taken back. */
export async function endOne(deps: Pick<PeopleDeps, 'record'>, tx: AreaTx, row: Waiting, one: OutsideRow, end: { state: Exclude<OutsideState, 'asked' | 'answered'>; by?: string; why?: NotAsked }, now: Date): Promise<void> {
  await endOutside(tx, one.id, { ...end, at: now })
  await deps.record.appendIn(tx, {
    scope: scopeOf(tx, row), eventKey: `outside.ended:${one.id}:${one.linkNumber}`,
    actor: end.by !== undefined ? { kind: 'person', id: end.by } : end.state === 'closed' ? { kind: 'person', id: outsidePerson(one.id) } : { kind: 'system' },
    event: { type: 'outside.ended', v: 1, outsideId: one.id, result: end.state, by: end.by ?? null },
  })
  if (end.state === 'taken_back' && (await listOutsideMails(tx, [one.id])).some(({ result, begun }) => result === 'sent' || (begun && result === null))) await addOutsideMail(tx, { outsideId: one.id, kind: 'taken_back', linkNumber: one.linkNumber }, now)
}

/** They have answered. `address`: as the request has it, which can be a sign. */
export async function answeredOutside(deps: Pick<PeopleDeps, 'record'>, tx: AreaTx, row: Waiting, one: OutsideRow, address: string, saw: string, now: Date): Promise<void> {
  await endOutside(tx, one.id, { state: 'answered', at: now })
  await deps.record.appendIn(tx, {
    scope: scopeOf(tx, row), eventKey: `outside.answered:${one.id}`, actor: { kind: 'person', id: outsidePerson(one.id) },
    event: { type: 'outside.answered', v: 1, outsideId: one.id, address, openedAt: (one.openedAt ?? now).toISOString(), saw },
  })
}

/** The question or the approval is over, so nobody outside can answer it any more. */
export async function closeOutside(deps: Pick<PeopleDeps, 'record'>, tx: AreaTx, row: Waiting, state: 'not_needed' | 'taken_back' | 'over', now: Date): Promise<void> {
  for (const one of await listOutside(tx, kindOf(row), row.id, { hold: true })) if (one.state === 'asked') await endOne(deps, tx, row, one, { state }, now)
}
