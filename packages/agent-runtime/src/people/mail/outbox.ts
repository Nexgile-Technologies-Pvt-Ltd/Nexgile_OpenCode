/**
 * Sends the emails that the inbox put into its outbox (`notices`). One person gets one email for everything that waits at that moment: the
 * first goes out at once, and what comes in the next minutes is collected, so 5,000 approvals are not 5,000 emails.
 *
 * Whether an email is still needed is looked up when it is sent: nobody gets one about what is decided, or what they may not decide any
 * more. An email can come twice when the program stops right after the mail server took it. It has the same id then.
 */
import type { ApprovalRequest } from '../../contracts/index.ts'
import { isForTests } from '../../for-tests/index.ts'
import {
  addTrouble, delayNotices, endNotices, getApproval, getArea, getBase, getBaseOfMessage, getCaseSet, getMeasurementOfMessage, getSourceOfMessage, getPersonInArea, getQuestion, getRound, getStartList, getStop, hurryNotices, hurryOutsideMails, listApprovedPages, listDecisions, listFindings, listNotRight, listInChat, listSourceLooks, listWantedOfRuns, MAIL_NOT_SENT, noteMailGoes, noteNotReached, noteReached, sendToNewAddresses, takeNotices,
  type ApprovalRow, type AreaRow, type AreaTx, type Kept, type NoticeKind, type NoticeAbout, type NoticeRow, type PersonInArea, type QuestionRow,
} from '../../store/index.ts'
import { needOf } from '../../knowledge/holds.ts'
import { dayOf } from '../../ledger/index.ts'
import type { DesignInUse } from '../../mail-designs/index.ts'
import { askedOf, askedOfQuestion, isTooFewReached, notReached, votesOf } from '../change.ts'
import { isLostValue } from '../../record/private-part.ts'
import { OPERATOR_ROLE, type PeopleDeps, timesIn } from '../deps.ts'
import { allowsInMail } from '../outside/invite.ts'
import { withoutForeignLinks } from '../outside/words.ts'
import { stepDue } from '../times.ts'
import { mayDecide, namesOf } from '../who.ts'
import { inDesign } from './in-design.ts'
import { MailDelayed, MailRefused, type Mailer } from './mailer.ts'
import { replyFor, replyToOf } from './reply.ts'
import { mailText, MOST_LINES, type Line, wordsOfMail } from './texts.ts'

const MINUTE = 60_000
/** After an email, the next one to the same person waits as long. */
export const COLLECT_MS = 10 * MINUTE
/** Somebody may be in danger. Also then, a thousand texts are not a thousand emails. */
export const COLLECT_HARM_MS = MINUTE
/** Longer than any mail server takes. After it, another program may try. */
export const LEASE_MS = 5 * MINUTE
/** With the waits between them, about ten hours. */
export const MOST_TRIES = 8
export const FIRST_WAIT_MS = 5 * MINUTE
/** Of an email that failed for the first time, nobody hears: a mail server that starts again is there a moment later. */
export const TELL_AT = 2

export interface OutboxOptions {
  mailer: Mailer
  /** Where people open the Console, such as `https://agents.example.com`. */
  address: string
}

export const inboxLink = (address: string, areaId: string, id?: string): string => `${address.replace(/\/+$/, '')}/areas/${encodeURIComponent(areaId)}/inbox${id === undefined ? '' : `/${encodeURIComponent(id)}`}`

/** Where a person takes a stop away: every stop of the area stands above its agents. */
export const stopsLink = (address: string, areaId: string): string => `${address.replace(/\/+$/, '')}/areas/${encodeURIComponent(areaId)}/agents`

/** Where the owner of approved pages looks at their new versions. */
export const pagesLink = (address: string, areaId: string): string => `${address.replace(/\/+$/, '')}/areas/${encodeURIComponent(areaId)}/pages`

/** Where the owner of an entry reads what has changed, and confirms it. */
export const sourcesLink = (address: string, areaId: string): string => `${address.replace(/\/+$/, '')}/areas/${encodeURIComponent(areaId)}/sources`

/** The run with a text that can hurt somebody, or the first page of the area, which names what did not get in. */
export const harmLink = (address: string, areaId: string, id: string): string =>
  `${address.replace(/\/+$/, '')}/areas/${encodeURIComponent(areaId)}${id.startsWith('run:') ? `/runs/${encodeURIComponent(id.slice('run:'.length))}` : ''}`

