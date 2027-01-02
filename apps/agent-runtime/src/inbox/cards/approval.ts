/**
 * An approval on a card in a chat program (CHN-5): what its page in the inbox says, as far as it fits there. A card shows no more than the page does,
 * and signs in the place of what only the page shows (`true-values.ts`).
 */
import type { AskCard, AskedHere, AskNow, AskTaken } from '@nexgile/agent-runtime/channels'
import { inboxLink } from '@nexgile/agent-runtime/people'
import { getPersonInArea } from '@nexgile/agent-runtime/store'
import { isMay, isShownMoment } from '@nexgile/agent-spec/shown-before'
import { checkIn, nameOfRuleIn } from '@nexgile/agent-spec/content-rules'
import { REAL_PEOPLE_CHECK, type RealNow, realNow } from '@nexgile/agent-spec/tests-reach'
import { SEVERITY_WORDS, titleOfApprovalIn } from '@nexgile/agent-spec/own-questions'
import { calculate, insideOf, nameOf, NO_FIELDS, type Fields, wayOf, wayToList } from '@nexgile/agent-spec/values'
import { written } from '@nexgile/agent-spec/signs'
import type { Runtime } from '../../runtime.ts'
import { type ApprovalView, approvalView } from '../approval-view.ts'
import { type Now, whatIsNow } from '../look-again.ts'
import { hiddenSign } from '../true-values.ts'
import { maySayYesThere, type AnswersThere } from './settings.ts'
import { aboutNews, cameOnCard } from './came.ts'
import { aboutWanted, wantedOnCard } from './wanted.ts'
import { type CardWriter, caseOnCard, fitted, LONGEST_VALUE, neverOnCard, sawOn } from './values.ts'
import { type CardWord, refusedOnCard, roleOnCard } from './words.ts'

/** The name of the field for the reason, which is also what the event of the chat program has for it. */
const WHY = 'why'
const LONGEST_REASON = 2000
type Change = ApprovalView['changes'][number]

export async function lookAtApproval(runtime: Runtime, { areaId, personId, id }: AskedHere, writer: CardWriter, there: AnswersThere, looksAgain: boolean): Promise<AskNow> {
  const view = await approvalView(runtime, areaId, personId, id, { keepsSigns: true })
  if (view === null || view.values !== 'shown') return { kind: 'none' }
  const link = inboxLink(`${runtime.settings.address.origin}${runtime.settings.address.path}`, areaId, id)
  if (view.state !== 'open') return over(view, writer, link)
  const hasSaidYes = view.you.why === 'said_yes'
  // whoever could still stop it reads there when it goes out
  if (!view.you.may && !hasSaidYes && !view.you.mayStop && view.countsAt === null) return { kind: 'none' }
  // nobody presses a button at a site whose page they have not seen, and a card has no picture of it
  if (view.computer !== null || !maySayYesThere(there, view)) return { kind: 'none', link }

  const person = looksAgain && view.you.may ? await runtime.store.inArea(areaId, (tx) => getPersonInArea(tx, personId), 'inbox.person') : null
  const now = person && (await whatIsNow(runtime, areaId, { id, runId: view.run.id }, person, { keepsSigns: true }))
  const { card, fits } = cardThatFits(view, now, writer, personId)
  const hidden = hiddenSign(runtime, areaId, [view.title, view.input, view.shows, view.questions, view.checks.map(({ judged }) => judged?.sentence ?? null), view.changes, view.run.caseKey, view.run.subject, view.answered, view.cameAgain?.last.differs, now?.changes, now?.answered])
  const mayAnswer = fits && hidden === null && view.you.may
  const notes = [...card.notes, ...(hidden === null ? [] : [writer.say('hidden', { sign: hidden })]), ...(fits ? [] : [writer.say('too_much')])]
  const whole: AskCard = { ...card, notes, fields: mayAnswer ? [{ name: WHY, kind: 'text', label: writer.say('why'), longest: LONGEST_REASON, isLong: true }] : [] }
  return {
    kind: 'open', card: whole, link, about: aboutOf(view, now), saw: sawOn(whole), ...(view.cameAgain && { came: view.cameAgain.came }),
    answers: mayAnswer ? [{ answer: 'yes', label: writer.say('yes'), isMain: true }, { answer: 'no', label: writer.say('no') }] : view.you.mayTakeBack ? [{ answer: 'back', label: writer.say('back') }] : [],
  }
}

export async function answerApproval(runtime: Runtime, { areaId, channel, personId, id, language }: AskedHere, { answer, reason, saw, came }: { answer: 'yes' | 'no'; reason: string; saw: string; came?: number | undefined }): Promise<AskTaken> {
  const result = await runtime.approvals.decide({ areaId, approvalId: id, person: personId, answer, reason: reason.trim() || null, ...(came !== undefined && { cameAgain: came }), mayTakeBack: true, here: { channel, saw } })
  return result.kind === 'refused' ? { kind: 'refused', problem: refusedOnCard(language, result.problem), keeps: result.problem.code !== 'content_refused' } : { kind: result.kind }
}

export async function takeBackThere(runtime: Runtime, { areaId, channel, personId, id, language }: AskedHere): Promise<AskTaken> {
  const result = await runtime.approvals.takeBack({ areaId, approvalId: id, person: personId, here: { channel } })
  return result.kind === 'refused' ? { kind: 'refused', problem: refusedOnCard(language, result.problem), keeps: false } : { kind: result.kind }
}

export const reasonIn = (fields: Readonly<Record<string, string>>): string => (Object.hasOwn(fields, WHY) ? fields[WHY]! : '')

