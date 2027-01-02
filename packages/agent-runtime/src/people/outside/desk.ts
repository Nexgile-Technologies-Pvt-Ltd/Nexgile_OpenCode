/**
 * The page of somebody outside the company (FLW-9): one question or one approval, for one person, until one moment. docs/agents/outside-answers.md
 *
 * A link alone answers nothing and says nothing about the case. It lets its reader ask for a code, which goes to the address that was asked, and
 * the right code opens the page in one browser. So an email that was passed on, or that a program opened, does nothing.
 */
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { readColour, textsOf, wordsOn, writeColour } from '@nexgile/agent-spec/mail-designs'
import { isStillNeeded, type MailLanguage } from '@nexgile/agent-spec/mails'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { digitsIn } from '@nexgile/agent-spec/signs'
import { pause } from '../../clock/index.ts'
import type { ApprovalRequest, AskedOutside, Clock, Json, JsonObject, NotAsked, Question } from '../../contracts/index.ts'
import { isForTests } from '../../for-tests/index.ts'
import type { DesignInUse } from '../../mail-designs/index.ts'
import { openSecret } from '../../secrets/stored.ts'
import {
  cameAgainOf, countOutsideTry, dropOutsideCode, getArea, getFile, getOutside, getQuestionFile, listCameAgain, listDecisions, listOutside, listOutsideWords, listQuestionFiles, noteOutsideCode, openOutside, outsideMailArrived, outsidePerson, packageBehind, renewOutside, sha256, addOutside, addOutsideMail, excludeFromApproval,
  type ApprovalRow, type AreaTx, type FileRow, type GivenOutside, type InboxKind, type OutsideRow, type QuestionFile,
} from '../../store/index.ts'
import type { PostgresApprovals } from '../approvals.ts'
import { type OutsideParts, type PeopleDeps, scopeOf, timesIn } from '../deps.ts'
import type { Mailer } from '../mail/mailer.ts'
import { failureOf } from '../mail/outbox.ts'
import { replyToOf } from '../mail/reply.ts'
import type { PostgresQuestions } from '../questions.ts'
import { contentRefused, MAY_NOT, refused, type Refused, sentenceProblem } from '../refusals.ts'
import { askedIn } from '../signals.ts'
import { mayDecideNow } from '../sight.ts'
import { personIn } from '../testers.ts'
import { withFacts } from '../asked-words.ts'
import { addressOf, masked } from './address.ts'
import { isDecided, votesOf } from '../change.ts'
import { addressesOf, endOne, kindOf, newLink, lookWhetherEnough, noteAsked, outsideOf, personAt, standsOf, timesFor, type Known, type Waiting, whyNotAsked } from './invite.ts'
import { askInstead, endUnlessAllowed, failOutside, type Held, hold, stepOutside, waitingFor } from './steps.ts'
import { codeMail } from './words.ts'

const MINUTE = 60_000
/** So long a code opens the page. */
export const CODE_MS = 15 * MINUTE
export const CODES_PER_HOUR = 5
/** How long the page stays open in the browser that has typed the code. */
export const OPEN_MS = 60 * MINUTE
/** From so many wrong codes and links on, each next try waits, twice as long each time. */
export const FREE_TRIES = 5
export const FIRST_WAIT_MS = 30_000
/** With so many, the link is closed. */
export const MOST_CODE_TRIES = 10
/** The page does not wait longer for a mail server. The email is on its way then. */
const MOST_SENDING_MS = 20_000

/**
 * - `replaced`: there is a newer link, and it was sent
 * - `closed`: it opens for nobody any more. Whoever asked can send a new one
 */
export type Standing = 'open' | 'answered' | 'not_needed' | 'taken_back' | 'over' | 'replaced' | 'closed'

/** What of the design of the email stands on the page too (STP-3): the colours, the logo, and what stands above and below. */
export interface PageDesign {
  /** `words`: what can be read best on it. */
  colours: { header: string; headerWords: string; button: string; buttonWords: string }
  /** Inside the page, as in the email: `data:image/png;base64,…`. */
  logo: { address: string; alt: string; width: number } | null
  header: string
  footer: string
}

/** What the link shows without a code: nothing of the case, and of the address only enough to look into the right mailbox. */
export interface Door {
  standing: Standing
  language: MailLanguage
  /** `isForTests`: the settings say that the area is there for tests, so nothing is asked in earnest. `replyTo`: who reads an answer by email. Nobody without it. */
  area: { name: string; timeZone: string; isForTests?: true; replyTo?: string }
  address: string | null
  until: Date | null
  /** Null: the page looks as it always did. */
  design: PageDesign | null
}