/** `request`: what was asked, which has the words of the package. */
type LineOf = Line & { request?: Kept; caseId?: string }
/** Where the owner of a knowledge base looks at its new version. */
export const baseLink = (address: string, areaId: string, base: string): string => `${address.replace(/\/+$/, '')}/areas/${encodeURIComponent(areaId)}/knowledge-bases/${encodeURIComponent(base)}`

/** The tests that were made of many real cases. */
export const caseSetLink = (address: string, areaId: string, set: string): string => `${address.replace(/\/+$/, '')}/areas/${encodeURIComponent(areaId)}/quality/test-sets/${encodeURIComponent(set)}`
/** What came of a round of judging. */
export const roundLink = (address: string, areaId: string, round: string): string => `${address.replace(/\/+$/, '')}/areas/${encodeURIComponent(areaId)}/quality/rounds/${encodeURIComponent(round)}`

/** The runs that began for each line of a table. Each time that the list waits is one thing of its own. */
export const startListLink = (address: string, areaId: string, id: string): string => `${address.replace(/\/+$/, '')}/areas/${encodeURIComponent(areaId)}/starts/lists/${encodeURIComponent(listOfNotice(id))}`
/** `<list>:<since>`, or the list alone. */
const listOfNotice = (id: string): string => id.split(':')[0]!

/** What does not wait in the inbox. `scripts/__tests__/links-of-emails.test.ts` holds each against the pages of the Console. */
export const LINKS: Partial<Record<NoticeAbout, (address: string, areaId: string, aboutId: string) => string>> = { stop: stopsLink, map: sourcesLink, page: pagesLink, harm: harmLink, round: roundLink, case_set: caseSetLink, start_list: startListLink }

type Taken = { person: PersonInArea; area: AreaRow; lines: LineOf[]; hasMore: boolean; notices: NoticeRow[] }
/** `dropped`: nobody needed this email. */
export type SendResult = 'sent' | 'dropped' | 'failed' | 'nothing'