/** With another one of these, nobody may say yes with what they have seen before. What is left of a limit and the time are not in it: the gateway holds both. */
function aboutOf({ title, amount, input, shows, effect, takesBack, takenBack, inParts, readsAlike, putsBack, keepsOtherwise, elsewhere, run, changes, hasMoreChanges, questions, decisions, checks, hasOpenDocuments, isMarked, twoWays, oneOf, promised, otherDay, notAttached, cameIn, speaksFor, onlyClaimed, standsOtherwise, appointment, nobodyReads, askedOtherwise, letterWaits, unfinished, papers, moving, unread, phones, danger, answered, inFiles, files, peopleNeeded, ownAllowed, cameAgain, wanted }: ApprovalView, now: Now | null): string {
  return JSON.stringify([
    title, amount, input, shows, effect, takesBack, takenBack, inParts, readsAlike && [readsAlike.key, readsAlike.at], putsBack && [putsBack.at, putsBack.fields], ...(keepsOtherwise.length > 0 ? [keepsOtherwise.map(({ field, how, by }) => [field, how, by])] : []), elsewhere && [elsewhere.kind, elsewhere.to, elsewhere.for, elsewhere.count], run.caseKey, run.subject, run.isTest, changes, hasMoreChanges, questions.map(({ id, text, answer }) => [id, text, answer]), decisions.filter(counts).map(({ person, answer }) => [person, answer]),
    // a card of Monday says what "tomorrow" means on Monday: on Wednesday nobody may say yes with it
    checks, hasOpenDocuments, isMarked, twoWays, oneOf, promised, ...(otherDay ? [otherDay] : []), ...(notAttached ? [notAttached] : []), ...(cameIn ? [cameIn] : []), ...(speaksFor ? [speaksFor] : []), ...(onlyClaimed ? [onlyClaimed] : []), ...(standsOtherwise ? [standsOtherwise] : []), ...(appointment ? [appointment] : []), ...(nobodyReads.length > 0 ? [nobodyReads] : []), ...(askedOtherwise ? [askedOtherwise.wishes, askedOtherwise.more] : []), ...(letterWaits ? [letterWaits] : []), unfinished, ...(papers ? [papers] : []), movedOf(moving).map(({ path, written: there, reads }) => [path, there, reads]), unread, ...(phones.length > 0 ? [phones] : []), answered, now?.answered ?? [], inFiles, files.map(({ id }) => id), peopleNeeded, ownAllowed, now && now.kind !== 'same' ? [now.kind, now.why, now.changes, now.isCut] : null, ...aboutNews(cameAgain), ...danger.map(({ id, says, sentences }) => [id, says, sentences]),
  ...aboutWanted(wanted),
  ])
}

const movedOf = (moving: ApprovalView['moving']): NonNullable<ApprovalView['moving']>['words'] => moving?.words.filter(({ isMoved }) => isMoved) ?? []

const titleOf = ({ title, amount }: ApprovalView, writer: CardWriter): string => {
  const name = written(titleOfApprovalIn(writer.language, title))
  return writer.titled(amount ? `${name}: ${writer.money(amount)}` : name)
}

/** Each field has its own row. Where that is more than fits, an entry of a list has one row for all of its fields, so that an invoice with some lines can be answered there. */
function cardThatFits(view: ApprovalView, now: Now | null, writer: CardWriter, personId: string): { card: AskCard; fits: boolean } {
  const long = fitted(cardOf(view, now, writer, personId, writer.rows(view.input, view.inputFields)))
  const rows = long.fits ? null : writer.shortRows(view.input, view.inputFields)
  const short = rows && fitted(cardOf(view, now, writer, personId, rows))
  return short?.fits ? short : long
}

/** What would come of a yes. A text is in rows of its own, because a row of a card is short. */
function comesOfIt({ as, parts, others, people, records, leftOut, facts, rights, versions = [] }: NonNullable<ApprovalView['shows']>, writer: CardWriter): AskCard['rows'] {
  const say = writer.say.bind(writer)
  const side = (of: 'shows_now' | 'shows_then', words: string) => inRows(words === '' ? say('shows_nothing') : writer.text(words)).map((value, index) => ({ name: index === 0 ? say(of) : '', value }))
  const may = (right: string | null): string => (right === null ? say('shows_may_nothing') : isMay(right) ? say(`shows_may_${right}`) : writer.text(right))
  // a card is short, so only those stand there for whom something changes
  const changes = rights?.rows.filter(({ before, after }) => before !== after) ?? []
  const same = rights ? rights.rows.length - changes.length + rights.more - rights.moreChanges : 0
  return [
    ...(as ? [{ name: say('shows_as'), value: writer.text(as.handle === null ? as.name : `${as.name}, ${as.handle}`) }] : []),
    ...parts.flatMap(({ to, title, text, before, described = [] }) => [
      { name: to === null ? say(before === undefined ? 'shows_text' : 'shows_change') : writer.text(to), value: title === null ? '' : writer.text(title) },
      ...(before === undefined ? [] : side('shows_now', before)),
      ...(text === null ? [] : before === undefined ? inRows(writer.text(text)).map((value) => ({ name: '', value })) : side('shows_then', text)),
      ...described.map((words, index) => ({ name: say('shows_described', { number: String(index + 1) }), value: words === null ? say('shows_not_described') : writer.text(words) })),
    ]),
    ...versions.map(({ version, by, at, comment, isNow }) => ({
      name: say(isNow ? 'shows_version_now' : 'shows_version', { version: writer.text(version) }),
      value: [by === null ? null : writer.text(by), at === null ? null : isShownMoment('at', at) ? writer.moment(at) : writer.text(at), comment === null ? null : writer.text(comment)].filter((one) => one !== null).join(', '),
    })),
    ...changes.map(({ who, standsFor, before, after }) => ({ name: standsFor === undefined ? writer.text(who) : say(`shows_for_${standsFor}`, { who: writer.text(who) }), value: say('from_to', { before: may(before), now: may(after) }) })),
    ...(rights && rights.moreChanges > 0 ? [{ name: `+ ${rights.moreChanges}`, value: say('shows_rights_more') }] : []),
    ...(same > 0 ? [{ name: say('shows_rights_same'), value: String(same) }] : []),
    ...(others.length > 0 ? [{ name: `+ ${others.length}`, value: writer.list(others.map((name) => writer.text(name))) }] : []),
    ...(people === null ? [] : [{ name: say('shows_people'), value: say(people === 1 ? 'shows_person_one' : 'shows_person_other', { count: String(people) }) }]),
    ...(records === null ? [] : [{ name: say('shows_records'), value: String(records) }]),
    ...(leftOut.length === 0 ? [] : [{ name: say('shows_left_out'), value: writer.list(leftOut.map(({ name, why }) => say(`shows_why_${why}`, { name: writer.text(name) }))) }]),
    // what stands below an email can be as long as a text
    ...facts.flatMap(({ kind, value }) => (isShownMoment(kind, value) ? [writer.moment(value)] : kind === 'below' ? inRows(writer.text(value)) : [writer.text(value)]).map((words, index) => ({ name: index === 0 ? say(`shows_${kind}`) : '', value: words }))),
  ].filter(({ name, value }) => name !== '' || value !== '')
}
/** Cut between two words where there is one. */
const inRows = (text: string): string[] => text.match(new RegExp(`[^]{1,${LONGEST_VALUE}}(?=\\s|$)|[^]{1,${LONGEST_VALUE}}`, 'gu'))?.map((row) => row.trim()).filter((row) => row !== '') ?? []