export interface Page extends Omit<Door, 'address'> {
  about: InboxKind
  name: string | null
  /** The title of the package. */
  from: string
  text: string
  /** What it is about, one line for each. */
  facts: Array<{ label: string; value: string }>
  /** Which answer of the form is a yes, for the two links of the email. Null: nobody has named one, or it is no question. */
  yes: { field: string; is: string } | null
  /** They can say that they do not answer the question, without the form. */
  mayDecline: boolean
  /** What stands on the button of the email, and on the link for whoever says no, for the page behind it. */
  words: { yes: string | null; no: string | null }
  /** Of a question. */
  form: { form: JsonObject; details: NonNullable<Question['request']['details']>; words: NonNullable<AskedOutside['people'][number]['fields']> } | null
  /** What they may open. */
  files: Array<Pick<QuestionFile, 'id' | 'name' | 'type' | 'size'>>
  /** What they have given for a field, before they answer. */
  given: QuestionFile[]
  /**
   * Of an approval: something else came for the case after the work had begun, the last time then. Only that stands there, and not what it says: whoever works here has to read it first. They send
   * `came` with a yes. Null: nothing came.
   */
  cameAgain: { came: number; at: Date } | null
  /** So long this browser may show it. */
  openUntil: Date
  answered: { at: Date; answer: 'yes' | 'no' | null; reason: string | null } | null
  /** They can take back their yes or no, because nothing has come of it. `until`: then it counts. Null: nobody knows when, such as while others have not answered. */
  takeBack: { until: Date | null } | null
  /** So many seconds after their yes or no to an approval it counts, and until then they can take it back. 0: at once. */
  takeBackSeconds: number
}

type AnswerFile = NonNullable<Awaited<ReturnType<typeof getQuestionFile>>>
export type FileOfPage = { kind: 'start'; file: FileRow } | { kind: 'answer'; file: AnswerFile }

type Link = { areaId: string; id: string; number: number; secret: string }
type Session = { areaId: string; id: string; session: string }

export type CodeSent = { kind: 'sent'; until: Date } | { kind: 'wait'; until: Date } | { kind: 'not_sent' } | { kind: 'ended' } | { kind: 'unknown' }
export type Opened = { kind: 'opened'; session: string; until: Date } | { kind: 'wrong'; left: number; wait: Date | null } | { kind: 'wait'; until: Date } | { kind: 'no_code' } | { kind: 'ended' } | { kind: 'unknown' }
/** `late`: somebody was first, or the time is over. */
export type OutsideAnswer = { kind: 'taken' } | { kind: 'late' } | Refused | { kind: 'signed_out' }
export type Renewed = { kind: 'done' } | { kind: 'late' } | { kind: 'not_asked'; why: NotAsked } | { kind: 'unknown' }

/** Somebody whom a person of the area asks too, or in the place of one who was not reached. `language`: of one of the emails that were written. */
export interface NewPerson {
  email: string
  name: string | null
  language: MailLanguage
  group: string | null
  insteadOf: string | null
}
/** `many`: no more can be asked about one thing. */
export type Added = { kind: 'done'; id: string } | { kind: 'late' } | { kind: 'many' } | { kind: 'not_asked'; why: NotAsked } | { kind: 'unknown' } | Refused

const isSame = (one: string, other: string): boolean => timingSafeEqual(Buffer.from(sha256(one)), Buffer.from(sha256(other)))

/** What a stranger hears about an invitation. Why it was closed is a matter of the area. */
export function standingOf({ state, endsAt }: Pick<OutsideRow, 'state' | 'endsAt'>, now: Date): Standing {
  if (state === 'asked') return endsAt <= now ? 'over' : 'open'
  return state === 'not_delivered' || state === 'not_allowed' ? 'closed' : state
}

/** Whether somebody who has answered can take it back. A question ends with its answer, and an approval counts after some seconds, or waits for others. */
function takesBack(row: Waiting, { endsAt }: Pick<OutsideRow, 'endsAt'>, now: Date): Page['takeBack'] {
  if (kindOf(row) !== 'approval' || row.state !== 'open' || endsAt <= now) return null
  const until = (row as ApprovalRow).countsAt ?? (row as ApprovalRow).goesAt
  return until !== null && until <= now ? null : { until }
}