/** Sends the next email of an area. */
export async function sendNext(deps: PeopleDeps, areaId: string, options: OutboxOptions): Promise<SendResult> {
  const now = deps.clock.now()
  const taken = await deps.store.inArea(areaId, async (tx): Promise<Taken | 'nothing' | 'dropped'> => {
    await sendToNewAddresses(tx, now)
    const next = await takeNotices(tx, now, new Date(now.getTime() - COLLECT_MS), new Date(now.getTime() + LEASE_MS), new Date(now.getTime() - COLLECT_HARM_MS))
    if (next === null) return 'nothing'
    const person = (await getPersonInArea(tx, next.person))!
    const area = (await getArea(tx))!
    const needed: NoticeRow[] = []
    const lines = new Map<string, LineOf>()
    const inChat = await listInChat(tx, person.id, next.notices.flatMap(({ kind, aboutId }) => (WAITS.has(kind) ? [aboutId] : [])))
    const answerable: string[] = []
    let hasMore = false
    // somebody may be in danger: that stands first, and is never among what an email leaves out
    for (const row of next.notices.toSorted((a, b) => Number(b.about === 'harm') - Number(a.about === 'harm'))) {
      if (WAITS.has(row.kind) && inChat.has(row.aboutId)) {
        answerable.push(row.id)
        continue
      }
      const notice = await asRead(tx, row)
      if (lines.size === MOST_LINES && !lines.has(notice.aboutId)) {
        // the email sends the person to the inbox, which knows best what is still there
        hasMore = true
        needed.push(notice)
        continue
      }
      const still = await stillWaits(deps, tx, notice, person, now)
      if (still === null) continue
      needed.push(notice)
      // the last word about a thing: a reminder says all that the first notice says
      const link = still.baseId !== undefined ? baseLink(options.address, areaId, still.baseId) + (still.below ?? '') : (LINKS[notice.about] ?? inboxLink)(options.address, areaId, notice.aboutId)
      const { baseId: _, below: _page, ...line } = still
      lines.set(notice.aboutId, { about: notice.about, kind: notice.kind, ...line, link })
    }
    const ids = needed.map(n => n.id)
    const isNeeded = new Set([...ids, ...answerable])
    await endNotices(tx, answerable, 'in_chat', now)
    await endNotices(tx, next.notices.filter(n => !isNeeded.has(n.id)).map(n => n.id), 'not_needed', now)
    if (needed.length === 0) return 'dropped'
    if (person.email === null) {
      await endNotices(tx, ids, 'no_address', now)
      await noteNotReached(tx, person.id, { because: 'no_address', code: null }, now)
      await tellOfWhatWaits(deps, tx, needed, now)
      deps.log.warn('people.no_address', { person: person.id })
      return 'dropped'
    }
    return { person, area, lines: [...lines.values()], hasMore, notices: needed }
  }, 'notices.take')
  if (typeof taken === 'string') return taken

  const ids = taken.notices.map(({ id }) => id)
  const { lines, design } = await withOwnWords(deps, areaId, taken.lines)
  const { name, timeZone } = taken.area
  const inMail = { area: { name, timeZone, isForTests: isForTests(taken.area) }, replyTo: replyToOf(taken.area), lines, hasMore: taken.hasMore, inbox: inboxLink(options.address, areaId) }
  const { subject, text } = mailText(inMail)
  try {
    await options.mailer.send({ id: ids[0]!, to: taken.person.email!, subject, text, reply: replyFor(inMail.replyTo), ...inDesign(design, wordsOfMail(inMail), text, ids[0]!) })
  } catch (error) {
    const isRefused = error instanceof MailRefused
    const tries = Math.max(...taken.notices.map(notice => notice.tries))
    deps.log.warn('people.mail_failed', { person: taken.person.id, tries, ends: isRefused ? 'refused' : tries >= MOST_TRIES ? 'given_up' : null, ...failureOf(error) })
    const at = deps.clock.now()
    await deps.store.inArea(areaId, async tx => {
      if (isRefused) {
        await endNotices(tx, ids, 'refused', at)
        await noteNotReached(tx, taken.person.id, { because: 'refused', code: codeOf(error) }, at)
        return await tellOfWhatWaits(deps, tx, taken.notices, at)
      }
      // a mailbox that is full or closed is no trouble of the mail server, and the emails to everybody else arrive
      const isAboutMailbox = ABOUT_MAILBOX.test(codeOf(error))
      if (!isAboutMailbox && (tries === TELL_AT || tries >= MOST_TRIES)) await tellOperators(tx, codeOf(error), tries, at)
      if (isAboutMailbox && tries >= MOST_TRIES) await noteNotReached(tx, taken.person.id, { because: 'given_up', code: codeOf(error) }, at)
      // Each has its own tries: what came just now is not given up with what has waited for hours
      for (const [tried, notices] of Map.groupBy(taken.notices, notice => notice.tries)) {
        const these = notices.map(({ id }) => id)
        if (tried >= MOST_TRIES) await endNotices(tx, these, 'given_up', at)
        else await delayNotices(tx, these, new Date(at.getTime() + FIRST_WAIT_MS * 2 ** (tried - 1)))
      }
      if (isAboutMailbox) await tellOfWhatWaits(deps, tx, taken.notices.filter(notice => notice.tries >= MOST_TRIES), at)
    }, 'notices.delay')
    return 'failed'
  }
  await deps.store.inArea(areaId, async tx => {
    await endNotices(tx, ids, 'sent', deps.clock.now())
    await noteReached(tx, taken.person.id)
    if (taken.notices.some(({ tries }) => tries > 1)) await noteMailGoes(tx)
  }, 'notices.sent')
  return 'sent'
}

const WAITS: ReadonlySet<NoticeKind> = new Set(['asked', 'remind', 'stand_in'])
/** Somebody with thousands of approvals is named on the page Problems, and their first ones are enough for an email to the operators. */
const MOST_TOLD = 100
/** `552_5_2_2`: what the mail server says of one mailbox, such as that it is full (RFC 3463). */
const ABOUT_MAILBOX = /^\d{3}_[45]_2_/

/** Whoever was asked does not know it. The operators hear of each approval and question for which too few others were reached. */
async function tellOfWhatWaits(deps: PeopleDeps, tx: AreaTx, notices: readonly NoticeRow[], now: Date): Promise<void> {
  for (const { about, aboutId, kind } of notices.slice(0, MOST_TOLD)) if (WAITS.has(kind) && (about === 'approval' || about === 'question')) await notReached(deps, tx, { about, id: aboutId }, now)
}

/**
 * The words of a package stand in an email only when the area allows every kind of value that they hold (docs/agents/outside-answers.md). `design`: the one that
 * the package of the only line names, or the one of the area.
 */