function cardOf(view: ApprovalView, now: Now | null, writer: CardWriter, personId: string, input: AskCard['rows']): AskCard {
  const { language } = writer
  const say = writer.say.bind(writer)
  const yeses = view.decisions.filter((one) => one.answer === 'yes' && counts(one)).length
  const fieldsOf = ({ in: part, source }: Pick<Change, 'in' | 'source'>): Fields => (part === 'input' ? view.inputFields : (part === 'data' && view.seen.find((one) => one.source.id === source)?.fields) || NO_FIELDS)
  const fromTo = (before: string, after: string): string => say('from_to', { before, now: after })
  const came = cameOnCard(view.cameAgain, writer)
  const real = realNow(view.checks, view.input)
  const openIn = (isOfThese: (one: ApprovalView['unfinished'][number]) => boolean): string[] =>
    view.unfinished.filter(isOfThese).map(({ path, kind, written: there, read, is, language = '', theirs = [], inField, amountIs = 'without_tax', messages }) => {
      const words = { field: written(nameOf(wayOf(path), view.inputFields)), written: written(there) }
      if (kind === 'sum' || kind === 'weekday') return is === null ? say(`open_${kind}_unknown`, words) : say(`open_${kind}`, { ...words, is: kind === 'sum' ? written(is) : writer.dayOfWeek(Number(is)) })
      if (kind === 'wrong_amount') return [say(`open_wrong_amount_${amountIs}`, words), ...(read === null ? [] : [say('open_wrong_amount_field', { read: written(read) })]), ...(is === null ? [] : [say(amountIs === 'without_tax' ? 'open_wrong_amount_with_tax' : 'open_wrong_amount_right', { is: rightAmount(is, writer) })])].join(' ')
      if (kind === 'messages') return say(messages !== undefined && messages.could < messages.are ? 'open_messages_signs' : 'open_messages', { ...words, are: String(messages?.are ?? ''), could: String(messages?.could ?? '') })
      if (kind === 'for_colleagues' && read !== null) return say(inField ? 'open_for_colleagues_field' : 'open_for_colleagues_read', { ...words, read: written(read) })
      if (kind === 'form_of_you' && read !== null) return say(inField ? 'open_form_of_you_field' : 'open_form_of_you_read', { ...words, read: written(read) })
      if (kind === 'closed_link' && read !== null) return say('open_closed_link_read', { ...words, read: written(read) })
      if (kind === 'other_day' && read !== null) return is === null ? say('open_other_day_either', { ...words, read: written(read) }) : say('open_other_day_read', { ...words, read: written(read), is: writer.longDay(is) })
      if (kind === 'other_clock' && read !== null && is !== null) return say('open_other_clock_read', { ...words, read: written(read), zone: written(is.slice(is.indexOf('[') + 1, -1)), is: is.includes('T') ? writer.onClock(is) : writer.longDay(is.slice(0, 10)) })
      if (kind === 'other_number' && read !== null) return say('open_other_number_read', { ...words, read: written(read), is: is === null ? '' : writer.decimal(is) })
      return say(read === null ? `open_${kind}` : kind === 'of_another' ? 'open_of_another_read' : kind === 'known' ? 'open_known_read' : kind === 'signed' ? 'open_signed_read' : 'open_salutation_read', { ...words, read: written(read ?? ''), language: writer.languageName(language || 'und'), theirs: writer.either(theirs.map((one) => writer.languageName(one))) })
    })
  return {
    title: titleOf(view, writer),
    asked: writer.asked(view),
    rows: [
      caseOnCard(view.run, writer),
      ...input,
      ...came.rows,
      ...(view.shows ? comesOfIt(view.shows, writer) : []),
      ...view.limits.map((limit) => {
        const amount = (value: string): string => (limit.currency === null ? say('times', { count: value }) : writer.money({ value, currency: limit.currency }))
        const after = calculate(limit.left, '-', limit.takes)
        const word = `left_${limit.per}`
        return { name: say((['hour', 'day', 'week', 'month', 'case'].includes(limit.per) ? word : 'left_other') as CardWord), value: after === null || after.startsWith('-') ? say('left_short', { left: amount(limit.left) }) : say('left', { left: amount(limit.left), after: amount(after) }) }
      }),
      ...wantedOnCard(view.wanted, writer),
      view.countsAt ? { name: say('counts_at'), value: writer.second(view.countsAt) } : { name: say(view.goesAt ? 'goes_at' : 'until'), value: writer.moment(view.goesAt ?? view.until) },
      ...view.changes.map((change) => {
        const fields = fieldsOf(change)
        const inside = insideOf(wayOf(change.path), fields)
        const side = (is: 'before' | 'now'): string => (!Object.hasOwn(change, is) ? say('not_there') : change.in === 'amount' && change[is] ? writer.money(change[is] as { value: string; currency: string }) : writer.line(change[is], inside))
        return { name: say('different', { name: change.in === 'amount' ? say('amount') : written(nameOf(wayOf(change.path), fields)) }), value: fromTo(side('before'), side('now')) }
      }),
      ...(now?.changes ?? []).map((change) => {
        const seen = view.seen.find(({ receipt }) => receipt === change.receipt)
        const fields = seen?.fields ?? NO_FIELDS
        const place = [change.record, change.field === null ? null : nameOf([change.field], fields)].flatMap((part) => (part === null ? [] : [written(part)])).join(': ')
        const inside = change.field === null ? fields : insideOf([change.field], fields)
        return {
          name: say('different_now', { name: place || say('whole') }),
          value: change.values === 'other_person' ? say('other_person', { name: written(seen?.forPerson ?? say('somebody')) }) : change.isGone ? say('gone') : change.values === 'too_large' ? say('more_changed') : fromTo(writer.line(change.before, inside), writer.line(change.now, inside)),
        }
      }),
      ...view.questions.flatMap(({ text, askedBy, answer, answeredBy }) => [
        { name: say('asked_by', { who: written(askedBy) }), value: writer.text(text) },
        answeredBy === null ? { name: '', value: say('no_answer') } : { name: say('answered_by', { who: written(answeredBy) }), value: writer.text(answer ?? '') },
      ]),
    ],
    notes: [
      // the letter itself stands on the page: a card goes to another program
      ...view.danger.map(({ says }) => say('danger', { says: writer.list(says.map((one) => say(`danger_${one}`))) })),
      ...(view.danger.some(({ file }) => file !== null) ? [say('danger_in_file')] : []),
      ...(view.askedOtherwise === null ? [] : [askedOtherwiseOnCard(view.askedOtherwise, writer)]),
      ...(view.letterWaits === null ? [] : [letterWaitsOnCard(view.letterWaits, writer)]),
      ...(now?.kind === 'changed' ? [say('changed'), ...(now.isCut ? [say('more_changed')] : [])] : now?.kind === 'cannot_tell' ? [say(`cannot_tell_${now.why ?? 'unavailable'}`)] : []),
      ...came.notes,
      ...(real === null ? [] : [say('real_people', { who: realOnCard(real, writer) })]),
      ...[...(now?.answered ?? []), ...view.answered].map(({ by, at, text }) => say(text === '' ? 'answered_hidden' : 'answered', { who: written(by ?? say('somebody')), at: writer.moment(at), text: writer.text(text) })),
      ...(now?.answered?.length ? [say('answered_since')] : []),
      ...(view.isAnswer && now !== null && now.kind !== 'cannot_tell' && now.answered === null ? [say('answered_unknown')] : []),
      ...(view.mailSender === null ? [] : [say(`mail_${view.mailSender}`)]),
      ...(view.mailInCopy ? [say('mail_in_copy')] : []),
      ...(view.notNow === null ? [] : [say(`not_now_${view.notNow.because}`, { place: written(view.notNow.zone.split('/').at(-1)!.replaceAll('_', ' ')), at: writer.moment(view.notNow.until) })]),
      ...(view.readsAlike === null ? [] : [say('reads_alike', { what: writer.list([...(view.readsAlike.key === null ? [] : [writer.text(view.readsAlike.key)]), ...(view.readsAlike.amount === null ? [] : [writer.money(view.readsAlike.amount)]), writer.moment(view.readsAlike.at)]) }), ...(view.readsAlike.isDone ? [] : [say('reads_alike_open')])]),
      ...(view.putsBack === null ? [] : changedBackOnCard(view.putsBack, view.inputFields, writer)),
      ...view.keepsOtherwise.map((one) => keptOnCard(one, view.inputFields, writer)),
      ...view.unread.map(({ path, address, near, phone }) => {
        const words = { field: written(nameOf(wayOf(path), view.inputFields)), address: written(address) }
        if (phone !== null && phone.is !== 'nowhere') {
          const meant = near.length === 0 || phone.is === 'other_country' ? '' : ` ${say('phone_meant', { near: writer.either(near.map((one) => written(one))) })}`
          return say(`phone_${phone.is}`, { ...words, read: written(phone.read ?? ''), country: writer.countryName(phone.country) }) + meant
        }
        return near.length === 0 ? say('unread', words) : say('unread_near', { ...words, near: writer.list(near.map((one) => written(one))) })
      }),
      ...view.oneOf.map((one) => severalOnCard(one, writer)),
      ...openIn(({ kind }) => ['of_another', 'for_colleagues', 'closed_link'].includes(kind)),
      ...(view.speaksFor === null ? [] : [speaksForOnCard(view.speaksFor, writer)]),
      ...(view.onlyClaimed === null ? [] : [onlyClaimedOnCard(view.onlyClaimed, writer)]),
      ...(view.standsOtherwise === null ? [] : [standsOnCard(view.standsOtherwise, writer)]),
      ...(view.promised === null ? [] : [promisedOnCard(view.promised, writer)]),
      ...openIn(({ kind }) => kind === 'promised' || kind === 'granted'),
      ...openIn(({ kind }) => kind === 'wrong_amount'),
      ...(view.otherDay === null ? [] : [otherDayOnCard(view.otherDay, writer)]),
      ...(view.notAttached === null ? [] : [notAttachedOnCard(view.notAttached, writer)]),
      ...openIn(({ kind }) => kind === 'not_attached'),
      ...(view.cameIn === null ? [] : [cameInOnCard(view.cameIn, view.inputFields, writer)]),
      ...(view.appointment === null ? [] : [oddTimeOnCard(view.appointment, writer)]),
      ...(view.nobodyReads.length === 0 ? [] : [nobodyOnCard(view.nobodyReads, view.inputFields, writer)]),
      ...papersOnCard(view, writer),
      ...movedOf(view.moving).map(({ path, written: there, says, writtenOn, meant, reads }) => {
        const words = { field: written(nameOf(wayOf(path), view.inputFields)), written: written(there ?? ''), from: writer.weekday(writtenOn), on: writer.weekday(view.moving!.on) }
        const named = (day: string): string => (says === 'week' ? say('moved_week', { from: writer.weekday(day) }) : says === 'month' ? writer.month(day) : says === 'moment' ? writer.moment(day) : writer.weekday(day))
        if (says === 'moment' || says === 'date') return say(there === null ? 'moved_field_over' : 'moved_over', { ...words, meant: named(meant) })
        return say(reads === null ? 'moved_either' : 'moved', { ...words, meant: named(meant), ...(reads !== null && { reads: named(reads) }) })
      }),
      ...view.twoWays.map(({ path, kind, written: there, took, other, tells, by, writtenOn, timeZone }) => {
        const words = { field: written(nameOf(wayOf(path), view.inputFields)), written: written(there) }
        if (kind === 'moment') return say(other === took ? 'two_whose' : 'two_moment', { ...words, zone: written(timeZone ?? ''), other: writer.onClock(other), took: writer.onClock(took) })
        if (writtenOn !== null) return say('two_counted', { ...words, from: writer.weekday(writtenOn), other: writer.weekday(other), took: writer.weekday(took) })
        const which = kind === 'day' ? say('two_day', { ...words, took: writer.longDay(took), other: writer.longDay(other) }) : say(took.includes('.') ? 'two_part' : 'two_whole', { ...words, whole: took.includes('.') ? other : took, part: writer.decimal(took.includes('.') ? took : other) })
        return `${which} ${say(`two_by_${tells}`, { by: tells === 'language' ? writer.languageName(by ?? '') : written(by ?? '') })}`
      }),
      ...openIn(({ kind }) => !['of_another', 'for_colleagues', 'closed_link', 'promised', 'granted', 'not_attached', 'wrong_amount'].includes(kind)),
      ...view.farAbove.map(({ what, before, highest, half, since }) => {
        const size = (value: string): string => (what === 'amount' ? writer.money({ value, currency: view.amount?.currency ?? '' }) : what === 'currency' ? written(value) : writer.number(value))
        return say(`far_${what}`, { count: writer.number(String(before)), highest: size(highest), half: size(half ?? ''), since: writer.dayOf(since) })
      }),
      ...view.phones.map(({ path, country, kind, isHome }) => {
        const words = { field: written(nameOf(wayOf(path), view.inputFields)), country: writer.countryName(country) }
        return `${country === null ? say('phone_unknown', words) : say(isHome ? 'phone_home' : 'phone_in', words)}${kind === null ? '' : ` ${say(`phone_kind_${kind}`)}`}`
      }),
      say(view.effect),
      ...(view.realSystem === undefined || real !== null ? [] : [say('real_system', { system: written(view.realSystem) })]),
      ...(view.takesBack ? [say('takes_back')] : []),
      ...(view.takenBack ? [say('taken_back', { who: written(view.takenBack.person ?? say('somebody')), at: writer.moment(view.takenBack.at) })] : []),
      ...(view.inParts ? [partsOnCard(view.inParts, writer)] : []),
      ...(view.elsewhere ? elsewhereOnCard(view.elsewhere, writer) : []),
      ...neverOnCard(view.neverBy, writer),
      ...(view.isAboutYou ? [say('about_you')] : []),
      ...(view.hasMoreChanges ? [say('more_changed')] : []),
      ...(view.countsAt ? [countsOnCard(view, view.countsAt, writer)] : view.goesAt ? [say('put_off', { who: writer.list([...new Set(view.decisions.filter((one) => one.answer === 'yes' && counts(one)).map(({ person }) => written(person)))]), at: writer.moment(view.goesAt) })] : view.you.why === 'said_yes' ? [say('said_yes')] : view.peopleNeeded > 1 ? [say('people', { needed: String(view.peopleNeeded), have: String(yeses) })] : []),
      ...(view.you.asStandIn ? [say('stand_in', { role: roleOnCard(language, view.role) })] : []),
      ...(view.ownAllowed !== null && view.run.startedBy.id === personId ? [say('own', { reason: written(view.ownAllowed) })] : []),
      ...view.asksFirst.map((reason) => say(`first_${reason}`)),
      ...(view.isMarked ? [say('marked')] : []),
      ...(view.hasOpenDocuments ? [say('documents')] : []),
      ...view.inFiles.flatMap((file) => inFileOnCard(file, writer)),
      ...view.checks.filter(({ name: by }) => real === null || by !== REAL_PEOPLE_CHECK).flatMap(({ name: by, reason: said, isAway, judged }) => {
        if (judged !== null) return againstRule(by, said, judged, writer)
        const { name, reason } = checkIn(language, by, said)
        return reason !== null ? [say('check_says', { name: written(name), reason: writer.text(reason) })] : isAway ? [say('check_away', { name: written(name) })] : []
      }),
      ...(view.files.length > 0 ? [say('files', { names: writer.list(view.files.map(({ name }) => written(name))) })] : []),
      ...(view.run.isTest ? [say('test')] : []),
    ],
    fields: [],
  }
}