function pageDesign(used: DesignInUse | null, language: MailLanguage): PageDesign | null {
  if (used === null) return null
  const { design } = used
  const { logo, colours: { header, button } } = design
  const wordsFor = (colour: string): string => writeColour(wordsOn(readColour(colour)!))
  return { colours: { header, headerWords: wordsFor(header), button, buttonWords: wordsFor(button) }, logo: logo ? { address: `data:${logo.type};base64,${logo.data}`, alt: logo.alt, width: logo.width } : null, ...textsOf(design, language) }
}

/** A question whose form has no answer that is a no: whoever cannot answer it says so, and the others are asked still. */
const mayDecline = ({ enough, yes, design }: AskedOutside, { no }: AskedOutside['people'][number]): boolean => yes === undefined && (enough !== undefined || design !== undefined || no !== undefined)

/** Whether a new link would change anything. Where the first answer from outside counts, one is enough, also when people here have to say yes after it. */
export function mayRenew(row: Pick<Waiting, 'state' | 'endsAt'> & { goesAt?: Date | null; countsAt?: Date | null }, one: OutsideRow, all: readonly OutsideRow[], now: Date): boolean {
  if (row.state !== 'open' || isDecided(row) || row.endsAt <= now || one.state === 'not_needed' || one.state === 'answered' || all.some(({ insteadOf }) => insteadOf === one.id)) return false
  const stands = standsOf(all)
  return stands === null ? !all.some(({ state, said }) => state === 'answered' && said !== 'no') : isStillNeeded(stands.enough, one.group, stands.all)
}

export interface DeskParts {
  questions: Pick<PostgresQuestions, 'answerOutside' | 'addFile'>
  approvals: Pick<PostgresApprovals, 'decideOutside' | 'mayTakeBackFor' | 'takeBackOutside'>
  /** Null: the settings name no mail server. */
  mailer: Pick<Mailer, 'send'> | null
}

export class OutsideDesk {
  constructor(private readonly deps: PeopleDeps & { outside: OutsideParts; clock: Pick<Clock, 'now' | 'waitUntil'> }, private readonly parts: DeskParts) {}

  /** What the page behind a link says before the code. Null: there is no such link, whatever is wrong with it. */
  async look(link: Link): Promise<Door | null> {
    const found = await this.behind(link.areaId, link.id)
    const isRight = found && this.isLink(found.one, link)
    // it counts nowhere: nobody guesses 32 bytes, and a mail system that writes the address anew, such as in small letters, and opens it ten times must not close the link of the person
    if (!found || isRight === false) return null
    const { one, person, known, area } = found
    const design = pageDesign(await this.designFor(link.areaId, found.asked), person.language)
    if (isRight === 'older') return { standing: 'replaced', language: person.language, area, address: null, until: null, design }
    const standing = standingOf(one, this.deps.clock.now())
    return { standing, language: person.language, area, address: known.to && standing === 'open' ? masked(known.to.address) : null, until: one.endsAt, design }
  }

  /** Sends a code to the address that was asked, and to no other. */
  async sendCode(link: Link): Promise<CodeSent> {
    const { deps, parts: { mailer } } = this
    const found = await this.behind(link.areaId, link.id)
    if (!found || this.isLink(found.one, link) !== true) return { kind: 'unknown' }
    const { known, person, area, asked, row } = found
    const code = String(randomInt(1_000_000)).padStart(6, '0')
    const hash = sha256(`${link.secret}:${code}`)
    const ready = await this.change(link, async (tx, held, now): Promise<CodeSent> => {
      const { one } = held
      if (standingOf(one, now) !== 'open' || (await endUnlessAllowed(deps, tx, held, known, now)) !== null) return { kind: 'ended' }
      if (one.waitUntil !== null && one.waitUntil > now) return { kind: 'wait', until: one.waitUntil }
      const again = one.codeAt && new Date(one.codeAt.getTime() + MINUTE)
      if (again && again > now) return { kind: 'wait', until: again }
      const isNewHour = one.codesSince === null || now.getTime() - one.codesSince.getTime() >= 60 * MINUTE
      const since = isNewHour ? now : one.codesSince!
      const codes = isNewHour ? 1 : one.codes + 1
      if (codes > CODES_PER_HOUR) return { kind: 'wait', until: new Date(since.getTime() + 60 * MINUTE) }
      await noteOutsideCode(tx, one.id, { hash, at: now, codes, since })
      await outsideMailArrived(tx, one, now)
      return { kind: 'sent', until: new Date(now.getTime() + CODE_MS) }
    })
    if (ready.kind !== 'sent') return ready
    const over = new AbortController()
    const [mailId, used] = [Bun.randomUUIDv7(), await this.designFor(link.areaId, asked)]
    const below = await deps.outside!.belowEmails?.of({ areaId: link.areaId, caseId: row.caseId, releaseDigest: row.releaseDigest }, { text: '', to: [known.to!.address], language: person.language })
    const sending = this.send(mailer, { id: mailId, to: known.to!.address, ...codeMail({ language: person.language, code, minutes: CODE_MS / MINUTE, area: { ...area, below: below ?? null } }, used && { used, id: mailId }) }, link, hash).finally(() => over.abort())
    const went = await Promise.race([sending, pause(deps.clock, MOST_SENDING_MS, over.signal).then(() => true, () => sending)])
    return went ? ready : { kind: 'not_sent' }
  }

