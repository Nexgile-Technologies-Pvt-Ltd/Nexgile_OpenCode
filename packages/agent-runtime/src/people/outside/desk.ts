/**
 * The page of somebody outside the company (FLW-9): one question or one approval, for one person, until one moment. docs/agents/outside-answers.md
 *
 * A link alone answers nothing and says nothing about the case. It lets its reader ask for a code, which goes to the address that was asked, and
 * the right code opens the page in one browser. So an email that was passed on, or that a program opened, does nothing.
 */
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import type { MailLanguage } from '@nexgile/agent-spec/mails'
import { pause } from '../../clock/index.ts'
import type { AskedOutside, Clock, Json, JsonObject, NotAsked, Question } from '../../contracts/index.ts'
import { openSecret } from '../../secrets/stored.ts'
import {
  countOutsideTry, dropOutsideCode, getArea, getFile, getOutside, getQuestionFile, listDecisions, listOutside, listQuestionFiles, noteOutsideCode, openOutside, outsideMailArrived, outsidePerson, packageBehind, renewOutside, sha256, addOutsideMail,
  type AreaTx, type FileRow, type InboxKind, type OutsideRow, type QuestionFile,
} from '../../store/index.ts'
import type { PostgresApprovals } from '../approvals.ts'
import { type OutsideParts, type PeopleDeps, scopeOf } from '../deps.ts'
import type { Mailer } from '../mail/mailer.ts'
import { codeOf } from '../mail/outbox.ts'
import type { PostgresQuestions } from '../questions.ts'
import type { Refused } from '../refusals.ts'
import { askedIn } from '../signals.ts'
import { masked } from './address.ts'
import { addressesOf, endOne, kindOf, middle, newLink, outsideOf, type Known, type Waiting, whyNotAsked } from './invite.ts'
import { askInstead, endUnlessAllowed, failOutside, type Held, hold, waitingFor } from './steps.ts'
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

/** What the link shows without a code: nothing of the case, and of the address only enough to look into the right mailbox. */
export interface Door {
  standing: Standing
  language: MailLanguage
  area: { name: string; timeZone: string }
  address: string | null
  until: Date | null
}

export interface Page extends Omit<Door, 'address'> {
  about: InboxKind
  name: string | null
  /** The title of the package. */
  from: string
  text: string
  /** Of a question. */
  form: { form: JsonObject; details: NonNullable<Question['request']['details']>; words: NonNullable<AskedOutside['people'][number]['fields']> } | null
  /** What they may open. */
  files: Array<Pick<QuestionFile, 'id' | 'name' | 'type' | 'size'>>
  /** What they have given for a field, before they answer. */
  given: QuestionFile[]
  /** So long this browser may show it. */
  openUntil: Date
  answered: { at: Date; answer: 'yes' | 'no' | null; reason: string | null } | null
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

const isSame = (one: string, other: string): boolean => timingSafeEqual(Buffer.from(sha256(one)), Buffer.from(sha256(other)))

/** What a stranger hears about an invitation. Why it was closed is a matter of the area. */
export function standingOf({ state, endsAt }: Pick<OutsideRow, 'state' | 'endsAt'>, now: Date): Standing {
  if (state === 'asked') return endsAt <= now ? 'over' : 'open'
  return state === 'not_delivered' || state === 'not_allowed' ? 'closed' : state
}

export interface DeskParts {
  questions: Pick<PostgresQuestions, 'answerOutside' | 'addFile'>
  approvals: Pick<PostgresApprovals, 'decideOutside'>
  /** Null: the settings name no mail server. */
  mailer: Pick<Mailer, 'send'> | null
}

export class OutsideDesk {
  constructor(private readonly deps: PeopleDeps & { outside: OutsideParts; clock: Pick<Clock, 'now' | 'waitUntil'> }, private readonly parts: DeskParts) {}

  /** What the page behind a link says before the code. Null: there is no such link, whatever is wrong with it. */
  async look(link: Link): Promise<Door | null> {
    const found = await this.behind(link.areaId, link.id)
    const isRight = found && this.isLink(found.one, link)
    if (found && isRight === false) await this.change(link, async (tx, held, now) => (standingOf(held.one, now) === 'open' ? await this.wrong(tx, held, now) : { kind: 'ended' }))
    if (!found || isRight === false) return null
    const { one, person, known, area } = found
    if (isRight === 'older') return { standing: 'replaced', language: person.language, area, address: null, until: null }
    const standing = standingOf(one, this.deps.clock.now())
    return { standing, language: person.language, area, address: known.to && standing === 'open' ? masked(known.to.address) : null, until: one.endsAt }
  }