/** What the system makes of it, as the last times have shown: of a text that it cuts, where it will end. */
function keptOnCard({ field, how, by, stays }: ApprovalView['keepsOtherwise'][number], inputFields: Fields, writer: CardWriter): string {
  const size = by === null ? '' : writer.number(String(Math.abs(by)))
  const way = how === 'day' || how === 'time' ? `${how}_${by !== null && by < 0 ? 'earlier' : 'later'}` : how === 'smaller' ? `smaller_${by === 100 ? 100 : 1000}` : how
  return writer.say(`kept_${way}` as 'kept_cut', { field: written(nameOf(field.split('.'), inputFields)), by: size, end: written([...(stays ?? '')].slice(-LETTERS_OF_END).join('')) })
}
/** So much of the end shows where it is. */
const LETTERS_OF_END = 30

/** "100.00 EUR", as the language writes it. */
function rightAmount(is: string, writer: CardWriter): string {
  const [value = '', currency] = is.split(' ')
  return currency === undefined ? writer.decimal(value) : writer.money({ value, currency })
}

/** It would change back what somebody has changed since. */
function changedBackOnCard({ at, fields, isTheirs, takenBack, saidNo, inTurns }: NonNullable<ApprovalView['putsBack']>, inputFields: Fields, writer: CardWriter): string[] {
  const say = writer.say.bind(writer)
  const value = (field: string, one: string | null): string => (one === null ? say('changed_back_nothing') : writer.line(one, insideOf(field.split('.'), inputFields)))
  const other = inTurns?.by.find(({ isSame }) => !isSame)
  const turns = inTurns && other ? say(inTurns.times > 1 ? 'turns_often' : 'turns_once', { at: writer.moment(other.at), who: say(other.kind === 'workflow' ? 'turns_workflow' : other.isTalk ? 'turns_talk' : other.within === null ? 'turns_agent' : 'turns_within', { title: written(other.title), within: written(other.within ?? '') }), count: writer.number(String(inTurns.times)) }) : null
  return [
    [turns ?? (takenBack ? say('changed_back_undone', { at: writer.moment(at), who: takenBack.person === null ? say('changed_back_somebody') : written(takenBack.person), undone: writer.moment(takenBack.at) }) : say('changed_back', { at: writer.moment(at) })), ...(fields.length > 0 ? [] : [say(isTheirs ? 'changed_back_theirs' : 'changed_back_list')])].join(' '),
    ...fields.map(({ field, now, wanted }) => say(wanted === null ? 'changed_back_row' : 'changed_back_will', { field: written(nameOf(field.split('.'), inputFields)), now: value(field, now), wanted: value(field, wanted) })),
    ...(saidNo ? [say('changed_back_no', { at: writer.moment(saidNo.at) })] : []),
  ]
}