  /** The right code opens the page once, in the browser that gets what comes back. */
  async open({ code, ...link }: Link & { code: string }): Promise<Opened> {
    const { deps } = this
    return await this.change(link, async (tx, held, now): Promise<Opened> => {
      const { row, one } = held
      if (this.isLink(one, link) !== true) return { kind: 'unknown' }
      if (standingOf(one, now) !== 'open') return { kind: 'ended' }
      if (one.waitUntil !== null && one.waitUntil > now) return { kind: 'wait', until: one.waitUntil }
      if (one.codeHash === null || one.codeAt === null || now.getTime() - one.codeAt.getTime() >= CODE_MS) return { kind: 'no_code' }
      if (!isSame(one.codeHash, sha256(`${link.secret}:${digitsIn(code)}`))) return await this.wrong(tx, held, now)
      const session = randomBytes(32).toString('base64url')
      const until = new Date(now.getTime() + OPEN_MS)
      await openOutside(tx, one.id, { hash: sha256(session), until, at: now })
      await deps.record.appendIn(tx, {
        scope: scopeOf(tx, row), eventKey: `outside.opened:${one.id}:${one.codeAt.getTime()}`, actor: { kind: 'person', id: outsidePerson(one.id) },
        event: { type: 'outside.opened', v: 1, outsideId: one.id, codeSentAt: one.codeAt.toISOString() },
      })
      return { kind: 'opened', session, until }
    })
  }

  /** What stands on the page. Null: this browser has typed no code, or too long ago. */
  async page(session: Session): Promise<Page | null> {
    const { areaId, id } = session
    const { store, clock } = this.deps
    const found = await this.behind(areaId, id)
    if (!found || !this.isOpen(found.one, session.session)) return null
    const { row, one, person, known, area, asked } = found
    const standing = standingOf(one, clock.now())
    const who = outsidePerson(id)
    const isOpen = standing === 'open'
    const [given, files, decision, word, cameAgain] = await store.inArea(areaId, async (tx) => [
      one.about === 'question' && isOpen ? (await listQuestionFiles(tx, one.aboutId)).filter(({ personId }) => personId === who) : [],
      isOpen ? await this.filesOf(tx, row, asked) : [],
      one.about === 'approval' && standing === 'answered' ? votesOf(await listDecisions(tx, one.aboutId)).find((one) => one.person === who) : undefined,
      one.said === null ? undefined : (await listOutsideWords(tx, one.about, one.aboutId, row.runId)).find((word) => word.id === id),
      one.about === 'approval' && isOpen ? await lastCame(tx, row.runId) : null,
    ] as const, 'outside.page')
    // one of several, or somebody who does not answer the question: what they said stands in their own row
    const own = word && ((await store.load(areaId, word.answer)) as { reason: string | null })
    const question = isOpen && one.about === 'question' ? await askedIn(this.deps, areaId, row) : null
    return {
      standing, language: person.language, area, until: one.endsAt, design: pageDesign(await this.designFor(areaId, asked), person.language), about: one.about, name: known.name, from: asked.from, text: isOpen ? person.page : '', facts: isOpen ? (person.facts ?? []) : [],
      yes: (isOpen && question && asked.yes) || null, mayDecline: isOpen && question !== null && mayDecline(asked, person), words: { yes: person.button ?? null, no: person.no ?? null },
      form: question && { form: question.form, details: question.details ?? {}, words: person.fields ?? {} }, files, given, cameAgain, openUntil: one.sessionUntil!,
      answered: standing === 'answered' ? { at: one.endedAt!, answer: (one.about === 'approval' ? (one.said ?? (decision?.answer as 'yes' | 'no' | undefined)) : own?.reason != null ? 'no' : null) ?? null, reason: own?.reason ?? decision?.reason ?? null } : null,
      takeBack: standing === 'answered' ? takesBack(row, one, clock.now()) : null,
      takeBackSeconds: isOpen && one.about === 'approval' ? Math.round(this.parts.approvals.mayTakeBackFor(areaId, (await store.load(areaId, row.request)) as unknown as ApprovalRequest, row as ApprovalRow, clock.now()) / 1000) : 0,
    }
  }