async function withOwnWords(deps: PeopleDeps, areaId: string, lines: readonly LineOf[]): Promise<{ lines: Line[]; design: DesignInUse | null }> {
  const { outside } = deps
  if (!outside?.isOn(areaId)) return { lines: [...lines], design: null }
  const mailOf = async (request: Kept): Promise<ApprovalRequest['mail']> => {
    try {
      return ((await deps.store.load(areaId, request)) as unknown as Pick<ApprovalRequest, 'mail'>).mail
    } catch (err) {
      // the email still says that something waits, and what else waits for this person
      if (isLostValue(err)) return undefined
      throw err
    }
  }
  const mails = await Promise.all(lines.map(({ kind, request }) => (request && WAITS.has(kind) ? mailOf(request) : undefined)))
  if (!outside.designs && mails.every((mail) => mail === undefined)) return { lines: [...lines], design: null }
  return await deps.store.inArea(areaId, async (tx) => {
    const own: Line[] = []
    for (const [index, line] of lines.entries()) {
      const mail = mails[index]
      own.push(mail && line.caseId !== undefined && (await allowsInMail(deps, tx, line.caseId, mail.kinds)) ? { ...line, own: { subject: mail.subject, text: withoutForeignLinks(mail.text, mail.foreign) } } : line)
    }
    return { lines: own, design: (await outside.designs?.in(tx, (lines.length === 1 ? mails[0]?.design : undefined) ?? null)) ?? null }
  }, 'notices.words')
}

/** Nobody misses an email that they do not know of. So an operator hears that they do not go out, such as after the password of the mailbox was changed. */
export async function tellOperators(tx: AreaTx, code: string, tries: number, at: Date): Promise<void> {
  const what = tries >= MOST_TRIES ? `An email was given up after ${MOST_TRIES} tries` : 'An email does not go out, and is tried again for about ten hours'
  const message = `${what}: the mail server says "${code}", or that is why nobody could ask it. Until this is repaired, people find only in the inbox what waits for them. The emails go out when the program starts with a mail server that takes them.`
  await addTrouble(tx, { code: MAIL_NOT_SENT, about: { code }, message, at })
}

/** Sends at once what the mail server did not take before: whoever calls this has asked it, and it takes emails. */
export async function sendAgain(deps: Pick<PeopleDeps, 'store' | 'clock'>, areaId: string): Promise<number> {
  const now = deps.clock.now()
  return deps.store.inArea(areaId, async tx => {
    const later = new Date(now.getTime() + LEASE_MS)
    const count = (await hurryNotices(tx, now, later)) + (await hurryOutsideMails(tx, now, later))
    if (count === 0) await noteMailGoes(tx)
    return count
  }, 'notices.again')
}

/** Never the text of an error: an answer of a mail server can name a person. */
export const codeOf = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^\w{1,60}$/.test(code) ? code : error instanceof Error ? error.name : 'unknown'
}

/** What a log says of it: with the words of this program where it knows what a person has to repair. */
export const failureOf = (error: unknown): { error: string; why?: string } => ({ error: codeOf(error), ...(error instanceof MailDelayed && error.why !== undefined && { why: error.why }) })

/** What the person reads. An answer to what they asked back is about its question, and what still waits for them is the approval. */
async function asRead(tx: AreaTx, notice: NoticeRow): Promise<NoticeRow> {
  if (notice.about !== 'question' || notice.kind !== 'answered') return notice
  const question = await getQuestion(tx, { id: notice.aboutId })
  return question?.about ? { ...notice, about: 'approval', aboutId: question.about.approvalId } : notice
}