/** Somebody writes that this was promised to them. */
function promisedOnCard({ sentences, more, isTheirs, amounts }: NonNullable<ApprovalView['promised']>, writer: CardWriter): string {
  const say = writer.say.bind(writer)
  return [
    ...(sentences.length > 0 ? [say('promised', { said: sentences.map((one) => `“${written(one)}”`).join(' ') })] : [say('promised_hidden')]),
    ...(more > 0 ? [say('promised_more', { count: writer.number(String(more)) })] : []),
    ...(isTheirs && sentences.length > 0 ? [say('promised_theirs')] : []),
    say(amounts.length > 0 ? 'promised_amount' : 'promised_look', { amounts: writer.list(amounts.map(({ value, currency }) => (currency === null ? writer.number(value) : writer.money({ value, currency })))) }),
  ].join(' ')
}

/** Whoever writes speaks for a customer, and nothing that was read says that they may. */
function speaksForOnCard({ sentences, more, isTheirs, proof, does, gives, whose }: NonNullable<ApprovalView['speaksFor']>, writer: CardWriter): string {
  const say = writer.say.bind(writer)
  const of = whose === null ? '' : '_of'
  return [
    sentences.length > 0 ? say('speaks_for', { said: sentences.map((one) => `“${written(one)}”`).join(' ') }) : say('speaks_for_hidden'),
    ...(more > 0 ? [say('promised_more', { count: writer.number(String(more)) })] : []),
    ...(isTheirs && sentences.length > 0 ? [say('promised_theirs')] : []),
    say(`speaks_for_${proof ?? 'nothing'}`),
    ...(does === null ? [] : [say(`speaks_for_${does}${of}`, { gives: writer.list(gives.map((one) => `“${written(one)}”`)), whose: written(whose ?? '') }), say('speaks_for_yes')]),
  ].join(' ')
}