  /** A file that they may open, or have given themselves: one with which the run began, or one that came with an answer. */
  async file(session: Session, fileId: string): Promise<FileOfPage | null> {
    const page = await this.page(session)
    if (!page?.files.some(({ id }) => id === fileId) && !page?.given.some(({ id }) => id === fileId)) return null
    return await this.deps.store.inArea(session.areaId, (tx) => fileOfPage(tx, fileId), 'outside.file')
  }

  async addFile(session: Session, file: { field: string; name: string; type: string; bytes: Uint8Array }): Promise<{ kind: 'taken'; file: QuestionFile } | Exclude<OutsideAnswer, { kind: 'taken' }>> {
    const one = await this.mayAnswer(session)
    if ('kind' in one) return one
    if (one.about !== 'question') return { kind: 'late' }
    return await this.parts.questions.addFile({ areaId: session.areaId, questionId: one.aboutId, outsideId: one.id, ...file })
  }

  /** The form of a question, or a yes or no. A no to a question says that they do not answer it. */
  async answer(session: Session, given: { form: JsonObject } | { answer: 'yes' | 'no'; reason: string | null; /** As their page had it. */ cameAgain?: number | undefined }): Promise<OutsideAnswer> {
    const page = await this.page(session)
    const one = await this.mayAnswer(session)
    if ('kind' in one) return one
    if (page === null) return { kind: 'signed_out' }
    const base = { areaId: session.areaId, outsideId: one.id, saw: sawOf(page) }
    if ('form' in given) return one.about === 'question' ? (await this.parts.questions.answerOutside({ ...base, questionId: one.aboutId, answer: given.form as Json })) : { kind: 'late' }
    if (one.about === 'approval') return await this.parts.approvals.decideOutside({ ...base, approvalId: one.aboutId, answer: given.answer, reason: given.reason, cameAgain: given.cameAgain ?? 0, mayTakeBack: true })
    return given.answer === 'no' && page.mayDecline ? await this.parts.questions.answerOutside({ ...base, questionId: one.aboutId, declines: given.reason ?? '' }) : { kind: 'late' }
  }

  /** They take back their yes or no, as long as nothing has come of it. */
  async takeBackAnswer({ areaId, id, session }: Session): Promise<OutsideAnswer> {
    const found = await this.behind(areaId, id)
    if (!found || !this.isOpen(found.one, session)) return { kind: 'signed_out' }
    return found.one.about === 'approval' ? await this.parts.approvals.takeBackOutside({ areaId, approvalId: found.one.aboutId, outsideId: id }) : { kind: 'late' }
  }

  // --- What people of the area do ----------------------------------------------------------------------------------------------------

  /** A new link, also after the old one was closed. `number`: of the link that the person has seen, so two who press at once send one email. */
  async renew({ areaId, id, number, person: by }: { areaId: string; id: string; number: number; person: string }): Promise<Renewed> {
    const { deps } = this
    const found = await this.behind(areaId, id)
    if (!found) return { kind: 'unknown' }
    const { known, person, asked } = found
    return await this.change({ areaId, id }, async (tx, { row, one }, now): Promise<Renewed> => {
      if (!mayRenew(row, one, await listOutside(tx, kindOf(row), row.id), now) || one.linkNumber !== number) return { kind: 'late' }
      const why = await whyNotAsked(deps, tx, known, row, await packageBehind(tx, row.runId))
      if (why !== null) return { kind: 'not_asked', why }
      const times = timesIn(deps, areaId)(row.clock)
      const { endsAt, remindAt } = one.endsAt > now ? timesFor({}, now, one.endsAt, times) : timesFor(asked, now, row.endsAt, times)
      await renewOutside(tx, id, { link: newLink(deps.outside.keys, areaId, id), at: now, remindAt, endsAt })
      await noteAsked(deps, tx, row, { id, person, until: endsAt, link: number + 1, by, refused: null, ...(one.enough !== null && { group: one.group }) })
      await addOutsideMail(tx, { outsideId: id, kind: 'again', linkNumber: number + 1 }, now)
      await lookWhetherEnough(tx, row)
      return { kind: 'done' }
    })
  }