  /** Sends a code to the address that was asked, and to no other. */
  async sendCode(link: Link): Promise<CodeSent> {
    const { deps, parts: { mailer } } = this
    const found = await this.behind(link.areaId, link.id)
    if (!found || this.isLink(found.one, link) !== true) return { kind: 'unknown' }
    const { known, person, area } = found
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
    const sending = this.send(mailer, { id: Bun.randomUUIDv7(), to: known.to!.address, ...codeMail({ language: person.language, code, minutes: CODE_MS / MINUTE, area: area.name }) }, link, hash).finally(() => over.abort())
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
      if (!isSame(one.codeHash, sha256(`${link.secret}:${code.replace(/\s/g, '')}`))) return await this.wrong(tx, held, now)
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
    const [given, files, decision] = await store.inArea(areaId, async (tx) => [
      one.about === 'question' && isOpen ? (await listQuestionFiles(tx, one.aboutId)).filter(({ personId }) => personId === who) : [],
      isOpen ? await this.filesOf(tx, row, asked) : [],
      one.about === 'approval' && standing === 'answered' ? (await listDecisions(tx, one.aboutId)).find((one) => one.person === who) : undefined,
    ] as const, 'outside.page')
    const question = isOpen && one.about === 'question' ? await askedIn(this.deps, areaId, row) : null
    return {
      standing, language: person.language, area, until: one.endsAt, about: one.about, name: known.name, from: asked.from, text: isOpen ? person.page : '',
      form: question && { form: question.form, details: question.details ?? {}, words: person.fields ?? {} }, files, given, openUntil: one.sessionUntil!,
      answered: standing === 'answered' ? { at: one.endedAt!, answer: (decision?.answer as 'yes' | 'no' | undefined) ?? null, reason: decision?.reason ?? null } : null,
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

  /** The form of a question, or a yes or no. */
  async answer(session: Session, given: { form: JsonObject } | { answer: 'yes' | 'no'; reason: string | null }): Promise<OutsideAnswer> {
    const page = await this.page(session)
    const one = await this.mayAnswer(session)
    if ('kind' in one) return one
    if (page === null) return { kind: 'signed_out' }
    const base = { areaId: session.areaId, outsideId: one.id, saw: sawOf(page) }
    if ('form' in given) return one.about === 'question' ? (await this.parts.questions.answerOutside({ ...base, questionId: one.aboutId, answer: given.form as Json })) : { kind: 'late' }
    return one.about === 'approval' ? await this.parts.approvals.decideOutside({ ...base, approvalId: one.aboutId, ...given }) : { kind: 'late' }
  }

  // --- What people of the area do ----------------------------------------------------------------------------------------------------

  /** A new link, also after the old one was closed. `number`: of the link that the person has seen, so two who press at once send one email. */
  async renew({ areaId, id, number, person: by }: { areaId: string; id: string; number: number; person: string }): Promise<Renewed> {
    const { deps } = this
    const found = await this.behind(areaId, id)
    if (!found) return { kind: 'unknown' }
    const { known, person } = found
    return await this.change({ areaId, id }, async (tx, { row, one }, now): Promise<Renewed> => {
      // one answer from outside is enough, also when people here have to say yes after it
      const isAnswered = (await listOutside(tx, kindOf(row), row.id)).some(({ state }) => state === 'answered')
      const isEnded = row.state !== 'open' || row.endsAt <= now || isAnswered || one.state === 'not_needed'
      if (isEnded || one.linkNumber !== number) return { kind: 'late' }
      const why = await whyNotAsked(deps, tx, known, row, await packageBehind(tx, row.runId))
      if (why !== null) return { kind: 'not_asked', why }
      const endsAt = one.endsAt > now ? one.endsAt : row.endsAt
      await renewOutside(tx, id, { link: newLink(deps.outside.keys, areaId, id), at: now, remindAt: middle(now, endsAt), endsAt })
      await deps.record.appendIn(tx, {
        scope: scopeOf(tx, row), eventKey: `outside.asked:${id}:${number + 1}`, actor: { kind: 'person', id: by },
        event: { type: 'outside.asked', v: 1, outsideId: id, about: kindOf(row), askedId: row.id, address: person.email, name: person.name, language: person.language, until: endsAt.toISOString(), link: number + 1, by, refused: null },
      })
      await addOutsideMail(tx, { outsideId: id, kind: 'again', linkNumber: number + 1 }, now)
      return { kind: 'done' }
    })
  }

  /** Nobody outside answers this any more with this link. Whoever got the email hears that they need not. */
  async takeBack({ areaId, id, number, person: by }: { areaId: string; id: string; number: number; person: string }): Promise<Exclude<Renewed, { kind: 'not_asked' }>> {
    return await this.change({ areaId, id }, async (tx, { row, one }, now) => {
      if (one.state !== 'asked' || one.linkNumber !== number) return { kind: 'late' }
      await endOne(this.deps, tx, row, one, { state: 'taken_back', by }, now)
      await askInstead(tx, row, now)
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
    const { one, row, area: { name, timeZone } } = found
    const asked = await outsideOf(this.deps, areaId, row)
    const person = asked.people[one.place]!
    return { row, one, asked, person, known: (await addressesOf(this.deps, { areaId, caseId: row.caseId }, [person]))[0]!, area: { name, timeZone } }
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

  /** A wrong code, or a link that somebody has made up: five are free, then each one waits longer, and the tenth closes the link. */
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
      this.deps.log.warn('people.outside_code_failed', { outside: id, error: codeOf(error) })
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
function sawOf({ text, files, form }: Page): string {
  const fields = form === null ? [] : Object.entries((form.form.properties ?? {}) as Record<string, { title?: string }>).map(([name, { title }]) => `- ${form.words[name]?.label ?? title ?? name}`)
  return [text, ...(files.length > 0 ? [files.map(({ name }) => `[${name}]`).join('\n')] : []), ...(fields.length > 0 ? [fields.join('\n')] : [])].join('\n\n')
}