/** "Your lamp is on its way", and at the order stands that it is packed. */
function standsOnCard({ all, more }: NonNullable<ApprovalView['standsOtherwise']>, writer: CardWriter): string {
  const say = writer.say.bind(writer)
  return [
    ...all.map(({ written: sentence, field, value }) =>
      say(field === null ? 'stands_hidden' : 'stands', { written: `“${written(sentence)}”`, there: field === null ? '' : `“${written(field)}: ${value === null || value === '' ? say('claim_empty') : written(value)}”` })),
    ...(more > 0 ? [say('promised_more', { count: writer.number(String(more)) })] : []),
    say('stands_sure'),
  ].join(' ')
}

/** "I have sent the lamp back", and only they say so. */
function onlyClaimedOnCard({ all, writes }: NonNullable<ApprovalView['onlyClaimed']>, writer: CardWriter): string {
  const say = writer.say.bind(writer)
  const there = ({ field, value }: { field: string | null; value: string | null }): string => `“${written(field ?? '')}: ${value === null || value === '' ? say('claim_empty') : written(value)}”`
  return [
    ...all.flatMap(({ kind, sentences, more, isTheirs, says }) => [
      say(sentences.length > 0 ? 'claim' : 'claim_hidden', { what: say(`claim_${kind}`), said: sentences.map((one) => `“${written(one)}”`).join(' ') }),
      ...(more > 0 ? [say('promised_more', { count: writer.number(String(more)) })] : []),
      ...(isTheirs && sentences.length > 0 ? [say('promised_theirs')] : []),
      says === null ? say('claim_nothing') : say(says.field === null ? `claim_${says.says}_hidden` : `claim_${says.says}`, { there: there(says) }),
    ]),
    ...(writes.length > 0 ? [say('claim_writes', { written: writes.map((one) => `“${written(one)}”`).join(' ') })] : []),
    say('claim_sure'),
  ].join(' ')
}

/** Something was to be attached, and it is not here. */
function notAttachedOnCard({ sentences, more, isTheirs, why }: NonNullable<ApprovalView['notAttached']>, writer: CardWriter): string {
  const say = writer.say.bind(writer)
  return [
    sentences.length > 0 ? say('not_here', { said: sentences.map((one) => `“${written(one)}”`).join(' ') }) : say('not_here_hidden'),
    ...(more > 0 ? [say('promised_more', { count: writer.number(String(more)) })] : []),
    ...(isTheirs && sentences.length > 0 ? [say('promised_theirs')] : []),
    say(`not_here_${why}`),
  ].join(' ')
}

/** It rests on a text that holds on other days than the one of the order. */
function otherDayOnCard({ says, documents, of, askedOn }: NonNullable<ApprovalView['otherDay']>, writer: CardWriter): string {
  const say = writer.say.bind(writer)
  const held = documents.map(({ title, from, until }) => {
    const days = { from: from === null ? '' : writer.longDay(from), until: until === null ? '' : writer.longDay(until) }
    return say(from === null ? 'terms_until' : until === null ? 'terms_from' : 'terms_between', { title: title === null ? say('terms_theirs') : `“${written(title)}”`, ...days })
  })
  return [
    of === null ? say('terms_nobody', { day: writer.longDay(askedOn!) }) : of.day === null ? say('terms_hidden') : say(`terms_of_${of.kind}`, { day: writer.longDay(of.day) }),
    ...held,
    says.length === 0 ? say('terms_all') : say('terms_says', { says: writer.list(says.map((one) => `“${written(one)}”`)) }),
  ].join(' ')
}

/** They have written, nobody has answered, and this reminds them to pay. */
function letterWaitsOnCard({ wants, letters, more }: NonNullable<ApprovalView['letterWaits']>, writer: CardWriter): string {
  const say = writer.say.bind(writer)
  return [
    say('waits'),
    ...letters.map(({ writtenAt, stands, by, run }) => `${say(`waits_${by}`, { at: writer.moment(writtenAt) })} ${run === null ? say('waits_hidden') : say(`waits_${stands}`, { workflow: `“${written(run.workflowTitle)}”` })}`),
    ...(more > 0 ? [say('waits_more', { count: writer.number(String(more)) })] : []),
    ...(wants.length === 0 ? [say('waits_always')] : wants.map(({ what, sentence }) => `${say(`waits_${what}`)}${sentence === null ? '' : ` “${written(sentence)}”`}`)),
    say('waits_yes'),
  ].join(' ')
}