  /**
   * One more person is asked, or another address for one who was not reached: they read the words that the package has in their language. The rules of
   * the area hold for them as for those whom the package names.
   *
   * Whoever does it for an approval cannot decide it any more: the word of somebody whom they have chosen, and their own, would be two of one person.
   */
  async add({ areaId, about, id, person: by, asks }: { areaId: string; about: InboxKind; id: string; person: string; asks: NewPerson }): Promise<Added> {
    const { deps } = this
    if (!deps.outside.isOn(areaId)) return { kind: 'unknown' }
    const row = await deps.store.inArea(areaId, (tx) => waitingFor(tx, { about, aboutId: id }), 'outside.get')
    if (row === null) return { kind: 'unknown' }
    const asked = await outsideOf(deps, areaId, row)
    // a question that asks nobody outside has no words for them
    const like = asked?.people.findIndex(({ language }) => language === asks.language) ?? -1
    if (like < 0) return { kind: 'unknown' }
    const [email, name, group] = [asks.email.trim(), asks.name?.trim() || null, asks.group?.trim() || null]
    const bad = [email, name].flatMap((text) => (text === null ? [] : (sentenceProblem(text) ?? [])))[0]
    if (bad) return bad
    if (addressOf(email) === null) return { kind: 'not_asked', why: 'address' }
    // what the area hides stands as a sign in the row and in the record, as the addresses of the package do
    const { value, ...note } = await deps.content.check({ areaId, caseId: row.caseId, place: 'input', value: { email, name }, about: { run: row.runId } })
    if (note.verdict === 'refuse') return contentRefused(note, null)
    const given: GivenOutside = { ...(value as { email: string; name: string | null }), language: asks.language, ...(group !== null && { group }), like }
    const known: Known = { to: addressOf(email), name }
    const others = await deps.store.inArea(areaId, (tx) => listOutside(tx, about, id), 'outside.others')
    const addresses = await addressesOf(deps, { areaId, caseId: row.caseId }, others.map((one) => personAt(asked, one)))

    return await deps.store.inArea(areaId, async (tx): Promise<Added> => {
      const now = deps.clock.now()
      const held = await waitingFor(tx, { about, aboutId: id }, 'wait')
      if (held === null) return { kind: 'unknown' }
      if ('peopleNeeded' in held) {
        const person = await personIn(tx, by)
        const may = person === null ? ({ may: false, why: 'not_here' } as const) : mayDecideNow(held, person)
        if (!may.may) return refused(may.why, MAY_NOT[may.why])
        if ((await listDecisions(tx, id)).some((said) => said.person === by && said.answer === 'yes')) return refused('said_before', 'You said yes already, so another person has to ask somebody more.')
      }
      const rows = await listOutside(tx, about, id, { hold: true })
      const stands = standsOf(rows)
      const groups = new Set(rows.flatMap((one) => one.group ?? []))
      if (group === null ? stands?.enough === 'each_group' : !groups.has(group)) return refused('unknown_group', 'Choose the group to which this person belongs.')
      const before = asks.insteadOf === null ? null : (rows.find((one) => one.id === asks.insteadOf) ?? null)
      const isOver = held.state !== 'open' || isDecided(held) || held.endsAt <= now || rows.length !== others.length || (stands === null ? rows.some(({ state, said }) => state === 'answered' && said !== 'no') : !isStillNeeded(stands.enough, group, [...stands.all, { group, is: 'open' }]))
      if (isOver || (asks.insteadOf !== null && (before === null || before.state === 'answered' || before.state === 'not_needed' || rows.some(({ insteadOf }) => insteadOf === before.id)))) return { kind: 'late' }
      if (before === null && rows.length - rows.filter(({ insteadOf }) => insteadOf !== null).length >= PACKAGE_LIMITS.outsidePeople) return { kind: 'many' }
      const isKnown = rows.some(({ state, id: other }, index) => addresses[index]!.to?.address.toLowerCase() === known.to!.address.toLowerCase() && (state === 'asked' || state === 'answered') && other !== before?.id)
      const why = isKnown ? 'twice' : await whyNotAsked(deps, tx, known, held, await packageBehind(tx, held.runId))
      if (why !== null) return { kind: 'not_asked', why }
      const newId = Bun.randomUUIDv7()
      const { endsAt, remindAt } = timesFor(asked, now, held.endsAt, timesIn(deps, areaId)(held.clock))
      if (before?.state === 'asked') await endOne(deps, tx, held, before, { state: 'taken_back', by }, now)
      await addOutside(tx, {
        id: newId, about, aboutId: id, place: Math.max(...rows.map(({ place }) => place)) + 1, at: now, endsAt, is: { link: newLink(deps.outside.keys, areaId, newId), remindAt },
        ...(stands && { enough: stands.enough, ...(group !== null && { group }) }), added: { given, by, insteadOf: before?.id ?? null },
      })
      await noteAsked(deps, tx, held, { id: newId, person: personAt(asked, { place: 0, given }), until: endsAt, link: 1, by, refused: null, group, insteadOf: before?.id ?? null })
      await addOutsideMail(tx, { outsideId: newId, kind: 'asked', linkNumber: 1 }, now)
      if (about === 'approval') await excludeFromApproval(tx, id, by)
      await askInstead(this.deps, tx, held, now)
      return { kind: 'done', id: newId }
    }, 'outside.add')
  }