/** Until when the person can do something about it, or null when there is nothing left for them. */
async function stillWaits({ classes, workTimes }: Pick<PeopleDeps, 'classes' | 'workTimes'>, tx: AreaTx, notice: NoticeRow, person: PersonInArea, now: Date): Promise<(Pick<LineOf, 'until' | 'wantedBy' | 'isUnreached' | 'entries' | 'answers' | 'look' | 'pages' | 'request' | 'caseId' | 'base'> & { baseId?: string; /** Of the page of the base. */ below?: string }) | null> {
  if (!person.active) return null
  // it has happened, and whoever was told once goes to it, whatever has become of the run
  if (notice.about === 'harm') return person.roles.length > 0 ? { until: null } : null
  if (notice.about === 'map') {
    if (person.roles.length === 0) return null
    const [look] = notice.kind === 'no_look' ? await listSourceLooks(tx, { messageId: notice.aboutId }) : []
    if (look) return { until: null, look }
    const names = namesOf(person)
    if (notice.kind === 'not_right') {
      const answers = (await listNotRight(tx, { messageId: notice.aboutId, limit: MOST_LINES + 1 })).filter(({ owner }) => names.includes(owner))
      return answers.length > 0 ? { until: null, answers } : null
    }
    const entries = (await listFindings(tx, { messageId: notice.aboutId })).filter(({ owner }) => names.includes(owner))
    return entries.length > 0 ? { until: null, entries } : null
  }
  if (notice.about === 'page') {
    const names = namesOf(person)
    const { timeZone } = (await getArea(tx))!
    const pages = (await listApprovedPages(tx, { messageId: notice.aboutId })).filter(({ owner }) => names.includes(owner)).flatMap((page) => needOf(page, dayOf(now, timeZone), timeZone) ?? [])
    return pages.length > 0 ? { until: null, pages } : null
  }
  if (notice.about === 'base') {
    const base = await getBaseOfMessage(tx, notice.aboutId)
    if (base) return base.told && namesOf(person).includes(base.owner) ? { until: null, base: base.told, baseId: base.id } : null
    const worse = await getMeasurementOfMessage(tx, notice.aboutId)
    if (worse) return worse.measurement.lost > worse.measurement.won && namesOf(person).includes(worse.base.owner) ? { until: null, base: worse.measurement.isOfModel ? 'worse_model' : 'worse', baseId: worse.base.id, below: `/test/${worse.measurement.number}` } : null
    const source = await getSourceOfMessage(tx, notice.aboutId)
    const owner = source && (await getBase(tx, source.base))?.owner
    return owner && source.pausedAt === null && namesOf(person).includes(owner) ? { until: null, base: 'away', baseId: source.base, below: '/sources' } : null
  }
  if (notice.about === 'round') {
    const round = await getRound(tx, notice.aboutId)
    return round !== null && round.endedAt !== null && person.roles.length > 0 ? { until: null } : null
  }
  if (notice.about === 'case_set') {
    const set = await getCaseSet(tx, notice.aboutId)
    return set?.state === 'draft' && person.roles.includes(OPERATOR_ROLE) ? { until: null } : null
  }
  if (notice.about === 'start_list') {
    const list = await getStartList(tx, listOfNotice(notice.aboutId))
    // who let it go on meanwhile, or stopped it themselves, knows it
    const isSo = notice.kind === 'over' ? list?.state === 'over' : list?.state === 'held' && notice.aboutId.endsWith(`:${list.since.getTime()}`)
    return isSo && person.roles.length > 0 ? { until: null } : null
  }
  if (notice.about === 'stop') {
    const stop = await getStop(tx, notice.aboutId)
    return stop?.endedAt === null && person.roles.includes(OPERATOR_ROLE) ? { until: null } : null
  }
  if (notice.kind === 'not_done') {
    // Nothing waits here. They think that it was done, and it was not, unless the same request came again since
    const approval = await getApproval(tx, notice.aboutId)
    return approval !== null && approval.state !== 'used' && person.roles.length > 0 ? { until: null } : null
  }
  const row = notice.about === 'approval' ? await getApproval(tx, notice.aboutId) : await getQuestion(tx, { id: notice.aboutId })
  if (row === null || row.state !== 'open' || ('goesAt' in row && row.goesAt !== null)) return null
  // it has been decided, and nobody can take it back any more
  if ('countsAt' in row && row.countsAt !== null && row.countsAt <= now) return null
  const isForOperators = notice.kind === 'nobody' || notice.kind === 'nobody_else'
  const may = isForOperators ? person.roles.includes(OPERATOR_ROLE) : notice.about === 'approval' ? await canStillDecide(tx, row as ApprovalRow, person) : canStillAnswer(row as QuestionRow, person)
  if (!may) return null
  // its class can have gone up since they were asked
  if (!isForOperators && classes && !(await classes.whoSees(tx, [row.caseId]))(row.caseId, person.roles)) return null
  // the clockwork has not been there yet, such as after a night in which nothing ran: whose time is over, nobody can answer any more, and whose stand-in is due now has longer
  const due = stepDue<ApprovalRow | QuestionRow>(row, now, timesIn({ ...(workTimes && { workTimes }) }, tx.area))
  if (due?.nextAt === null) return null
  const { standInAskedAt, endsAt, deadlineAt } = due?.row ?? row
  const isUnreached = notice.kind === 'nobody' && (await isTooFewReached({ classes }, tx, row, now))
  const [wanted] = await listWantedOfRuns(tx, [row.runId], person.id)
  return { caseId: row.caseId, ...(isUnreached && { isUnreached }), ...(wanted && { wantedBy: wanted.dueOn }), until: isForOperators || standInAskedAt !== null ? endsAt : deadlineAt, request: row.request }
}

async function canStillDecide(tx: AreaTx, row: ApprovalRow, person: PersonInArea): Promise<boolean> {
  return mayDecide(askedOf(row), person).may && !votesOf(await listDecisions(tx, row.id)).some(d => d.person === person.id)
}

const canStillAnswer = (row: QuestionRow, person: PersonInArea): boolean =>
  (row.toPeople?.includes(person.id) && person.roles.length > 0) || mayDecide(askedOfQuestion(row), person).may