/** "Please do not call me", and this is a call. Or "please let a person answer me", and an agent has written it. */
function askedOtherwiseOnCard({ wishes, more, isTheirs, time }: NonNullable<ApprovalView['askedOtherwise']>, writer: CardWriter): string {
  const say = writer.say.bind(writer)
  const [forPerson, ways] = [wishes.filter(({ what }) => what === 'person'), wishes.filter(({ what }) => what !== 'person')]
  const quoted = (some: typeof wishes): string => some.map(({ sentence }) => `“${written(sentence)}”`).join(' ')
  const against = ways.map(({ what, hours }) => (hours === null ? say(`reach_${what as Exclude<typeof what, 'person'>}`) : say(hours.isNot ? 'reach_hours_not' : 'reach_hours', { from: hours.from, until: hours.until === '00:00' ? '24:00' : hours.until })))
  return [
    ...(forPerson.length > 0 ? [say('reach_for_person', { said: quoted(forPerson) })] : []),
    ...(ways.length > 0 ? [say('reach', { said: quoted(ways) })] : []),
    ...(wishes.length === 0 ? [say('reach_hidden')] : []),
    ...new Set(against),
    ...(time === null ? [] : [say('reach_time', { time })]),
    ...(more > 0 ? [say('promised_more', { count: writer.number(String(more)) })] : []),
    ...(isTheirs && wishes.length > 0 ? [say('promised_theirs')] : []),
    say(forPerson.length > 0 ? 'reach_for_person_yes' : 'reach_yes'),
  ].join(' ')
}

/** It goes to an address that nobody reads, and somebody waits for the answer. */
function nobodyOnCard(all: ApprovalView['nobodyReads'], fields: ApprovalView['inputFields'], writer: CardWriter): string {
  const say = writer.say.bind(writer)
  return [
    ...all.flatMap(({ path, address, why, near, isHidden }) => [
      path === null ? say(why === 'colleague' ? 'colleague_answer' : 'nobody_answer', { address: written(address) }) : say(`nobody_${why}`, { field: written(nameOf(wayToList(path), fields)), address: written(address) }),
      near.length > 0 ? say(near.length === 1 ? 'nobody_near' : 'nobody_several', { near: writer.list(near.map((one) => written(one))) }) : say(isHidden ? 'nobody_hidden' : 'nobody_unknown'),
    ]),
    ...(all.some(({ why }) => why !== 'colleague') ? [say('nobody_yes')] : []),
    ...(all.some(({ why }) => why === 'colleague') ? [say('colleague_yes')] : []),
  ].join(' ')
}

/** It says another day than the one on which something came in, or that somebody was too late. */
function cameInOnCard({ says, late, came }: NonNullable<ApprovalView['cameIn']>, fields: ApprovalView['inputFields'], writer: CardWriter): string {
  const say = writer.say.bind(writer)
  return [
    came.length === 0 ? say('came_hidden') : say('came_on', { days: writer.list(came.map((day) => writer.longDay(day))) }),
    ...says.map(({ path, written: text, day }) => (text === null ? say('came_field', { field: written(nameOf(wayOf(path), fields)), day: writer.longDay(day) }) : say('came_text', { written: written(text), day: writer.longDay(day) }))),
    ...(says.length > 0 ? [say('came_counts')] : []),
    ...late.map((text) => say('came_late', { written: written(text) })),
  ].join(' ')
}

/** Something else stands in the calendar then, or it is over. */
function oddTimeOnCard({ from, until, isSeries, timeZone, taken, more, isPast, free }: NonNullable<ApprovalView['appointment']>, writer: CardWriter): string {
  const say = writer.say.bind(writer)
  const busy = taken.map((one) => `${one.of === null ? say('time_this') : written(one.of)}: ${writer.span(one.from, one.until)}${one.isOurs ? ` (${say('time_ours')})` : ''}`)
  return [
    say(isPast ? 'time_past' : 'time_taken', { when: writer.span(from, until), zone: written(timeZone) }),
    ...(isSeries ? [say('time_series')] : []),
    ...(busy.length > 0 ? [say('time_busy', { busy: busy.join('; ') })] : []),
    ...(more > 0 ? [say('time_more', { count: writer.number(String(more)) })] : []),
    ...(free.length > 0 ? [say('time_free', { free: free.map((one) => writer.span(one.from, one.until)).join('; ') })] : []),
    ...(busy.length > 0 ? [say('time_look')] : []),
  ].join(' ')
}

/** In an area for tests: who would get it for real all the same. */
function realOnCard({ written: there, hasMore, inPackage, answers, everybody }: RealNow, writer: CardWriter): string {
  const others = ([['more', hasMore], ['in_package', inPackage], ['answers', answers], ['everybody', everybody]] as const).flatMap(([name, is]) => (is ? [writer.say(`real_${name}`)] : []))
  const who = [...there.map((one) => written(one)), ...others]
  return who.length === 0 ? writer.say('real_somebody') : writer.list(who)
}

/** It names one of several that fit just as well. */
function severalOnCard({ by, name, took, others, more, tells, said, isTheirs, isCut, fields }: ApprovalView['oneOf'][number], writer: CardWriter): string {
  const say = writer.say.bind(writer)
  const of = ({ key, values }: typeof took): string => (Object.keys(values).length === 0 ? writer.text(key) : `${writer.text(key)} (${writer.line(values, fields)})`)
  if (isCut) return [say('several_first', { name: written(name ?? ''), took: of(took) }), ...(isTheirs ? [say('several_theirs')] : [])].join(' ')
  const count = writer.number(String(others.length + more + 1))
  const other = others[0] ? writer.text(others[0].key) : say('several_another')
  return [
    say(`several_${by}`, { count, name: written(name ?? ''), took: of(took) }),
    tells === 'nothing' ? say('several_nothing') : say(said === null ? 'several_hidden' : `several_${tells}`, { said: written(said ?? ''), other }),
    ...(others.length > 0 ? [say('several_others', { others: others.map(of).join('; ') })] : []),
    ...(more > 0 && others.length > 0 ? [say('several_more', { count: writer.number(String(more)) })] : []),
    ...(isTheirs ? [say('several_theirs')] : []),
  ].join(' ')
}

/** Whoever took a word back has not said it. */
const counts = ({ takenBackAt }: Pick<ApprovalView['decisions'][number], 'takenBackAt'>): boolean => takenBackAt === null