  /** The one reminder of everybody who has had none goes out now. */
  async remindNow({ areaId, about, id }: { areaId: string; about: InboxKind; id: string }): Promise<{ kind: 'done'; people: number } | { kind: 'late' } | { kind: 'unknown' }> {
    if (!this.deps.outside.isOn(areaId)) return { kind: 'unknown' }
    return await this.deps.store.inArea(areaId, async (tx) => {
      const row = await waitingFor(tx, { about, aboutId: id }, 'wait')
      if (row === null) return { kind: 'unknown' }
      const now = this.deps.clock.now()
      const all = row.state === 'open' ? await listOutside(tx, about, id, { hold: true }) : []
      const waiting = all.filter(({ state, remindedAt, endsAt }) => state === 'asked' && remindedAt === null && endsAt > now)
      for (const one of waiting) await stepOutside(this.deps, tx, { row, one }, now)
      return waiting.length === 0 ? { kind: 'late' } : { kind: 'done', people: waiting.length }
    }, 'outside.remind')
  }

  /** Nobody outside answers this any more with this link. Whoever got the email hears that they need not. */
  async takeBack({ areaId, id, number, person: by }: { areaId: string; id: string; number: number; person: string }): Promise<Exclude<Renewed, { kind: 'not_asked' }>> {
    return await this.change({ areaId, id }, async (tx, { row, one }, now) => {
      if (one.state !== 'asked' || one.linkNumber !== number) return { kind: 'late' }
      await endOne(this.deps, tx, row, one, { state: 'taken_back', by }, now)
      await askInstead(this.deps, tx, row, now)
      return { kind: 'done' }
    })
  }

  // -----------------------------------------------------------------------------------------------------------------------------------

  private async behind(areaId: string, id: string): Promise<{ row: Waiting; one: OutsideRow; asked: AskedOutside; person: AskedOutside['people'][number]; known: Known; area: Door['area'] } | null> {
    if (!this.deps.outside.isOn(areaId)) return null
    const found = await this.deps.store.inArea(areaId, async (tx) => {
      const one = await getOutside(tx, id)
      const row = one && (await waitingFor(tx, one))
      return one && row ? { one, row, area: (await getArea(tx))! } : null
    }, 'outside.get')
    if (found === null) return null
    const { one, row, area } = found
    const [{ name, timeZone }, replyTo] = [area, replyToOf(area)]
    const asked = await outsideOf(this.deps, areaId, row)
    const person = personAt(asked, one)
    return { row, one, asked, person, known: (await addressesOf(this.deps, { areaId, caseId: row.caseId }, [person]))[0]!, area: { name, timeZone, ...(isForTests(area) && { isForTests: true as const }), ...(replyTo !== null && { replyTo }) } }
  }

  /** The design of the organisation in which this person got the email. */
  private async designFor(areaId: string, { design }: AskedOutside): Promise<DesignInUse | null> {
    const { store, outside: { designs } } = this.deps
    return designs ? await store.inArea(areaId, (tx) => designs.in(tx, design ?? null), 'outside.design') : null
  }

  private async change<R extends { kind: string }>({ areaId, id }: Pick<Link, 'areaId' | 'id'>, work: (tx: AreaTx, held: Held, now: Date) => Promise<R>): Promise<R | { kind: 'unknown' }> {
    if (!this.deps.outside.isOn(areaId)) return { kind: 'unknown' }
    return await this.deps.store.inArea(areaId, async (tx) => {
      const held = await hold(tx, id)
      return held === null ? { kind: 'unknown' as const } : await work(tx, held, this.deps.clock.now())
    }, 'outside.change')
  }

  /** `older`: a newer link was sent since. That says nothing about the case, and whoever has the old email knows where to look. */
  private isLink(one: OutsideRow, { areaId, id, number, secret }: Link): boolean | 'older' {
    if (one.link === null) return false
    if (number < one.linkNumber) return 'older'
    return number === one.linkNumber && isSame(openSecret(this.deps.outside.keys, ['outside_link', areaId, id], one.link), secret)
  }

  /** A wrong code: five are free, then each one waits longer, and the tenth closes the link. */
  private async wrong(tx: AreaTx, held: Held, now: Date): Promise<Extract<Opened, { kind: 'wrong' | 'ended' }>> {
    const tries = held.one.tries + 1
    const wait = tries < FREE_TRIES ? null : new Date(now.getTime() + FIRST_WAIT_MS * 2 ** (tries - FREE_TRIES))
    await countOutsideTry(tx, held.one.id, wait)
    if (tries < MOST_CODE_TRIES) return { kind: 'wrong', left: MOST_CODE_TRIES - tries, wait }
    await failOutside(this.deps, tx, held, 'closed', null, now)
    return { kind: 'ended' }
  }

  private isOpen({ sessionHash, sessionUntil }: OutsideRow, session: string): boolean {
    return sessionHash !== null && sessionUntil !== null && sessionUntil > this.deps.clock.now() && isSame(sessionHash, sha256(session))
  }

  /** Whoever answers has opened the page with a code, and the rules of the area still let them. */
  private async mayAnswer({ areaId, id, session }: Session): Promise<OutsideRow | { kind: 'signed_out' } | { kind: 'late' }> {
    const found = await this.behind(areaId, id)
    if (!found || !this.isOpen(found.one, session)) return { kind: 'signed_out' }
    const allowed = await this.change({ areaId, id }, async (tx, held, now): Promise<{ kind: 'yes' | 'late' }> => {
      if (standingOf(held.one, now) !== 'open') return { kind: 'late' }
      return { kind: (await endUnlessAllowed(this.deps, tx, held, found.known, now)) === null ? 'yes' : 'late' }
    })
    return allowed.kind === 'yes' ? found.one : { kind: 'late' }
  }

  /** The files of the case that the package lets them open. A number of another case opens nothing. */
  private async filesOf(tx: AreaTx, { caseId }: Waiting, { files }: AskedOutside): Promise<Page['files']> {
    const found = await Promise.all(files.map((id) => fileOfPage(tx, id)))
    return found.flatMap((one) => (one?.file.caseId === caseId ? [{ id: one.file.id, name: one.file.name, type: one.file.type, size: one.file.size }] : []))
  }

  /** True when the mail server took it. Otherwise the code is forgotten, so the next one goes out at once. */
  private async send(mailer: Pick<Mailer, 'send'> | null, mail: Parameters<Mailer['send']>[0], { areaId, id }: Link, hash: string): Promise<boolean> {
    try {
      if (mailer === null) throw new Error('There is no mail server')
      await mailer.send(mail)
      return true
    } catch (error) {
      this.deps.log.warn('people.outside_code_failed', { outside: id, ...failureOf(error) })
      await this.deps.store.inArea(areaId, (tx) => dropOutsideCode(tx, id, hash), 'outside.code_failed')
      return false
    }
  }
}

/** One that nobody has looked into, or that was refused, is for nobody. */
async function fileOfPage(tx: AreaTx, id: string): Promise<FileOfPage | null> {
  const file = await getFile(tx, id)
  if (file) return file.state === 'ready' ? { kind: 'start', file } : null
  const answer = await getQuestionFile(tx, id)
  return answer && { kind: 'answer', file: answer }
}

/** What stood on the page, for the record: the words, the names of the files, and the fields as they were called there. */
async function lastCame(tx: AreaTx, runId: string): Promise<Page['cameAgain']> {
  const stand = await cameAgainOf(tx, runId)
  const [last] = stand && stand.toRead > 0 ? await listCameAgain(tx, stand.caseId, 1, 'case.came_again', stand.came - stand.toRead) : []
  return stand && last ? { came: stand.toRead, at: last.at } : null
}

function sawOf({ text, facts, files, form, cameAgain }: Page): string {
  const fields = form === null ? [] : Object.entries((form.form.properties ?? {}) as Record<string, { title?: string }>).map(([name, { title }]) => `- ${form.words[name]?.label ?? title ?? name}`)
  return [withFacts(text, facts), ...(cameAgain ? [`Something else came for this case at ${cameAgain.at.toISOString()}.`] : []), ...(files.length > 0 ? [files.map(({ name }) => `[${name}]`).join('\n')] : []), ...(fields.length > 0 ? [fields.join('\n')] : [])].join('\n\n')
}