/** Everybody who has to has decided a moment ago. */
function countsOnCard(view: ApprovalView, countsAt: Date | string, writer: CardWriter): string {
  const said = view.decisions.filter(counts)
  const is = said.some(({ answer }) => answer === 'no') ? 'no' : 'yes'
  const whose = said.filter(({ answer }) => answer === is)
  const at = writer.second(countsAt)
  return whose.some(({ isMine }) => isMine) ? writer.say(`counts_own_${is}`, { at }) : writer.say(`counts_${is}`, { who: writer.list([...new Set(whose.map(({ person }) => written(person)))]), at })
}

/** This one is small, and what went out before without a yes for the same customer makes it a large one. */
function partsOnCard({ before, over, currency, same }: NonNullable<ApprovalView['inParts']>, writer: CardWriter): string {
  const size = (value: string): string => (currency === null ? writer.number(value) : writer.money({ value, currency }))
  if (before === null) return writer.say('parts_unknown', { over: size(over) })
  if (before.count === 0 || before.since === null) return writer.say('parts_alone', { over: size(over) })
  const say = { sum: size(before.sum), count: writer.number(String(before.count)), since: writer.dayOf(before.since), over: size(over), whom: writer.list(same.map((one) => writer.text(one))) }
  return writer.say(before.count === 1 ? 'parts_one' : 'parts_other', say)
}

/** It goes to another account, address or mailbox than before. What the letter says about that proves nothing, so the card says how to ask. */
function elsewhereOnCard({ kind, to, for: whose, count, since, last, was }: NonNullable<ApprovalView['elsewhere']>, writer: CardWriter): string[] {
  const list = (all: readonly string[]): string => writer.list(all.map((one) => writer.text(one)))
  if (kind === 'unknown') return [writer.say('elsewhere_unknown')]
  const say = { whom: list(whose), to: list(to) }
  if (kind === 'first' || since === null || last === null) return [writer.say('elsewhere_first', say), writer.say('elsewhere_ask')]
  const before = { ...say, count: writer.number(String(count)), since: writer.dayOf(since), last: writer.dayOf(last) }
  return [writer.say(count === 1 ? 'elsewhere_one' : 'elsewhere_other', before), ...(was === null ? [] : [writer.say('elsewhere_was', { was: list(was) })]), writer.say('elsewhere_ask')]
}

/** A file goes out as it is. So the card says what a rule has found in it, and what whoever gets it can open although no page shows it. */
function inFileOnCard({ name: said, found, beside, isUnread }: ApprovalView['inFiles'][number], writer: CardWriter): string[] {
  const say = writer.say.bind(writer)
  const name = said === null ? say('some_file') : written(said)
  const inWords = ({ what, count, names, inside }: (typeof beside)[number]): string => {
    const plain = { count: writer.number(String(count)), names: writer.list(names.map((one) => say('beside_name', { name: written(one) }))) }
    const words = what === 'hidden_cells' || what === 'hidden_text' ? say(`beside_${what}`, plain) : say(`beside_${what}_${count === 1 ? 'one' : 'other'}`, plain)
    return inside === null ? words : say('beside_inside', { what: words, name: written(inside) })
  }
  const all = beside.slice(0, MOST_BESIDE).map(inWords)
  return [
    ...(isUnread ? [say('file_unread', { name })] : found.length > 0 || beside.length === 0 ? [say('file_holds', { name })] : []),
    ...(all.length === 0 ? [] : [say('file_beside', { name, what: writer.list(beside.length > MOST_BESIDE ? [...all, say('beside_more')] : all) })]),
  ]
}
/** Of an archive with many files. The Console says all of it. */
const MOST_BESIDE = 6

const MOST_ON_CARD = 8
/** On which page of the scan of a pile it stands, or that it is out of two papers of it. A list whose rows are out of a paper each says nothing here. */
function papersOnCard({ papers, files, inputFields }: Pick<ApprovalView, 'papers' | 'files' | 'inputFields'>, writer: CardWriter): string[] {
  if (papers === null || (!papers.isMixed && papers.parts.length > 1)) return []
  const say = writer.say.bind(writer)
  const parts = papers.parts.slice(0, MOST_ON_CARD).map(({ from, to, fields }) => {
    const names = [...new Set(fields.map((way) => written(nameOf(wayOf(way), inputFields))))].slice(0, MOST_ON_CARD)
    return say(from === to ? 'papers_page' : 'papers_pages', { from: writer.number(String(from)), to: writer.number(String(to)), fields: writer.list(names) })
  })
  const name = files.find(({ id }) => id === papers.file)?.name
  return [say(papers.isMixed ? 'papers_mixed' : 'papers_one', { name: name === undefined ? say('papers_file') : say('papers_named', { name: written(name) }), count: writer.number(String(papers.documents)), parts: parts.join(' ') })]
}

/** The sentence that is against a rule in words, and why a model thinks so: the one who decides has to read the sentence, not only the name of the rule. */
const againstRule = (name: string, reason: string | null, { question, severity, sentence }: NonNullable<ApprovalView['checks'][number]['judged']>, writer: CardWriter): string[] => [
  writer.say('rule_says', { name: written(question === null ? name : nameOfRuleIn(name, writer.language)), severity: SEVERITY_WORDS[writer.language][severity], sentence: writer.text(sentence ?? '') }),
  ...(reason === null ? [] : [writer.say('rule_why', { reason: writer.text(reason) })]),
]

/** Once it is over, only what it was about and who has answered stay there. */
function over(view: ApprovalView, writer: CardWriter, link: string): AskNow {
  const say = writer.say.bind(writer)
  const isNo = view.state === 'refused'
  const said = view.decisions.filter((one) => one.answer === (isNo ? 'no' : 'yes') && counts(one))
  const [last] = said.slice(-1)
  const who = { who: writer.list([...new Set(said.map(({ person }) => written(person)))]) || say('somebody'), at: last ? writer.time(last.at) : '' }
  const nothing = view.state === 'given' && view.endedReason !== null
  const text = view.state === 'over' ? say('over_time') : view.state === 'withdrawn' ? say('over_not_needed') : say(isNo ? 'over_no' : nothing ? 'over_yes_nothing' : 'over_yes', who)
  const reason = isNo ? last?.reason : nothing || view.state === 'withdrawn' ? view.endedReason : null
  const { card } = fitted({ title: titleOf(view, writer), asked: writer.where, text, rows: [caseOnCard(view.run, writer), ...(reason ? [{ name: say('reason'), value: writer.text(reason) }] : [])], notes: [], fields: [] })
  return { kind: 'over', card, said: text, isOwn: view.decisions.some(({ isMine }) => isMine), link }
}
