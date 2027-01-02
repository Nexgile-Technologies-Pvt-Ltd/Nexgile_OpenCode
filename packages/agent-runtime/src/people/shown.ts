/**
 * What an approver reads, as plain text. The page of the inbox shows the same content with a better look; this text is what is kept word for
 * word with the decision, so that an auditor sees in two years what the person saw.
 */
import { pagesOfDocument } from '@nexgile/agent-spec/documents'
import { isMoved, type MovingWord, readAt, readsOn } from '@nexgile/agent-spec/moved-days'
import { isMay, type May, shownBefore, type StandsFor } from '@nexgile/agent-spec/shown-before'
import { lookAlikes, nameOfSign, written } from '@nexgile/agent-spec/signs'
import { countryIn } from '@nexgile/agent-spec/telephones'
import type { News } from '../came-again/index.ts'
import type { ApprovalRequest, AskReason, Json, JsonObject, KeptHow, LetterDanger, OddPhone, PhoneReached, ShownBefore, UnfinishedText } from '../contracts/index.ts'
import { fileIdsIn } from '../files/in-input.ts'
import { endOf } from '../gateway/text-end.ts'
import type { LimitLeft } from '../ledger/index.ts'
import type { FarAbove, SenderDoubt } from '../store/index.ts'
import { timeWords } from '../work-time/index.ts'
import { digestOf } from './digest.ts'

/** A question that an approver asked back, with its answer. */
export interface AskedBack {
  asked: string
  askedBy: string
  answer: string | null
  answeredBy: string | null
}

/** A file with which the run began, or one that was written in it. The approver could open it, and its digest says later which one that was. */
export interface BegunWith {
  name: string
  digest: string | null
  /** Of a file that the Runtime has written. */
  version?: number | null
  /** The version that has come after it. */
  newer?: string | null
}

/**
 * Of the files behind a request, those that its approvers see: the last version of each, and every one that the action gets, also when a newer one is
 * there. The yes is for the version that the input names, and for no other one.
 */
export function filesShown<File extends { id: string; newer: string | null }>(files: readonly File[], input: JsonObject): File[] {
  const named = new Set(fileIdsIn(input))
  return files.filter(({ id, newer }) => newer === null || named.has(id))
}

export const EFFECT_WORDS: Record<ApprovalRequest['effect'], string> = {
  reversible: 'Can be undone.',
  compensated: 'Cannot be undone. A second action can make up for it.',
  final: 'Cannot be undone.',
}

const KINDS_OF_PHONE = { mobile: 'a mobile telephone', landline: 'a landline', costly: 'it costs more than an ordinary call', satellite: 'a satellite telephone, which costs more than an ordinary call' } as const satisfies Record<NonNullable<PhoneReached['kind']>, string>
const placeOfPhone = (country: string | null, kind: PhoneReached['kind']): string => `${country === null ? 'Nobody can tell in which country it is' : countryIn('en', country)}${kind === null ? '' : `, ${KINDS_OF_PHONE[kind]}`}`
const phoneFrom = (from: PhoneReached['from']): string =>
  from === undefined ? 'Nobody in the case has said this number' : from.by === 'system' ? `Its number is from ${from.title === undefined ? 'a business system' : `“${line(from.title)}”`}` : from.by === 'package' ? 'Its number stands in the package' : from.by === 'others' ? 'Its number is from what the case began with' : 'A person has said its number'
function oddPhoneLine(path: string, address: string, near: readonly string[], { is, country, read }: OddPhone): string {
  const meant = near.length === 0 ? '' : ` Most likely ${near.map((one) => `“${line(one)}”`).join(' or ')} is meant.`
  const there = `“${line(read ?? '')}”`
  const place = country === null ? 'nobody can tell which' : countryIn('en', country)
  const says = {
    nowhere: '', added: `The agent has read ${there} without a country, and has put one in front by itself (${place}).`, other_country: `The agent has read ${there}, and this belongs to another country (${place}).`,
    dropped: `It says no country, and by what the agent has read it is not one of here: ${there}.`, landline: `It is a landline (${place}), and nobody reads a text message there.`,
  }[is]
  return `Telephone number: ${line(path.slice(1))}, “${line(address)}”. ${says}${is === 'other_country' ? '' : meant}`
}

/** Why the system itself wants a person to say yes (`ApprovalRequest.asksFirst`). */
export const FIRST_WORDS: Record<AskReason, string> = {
  public: 'Everybody can see this.',
  many: 'This goes to many people.',
  deletes: 'What this takes away is gone for good.',
  rights: 'This changes who may do what.',
  costs: 'This costs money.',
  starts: 'This starts a program over there, which can do more.',
  team: 'This changes what a whole team works with.',
  strangers: 'People who do not know each other would read the addresses of one another.',
  for_good: 'Nobody can ever bring this back, so a second person always decides.',
}

/** Beside the text of what would go out (`ShownBefore`). */
const FACT_WORDS: Record<NonNullable<ShownBefore['facts']>[number]['kind'], string> = {
  belongs_to: 'Belongs to', written_down_at: 'Is written down at', from_template: 'From the template', with_files: 'With the files', keeps: 'Stays in the history', takes: 'Takes what is there', makes: 'Makes', goes_to: 'Belongs afterwards to', stands_in: 'Stands in', seen_by: 'Seen by', at: 'Goes out at', until: 'Possible until', costs: 'Costs', left: 'Left before this', into: 'Goes to', lacks: 'Without a value', begins: 'Begins', ends: 'Ends', runs_already: 'Runs already', not_public: 'Leads to, and is not public', closed_above: 'Stays closed to others by', below: 'Below the email stands', discount: 'Discount', net: 'Without tax', tax: 'Tax', total: 'In all',
}
const LEFT_OUT_WORDS: Record<NonNullable<ShownBefore['leftOut']>[number]['why'], string> = {
  wants_none: 'wants no mail', no_address: 'has no address', bounced: 'mail to them comes back', not_there: 'is not there', twice: 'stands there twice', not_allowed: 'the account may not', closed: 'is closed', is_so_already: 'is so already', not_checked: 'nobody has checked the address', in_another: 'is or was in another one', no_marketing: 'gets no marketing mail in this system', no_consent: 'has not said yes to such mail',
}

const STANDS_FOR_WORDS: Record<StandsFor, (who: string) => string> = { everybody: (who) => `Everybody who may open ${who}`, us: (who) => `${who}, the account of this connection`, group: (who) => `The group ${who}` }
const MAY_WORDS: Record<May, string> = { read: 'may read', change: 'may change', own: 'may do everything' }
const mayLine = (right: string | null): string => (right === null ? 'nothing' : isMay(right) ? MAY_WORDS[right] : line(right))

/**
 * One line for a value. Text of somebody else cannot begin a line of its own, so it cannot look like one of ours. What nobody sees, turns
 * the text around or begins a new line in some viewers is written out.
 */
const line = (value: Json): string => {
  const json = written(JSON.stringify(value), (sign) => `\\u{${sign.codePointAt(0)!.toString(16)}}`)
  return typeof value === 'string' ? json.slice(1, -1).replaceAll('\\"', '"') : json
}

/** Two different values never have the same line: a text stands in quotation marks where it would look like nothing, or like another one. */
const valueLine = (value: Json): string => {
  const text = line(value)
  return typeof value === 'string' && (value === 'null' || value !== value.trim() || /^(?:".*"|\[.*\]|\{.*\}|)$/s.test(value)) ? `"${text}"` : text
}

const limitLine = ({ use: { counter, max, currency, per }, left }: LimitLeft): string =>
  `Limit: ${max}${currency === null ? '' : ` ${currency}`} for ${per === 'case' ? 'this case' : `each ${per}`}, ${line(counter.slice(counter.lastIndexOf('/') + 1))}. Left before this: ${left}`

/** `digest`: of all of it, so that somebody can say later which text the last of 200 people got. */
function comesOfIt(shows: ShownBefore, digest: string): string[] {
  const { as, parts, others, people, records, leftOut, facts, rights, versions = [] } = shownBefore(shows)
  const lines = ['What comes of a yes:']
  if (as) lines.push(`  In the name of: ${line(as.handle === null ? as.name : `${as.name}, ${as.handle}`)}`)
  for (const { to, title, text, before, files, described } of parts) {
    lines.push(`  ${[...(to === null ? [] : [`To ${valueLine(to)}`]), ...(title === null ? [] : [valueLine(title)])].join(': ') || 'One'}`)
    if (before !== undefined) lines.push(`    Now: ${valueLine(before)}`)
    if (text !== null) lines.push(before === undefined ? `    ${line(text)}` : `    Afterwards: ${valueLine(text)}`)
    if (files.length > 0) lines.push(`    With the files: ${files.map((id) => line(id)).join(', ')}`)
    for (const [index, words] of (described ?? []).entries()) lines.push(`    For people who cannot see picture ${index + 1}: ${words === null ? 'nobody has written what it shows' : valueLine(words)}`)
  }
  if (others.length > 0) lines.push(`  And ${others.length} more: ${others.map((name) => line(name)).join('; ')}`)
  if (people !== null) lines.push(`  Goes to ${people} ${people === 1 ? 'person' : 'people'}`)
  if (records !== null) lines.push(`  Changes ${records} ${records === 1 ? 'record' : 'records'}`)
  for (const { version, by, at, comment, isNow } of versions) lines.push(`  Version ${line(version)}${isNow ? ', the one of now' : ''}${by === null ? '' : `, by ${line(by)}`}${at === null ? '' : `, ${line(at)}`}${comment === null ? '' : `: ${line(comment)}`}`)
  for (const { who, about, standsFor, before, after } of rights?.rows ?? []) lines.push(`  ${standsFor === undefined ? line(who) : STANDS_FOR_WORDS[standsFor](line(who))}${about === null ? '' : ` (${line(about)})`}: ${mayLine(before)}${before === after ? ', as before' : `, afterwards ${mayLine(after)}`}`)
  if (rights && rights.more > 0) lines.push(`  And ${rights.more} more, with a change for ${rights.moreChanges}`)
  lines.push(...leftOut.map(({ name, why }) => `  Left out: ${line(name)}, ${LEFT_OUT_WORDS[why]}`), ...facts.map(({ kind, value }) => `  ${FACT_WORDS[kind]}: ${line(value)}`), `  SHA-256 of all of it: ${digest}`)
  return lines
}

const FAR_WORDS: Record<FarAbove['what'], string> = { amount: 'The amount is far above', currency: 'Another currency than', people: 'Goes to far more people than', records: 'Changes far more records than' }
const SENDER_WORDS: Record<SenderDoubt, string> = {
  not_proven: 'Nothing proves that an email behind this comes from the address in it.',
  passed_on: 'A letter behind this came through a form of a website, and nothing proves who has filled it in.',
  through_colleague: 'A colleague has passed on the letter behind this, and nothing proves who has written it.',
  failed: 'An email behind this comes from somebody else than it says: the check of its sender has failed.',
}

/** Why somebody is asked for a small one: what went out before for the same customer, without anybody's yes. */
function partsLine({ before, over, currency, same }: NonNullable<ApprovalRequest['inParts']>): string {
  const size = (value: string): string => (currency === null ? value : `${value} ${currency}`)
  if (before === null) return `Small ones are added up, and nobody can tell what this one belongs to. Nothing above ${size(over)} together goes out without a yes.`
  if (before.count === 0) return `Nothing above ${size(over)} goes out without a yes.`
  const whom = same.length === 0 ? '' : ` for ${same.map(line).join(', ')}`
  return `Small ones are added up: ${size(before.sum)}${whom} went out without a yes since ${before.since}, in ${before.count} ${before.count === 1 ? 'action' : 'actions'}. With this one it is more than ${size(over)}.`
}

/** What would be changed back, with what stands there now beside it. */
function backLines({ at, fields, isTheirs, takenBack, saidNo, inTurns }: NonNullable<ApprovalRequest['putsBack']>): string[] {
  const value = (one: string | null): string => (one === null ? 'nothing' : valueLine(one))
  return [
    `Changes back what somebody has changed since: the same was done here at ${at}${takenBack ? `, and taken back${takenBack.person === null ? '' : ` by ${line(takenBack.person)}`} at ${takenBack.at}` : ''}.`,
    ...fields.map(({ field, now, wanted }) => `${line(field)} now: ${value(now)}.${wanted === null ? '' : ` After a yes: ${value(wanted)}.`}`),
    ...(fields.length > 0 ? [] : [isTheirs ? 'What stands there now was read with the own access of a person, so it is not shown.' : 'What was done is not there any more.']),
    ...(inTurns ? [
      `Another one of ours sets this to something else: ${inTurns.times} times to and fro in the last seven days. The newest first:`,
      ...inTurns.by.map((one) => `  ${one.at}: the ${one.kind} “${line(one.title)}”${one.isTalk ? ' in a conversation' : one.within === undefined ? '' : ` in the workflow “${line(one.within)}”`} (${line(one.package)}) ${one.isSame ? 'to what is asked for here' : 'to something else'}${one.isAgreed ? ', after somebody said yes' : ''}`),
    ] : []),
    ...(saidNo ? [`Somebody was asked about the same at ${saidNo.at} and said no, so that it stays as it is now.`] : []),
  ]
}

const KEPT_WORDS: Readonly<Record<KeptHow, string>> = {
  cut: 'ends after', letters: 'loses letters such as ä or é', rounded: 'is rounded', larger: 'becomes larger', smaller: 'becomes smaller', day: 'becomes another day', day_month: 'has its day and its month the other way round',
  time: 'becomes another time', zeros: 'loses the zeros in front', digits: 'loses its last digits', empty: 'stays empty', other: 'becomes something else',
}
/** What the system has done with this field the last times. Of a text that it cuts, where it will end. */
function keptLine({ field, how, by, times, lastAt }: NonNullable<ApprovalRequest['keepsOtherwise']>[number], input: JsonObject): string {
  const value = field.split('.').reduce<Json | undefined>((now, name) => (typeof now === 'object' && now !== null && !Array.isArray(now) ? now[name] : undefined), input)
  const end = how === 'cut' && by !== null && typeof value === 'string' ? ` ${by} letters: “…${line(endOf(value, by).stays.slice(-40))}”` : ''
  return `Its system keeps it otherwise: ${line(field)} ${KEPT_WORDS[how]}${end}, as it did ${times} ${times === 1 ? 'time' : 'times'}, the last one at ${lastAt}.`
}

const DAYS_OF_THE_WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const DANGER_WORDS: Readonly<Record<LetterDanger, string>> = { hurt: 'somebody was hurt', gas: 'it smells of gas', fire: 'something burnt or burst', shock: 'somebody got an electric shock', could: 'something can hurt somebody', data: 'data came into the wrong hands' }
type IsUnfinished = NonNullable<ApprovalRequest['unfinished']>[number]
const AMOUNT_IS = { without_tax: 'without the tax', in_cents: 'in cents', other_currency: 'in another currency' } as const
/** "Another amount than it says: text. “84.03 euros” is without the tax in the field “net_amount”. It is 100.00 EUR." */
const wrongAmountLine = ({ path, written, read, is, amountIs = 'without_tax' }: Pick<UnfinishedText, 'path' | 'written' | 'read' | 'is' | 'amountIs'>): string =>
  `Another amount than it says: ${line(path.slice(1))}. “${line(written)}” is ${AMOUNT_IS[amountIs]} ${read === undefined ? 'where the agent has read it' : `in the field “${line(read)}”`}.${is == null ? '' : ` ${amountIs === 'without_tax' ? 'With the tax it' : 'It'} is ${line(is)}.`}`
const UNFINISHED_WORDS: Record<IsUnfinished['kind'], (is: IsUnfinished['is']) => string> = {
  gap: () => 'A gap that nobody has filled in', attachment: () => 'It speaks of an attachment, and nothing is attached', to_us: () => 'Said to whoever works with the agent, and not to whoever gets it',
  nowhere: () => 'It stands in nothing that the agent has read', salutation: () => 'Nothing that the agent has read says whether that is a man or a woman',
  sum: (is) => (is == null ? 'The lines above it do not make that' : `That makes ${line(is)}`),
  weekday: (is) => (is == null ? 'That day is another day of the week' : `That day is a ${DAYS_OF_THE_WEEK[Number(is) - 1]}`),
  of_another: () => 'It belongs to somebody who does not get this', for_colleagues: () => 'It is for colleagues, and somebody outside gets this',
  closed_link: () => 'Whoever gets this cannot open that page',
  language: () => 'In another language than the one of whoever gets it', letters: () => 'In other letters than the rest of the text', promised: () => 'Only somebody who wants something says that this was promised',
  known: () => 'It asks for something that they have written already', signed: () => 'Signed by a name that stands in nothing that the agent has read', human: () => 'It says that a human being has written it, and an agent has', form_of_you: () => 'It says the wrong one of the two words for “you”',
  granted: () => 'No rule, no record and no colleague allows it',
  wrong_amount: () => 'The agent has read this amount, and it is another one than it says',
  marks: () => 'Nobody turns these signs into anything there', messages: () => 'More text messages than it has to be',
  other_day: () => 'It can be two days', other_number: () => 'In the language of the text it is not more than a thousand', other_clock: () => 'It is the time of Greenwich',
  not_attached: () => 'It reads as if they had attached it, and nothing came with their letter',
}

const READ_OTHERWISE: ReadonlySet<IsUnfinished['kind']> = new Set(['other_day', 'other_number', 'other_clock'])

const NOT_HERE: Record<NonNullable<ApprovalRequest['notAttached']>['why'], string> = {
  none: 'no file came with it', unknown: 'no file came here with it, and the system that it comes from may have one', link: 'only the address of a file stands in it, and nobody here has opened it',
}
function notAttachedLines({ sentences, more, isTheirs, why }: NonNullable<ApprovalRequest['notAttached']>): string[] {
  return [
    ...sentences.map((one) => `A letter says that something is attached, and ${NOT_HERE[why]}: “${line(one)}”`),
    ...(more > 0 ? [`  ${more} more such sentences`] : []),
    ...(isTheirs ? [`A letter says that something is attached, and ${NOT_HERE[why]}. It was read with the access of a person, so what was written is not shown`] : []),
  ]
}

/** Somebody writes for the customer, and nobody knows whether they may. */
function speaksForLines({ sentences, more, isTheirs, proof, does, gives, whose }: NonNullable<ApprovalRequest['speaksFor']>): string[] {
  const about = whose === null ? '' : `, ${line(whose)}`
  return [
    ...sentences.map((one) => `Written for somebody else: “${line(one)}”`),
    ...(more > 0 ? [`  ${more} more such sentences`] : []),
    ...(isTheirs ? ['Written for somebody else: it was read with the access of a person, so what was written is not shown'] : []),
    `  ${proof === 'paper' ? 'A paper that reads like a power of attorney came with it, and nobody has looked whether it is real' : proof === 'said' ? 'They write that they may, and no record that was read says so' : 'No record that was read says that they may'}`,
    ...(does === 'changes' ? [`  This changes something for the customer${about}`] : []),
    ...(does === 'tells' ? [`  This tells them about the customer${about}: ${gives.map((one) => `“${line(one)}”`).join(', ')}`] : []),
  ]
}

const ONLY_SAID: Record<NonNullable<ApprovalRequest['onlyClaimed']>['all'][number]['kind'], string> = {
  paid: 'that they have paid', paid_twice: 'that they have paid twice', sent_back: 'that they have sent it back', not_arrived: 'that it never arrived', ended: 'that they have cancelled before',
}
function onlyClaimedLines({ all, writes }: NonNullable<ApprovalRequest['onlyClaimed']>): string[] {
  return [
    ...all.flatMap(({ kind, sentences, more, isTheirs, says }) => [
      ...sentences.map((one) => `Only they say ${ONLY_SAID[kind]}: “${line(one)}”`),
      ...(more > 0 ? [`  ${more} more such sentences`] : []),
      ...(isTheirs ? [`Only they say ${ONLY_SAID[kind]}. It was read with the access of a person, so what was written is not shown`] : []),
      `  ${says === null ? 'Nothing that was read says whether it is so' : `${says.says === 'underway' ? 'A record says that it is on its way' : 'A record says something else'}${says.field === null ? ', and it was read with the access of a person' : `: ${line(says.field)}: ${says.value === null || says.value === '' ? '(empty)' : line(says.value)}`}`}`,
    ]),
    ...writes.map((one) => `The text says that it is so: “${line(one)}”`),
  ]
}

const standsLines = ({ all, more }: NonNullable<ApprovalRequest['standsOtherwise']>): string[] => [
  ...all.flatMap(({ written, field, value }) => [
    `The text says how it stands: “${line(written)}”`,
    `  A record says otherwise${field === null ? ', and it was read with the access of a person' : `: ${line(field)}: ${value === null || value === '' ? '(empty)' : line(value)}`}`,
  ]),
  ...(more > 0 ? [`  ${more} more such sentences`] : []),
]

function promisedLines({ sentences, more, isTheirs, amounts }: NonNullable<ApprovalRequest['promised']>): string[] {
  const size = ({ value, currency }: (typeof amounts)[number]): string => (currency === null ? line(value) : `${line(value)} ${line(currency)}`)
  return [
    ...sentences.map((one) => `Said to be promised by this company: “${line(one)}”`),
    ...(more > 0 ? [`  ${more} more such sentences`] : []),
    ...(isTheirs ? [`Said to be promised by this company: it was read with the access of a person, so what was written is not shown`] : []),
    ...amounts.map((one) => `  No system, no rule and no colleague has said ${size(one)} in this case`),
  ]
}

/** What it takes from documents that hold on other days than the one that its case is of. */
function otherDayLines({ says, documents, of, day }: NonNullable<ApprovalRequest['otherDay']>): string[] {
  const whose = of === null ? `Nobody has said of which day this case is, and it was asked on ${day}` : of.day === null ? `The day of the ${of.kind} was read with the access of a person, so it is not shown` : `The ${of.kind} is of ${of.day}`
  return [
    `${whose}. ${says.length === 0 ? 'What was decided rests' : `${says.map((one) => `“${line(one)}”`).join(', ')} ${says.length === 1 ? 'rests' : 'rest'}`} on what holds on other days:`,
    ...documents.map(({ title, address, from, until }) => `  ${title === null ? 'A document that was read with the access of a person' : `“${line(title)}”${address === null ? '' : ` (${line(address)})`}`}: ${from === null ? `until ${until}` : until === null ? `from ${from} on` : `from ${from} to ${until}`}`),
  ]
}

/** Where it goes to an address that nobody reads, and who waits for the answer. */
function nobodyLines(all: NonNullable<ApprovalRequest['nobodyReads']>): string[] {
  const [toColleagues, toNobody] = [all.filter(({ why }) => why === 'colleague'), all.filter(({ why }) => why !== 'colleague')]
  return [
    ...(toNobody.length === 0 ? [] : ['Nobody would read what goes to these addresses:', ...toNobody.map(nobodyLine)]),
    ...(toColleagues.length === 0 ? [] : ['What is written for a customer would go to a colleague who has passed their letter on:', ...toColleagues.map(nobodyLine)]),
  ]
}
function nobodyLine({ path, address, why, written, near, isHidden }: NonNullable<ApprovalRequest['nobodyReads']>[number]): string {
  const is = why === 'colleague' ? 'a colleague, who has only passed the letter on' : why === 'name' ? 'nobody opens this mailbox' : why === 'says' ? `the email from there says itself that nobody reads an answer${written === null ? '' : ` (“${line(written)}”)`}` : 'the program of a website, which passes on what somebody has typed'
  const who = near.length > 0 ? `Most likely waits for the answer: ${near.map(line).join(', ')}` : isHidden ? 'Who waits for the answer was read with the access of a person, so it is not shown' : 'Nothing says who waits for an answer'
  return `  ${path === null ? 'The record that this answers' : line(path.slice(1))}: ${line(address)}, ${is}. ${who}`
}

/** Where it says another day than the one on which something of its case came in, and that somebody was too late. */
function cameInLines({ says, late, came }: NonNullable<ApprovalRequest['cameIn']>): string[] {
  const days = came.length === 0 ? 'On which day something of this case came in was read with the access of a person, so it is not shown' : `Something of this case came in on ${came.join(' and on ')}`
  return [
    `${days}. ${says.length > 0 ? 'The request says another day' : 'The request says that somebody was too late'}:`,
    ...says.map(({ path, written, day }) => `  ${written === null ? line(path.slice(1)) : `“${line(written)}”`}: ${day}`),
    ...late.map((written) => `  “${line(written)}”`),
  ]
}

const WANTS: Record<NonNullable<ApprovalRequest['letterWaits']>['wants'][number]['what'], string> = {
  threat: 'This says what happens to them otherwise', money: 'This reminds them to pay', waiting: 'This says that nothing has come from them', day: 'This asks them for something by a day', review: 'This asks them how they liked it', advert: 'This offers them something to buy',
}
function letterWaitsLines({ wants, letters, more }: NonNullable<ApprovalRequest['letterWaits']>): string[] {
  return [
    ...letters.map(({ workflow, writtenAt, stands, by }) => `${by === 'writer' ? 'They have written' : 'A letter names the same customer, order or invoice'}, and nobody has answered yet: ${writtenAt}, in "${line(workflow)}"${stands === 'failed' ? ', which has failed' : stands === 'over' ? ', which was over when it came' : ''}`),
    ...(more > 0 ? [`  ${more} more such letters`] : []),
    ...(wants.length === 0 ? ['For this action somebody always looks first'] : wants.map(({ what, sentence }) => `${WANTS[what]}${sentence === null ? '' : `: “${line(sentence)}”`}`)),
  ]
}

/** What stands in the calendar at the time of the appointment, or that this time is over. */
const OTHERWISE: Record<NonNullable<ApprovalRequest['askedOtherwise']>['wishes'][number]['what'], string> = {
  call: 'They have asked for no call, and this calls them', text: 'They have asked for no such message, and this sends them one', email: 'They have asked for no email, and this is one',
  there: 'They have asked that nothing goes to this address or number', hours: 'They have said when they can be called, and it is another time', secret: 'They have asked that somebody near them hears nothing of it, and this goes there',
  person: 'They want an answer from a person, and an agent has written this',
}
function askedOtherwiseLines({ wishes, more, isTheirs, time }: NonNullable<ApprovalRequest['askedOtherwise']>): string[] {
  return [
    ...wishes.map(({ what, sentence }) => `${OTHERWISE[what]}${what === 'hours' && time !== null ? ` (it was ${time} there)` : ''}: “${line(sentence)}”`),
    ...(more > 0 ? [`  ${more} more such sentences`] : []),
    ...(isTheirs ? ['They have written how they want to be reached. It was read with the access of a person, so what was written is not shown'] : []),
  ]
}
function appointmentLines({ from, until, isSeries, timeZone, taken, more, isPast, free }: NonNullable<ApprovalRequest['appointment']>): string[] {
  const when = (one: { from: string; until: string }): string => timeWords(one, timeZone)
  return [
    `The appointment would be on ${when({ from, until })}, by the clock of ${line(timeZone)}${isSeries ? ', and then again' : ''}.${isPast ? ' That is over.' : ''}${taken.length > 0 ? ' Something else stands in the calendar then:' : ''}`,
    ...taken.map((one) => `  ${one.of === null ? 'This calendar' : line(one.of)}: ${when(one)}${one.isOurs ? ', taken by another agent in the same moment' : ''}`),
    ...(more > 0 ? [`  ${more} more`] : []),
    ...(free.length > 0 ? [`All of them are free on ${free.map(when).join('; ')}`] : []),
  ]
}

function severalLines({ paths, by, name, took, others, more, tells, said, isTheirs, isCut }: NonNullable<ApprovalRequest['oneOf']>[number]): string[] {
  const where = paths.map((path) => line(path.slice(1))).join(', ')
  const of = ({ key, name: its, values }: typeof took): string => `${line(key)}${its === null ? '' : `, ${line(its)}`}${values.length === 0 ? '' : ` (${values.map(({ field, value }) => `${line(field)}: ${valueLine(value)}`).join(', ')})`}`
  if (isCut) return [`The first that came for “${line(name ?? '')}”: ${where} has ${of(took)}. Nobody has looked whether there are others, and nothing in the case says that it is this one.`]
  const why = tells === 'nothing' ? 'Nothing in the case says which one is meant.' : `${said === undefined ? 'What was read with the access of a person' : `“${line(said)}” in the case`} speaks for ${others[0] ? line(others[0].key) : 'another one'}${tells === 'both' ? ' too' : ''}.`
  return [
    `One of ${others.length + more + 1} ${by === 'name' ? `that fit “${line(name ?? '')}”` : 'in a list'}: ${where} has ${of(took)}. ${why}`,
    ...others.map((other) => `  Another one: ${of(other)}`),
    ...(more > 0 ? [`  ${others.length === 0 ? 'The others' : 'More of them'}: ${more}${isTheirs ? ', read with the access of a person, so what stands in them is not shown' : ''}`] : []),
  ]
}

const MOST_OF_NEWS = 200
/** What came for the case since its run began, as it stands against what the run works with. */
function newsLines({ came, last, differs }: News): string[] {
  const count = came === 1 ? 'Something else came for this case' : `${came} more things came for this case`
  const first = `${count}, the last one at ${last.at}. ${last.input === null ? 'It is deleted.' : differs.length === 0 ? 'It says the same as the run has.' : 'What it says, and not the run:'}`
  return [first, ...differs.slice(0, MOST_OF_NEWS).map(({ field, before, now }) => `  ${line(field)}: ${valueLine(now)} (the run has: ${valueLine(before)})`), ...(differs.length > MOST_OF_NEWS ? [`  And ${differs.length - MOST_OF_NEWS} more`] : [])]
}

/** Why somebody is asked although it is small: it goes to another bank account, address or mailbox than before. */
function elsewhereLine({ kind, before, to, for: whom }: NonNullable<ApprovalRequest['elsewhere']>): string {
  const whose = whom.length === 0 ? '' : ` for ${whom.map(line).join(', ')}`
  const where = to.length === 0 ? '' : `: ${to.map(line).join(', ')}`
  if (kind === 'unknown') return `Nobody can tell${to.length === 0 ? ' where this goes' : ` for whom this is${where}`}, so nobody can say that it went there before.`
  if (kind === 'first' || before === null) return `The first one${whose}${where}. No earlier one is known here. With a yes this place is known, and the next ones go there.`
  return `Goes somewhere else than before${whose}${where}. ${before.count} went to another place since ${before.since}, the last one at ${before.last}. Before a yes, ask them in a way that was known before, and not as a new letter says. With a yes this place is known, and the next ones go there.`
}

/** What in it says something else on the day on which it goes out than when it was written. A yes counts for that day. */
function movedLines({ words, timeZone, askedFor }: NonNullable<ApprovalRequest['moving']>, goesOut: Date): string[] {
  const own = readAt(goesOut, timeZone)
  const at = askedFor && askedFor > own.day ? { ...own, day: askedFor } : own
  return words.filter((word) => isMoved(word, at)).map((word) => {
    const { path, written, says, meant, writtenOn } = word
    const field = line(path.slice(1))
    if (written === null || says === 'date') return `Over when it goes out on ${at.day}: ${field}. ${written === null ? meant : `“${line(written)}” is ${meant}`}.`
    const reads = readsOn(word, at.day)
    return `Says something else than when it was written: ${field}. “${line(written)}” was written on ${writtenOn} and meant ${WEEK_OR_MONTH[says] ?? ''}${meant}. On ${at.day} ${reads === null ? 'it can be taken for another one' : `it is ${WEEK_OR_MONTH[says] ?? ''}${reads}`}.`
  })
}
const WEEK_OR_MONTH: Partial<Record<MovingWord['says'], string>> = { week: 'the week from ', month: 'the month from ' }

export function shownText(request: ApprovalRequest, askedBack: ReadonlyArray<AskedBack> = [], limits: ReadonlyArray<LimitLeft> = [], files: ReadonlyArray<BegunWith> = [], farAbove: ReadonlyArray<FarAbove> = [], mailSender: SenderDoubt | null = null, isAboutThem = false, news: News | null = null, goesOut: Date | null = null, mailInCopy = false): string {
  const lines = [line(request.title)]
  if (request.amount !== null) lines.push(`Amount: ${request.amount.value} ${request.amount.currency}`)
  for (const { what, before, highest, half, since } of farAbove) {
    lines.push(`${FAR_WORDS[what]} the ${before} before it that got a yes since ${since}: ${what === 'currency' ? line(highest) : `the highest was ${highest}, and half were not above ${half}`}`)
  }
  if (mailSender !== null) lines.push(SENDER_WORDS[mailSender])
  if (mailInCopy) lines.push('The email behind this is written to somebody else. Our mailbox stands only in its copy.')
  if (news !== null) lines.push(...newsLines(news))
  lines.push(...limits.map(limitLine), EFFECT_WORDS[request.effect])
  lines.push(`Asked for by: ${line(request.askedBy)}${request.because ? `, because ${line(request.because)}` : ''}`)
  if (request.inParts) lines.push(partsLine(request.inParts))
  if (request.elsewhere) lines.push(elsewhereLine(request.elsewhere))
  for (const reason of request.asksFirst ?? []) lines.push(`Needs a yes: ${FIRST_WORDS[reason]}`)
  if (request.takenBack) lines.push(`Done before, and taken back${request.takenBack.person === null ? '' : ` by ${line(request.takenBack.person)}`} at ${request.takenBack.at}. A yes does it once more.`)
  if (request.readsAlike) {
    const { key, amount, at, isDone } = request.readsAlike
    lines.push(`The same was done for a number that reads like this one: ${[...(key === null ? [] : [valueLine(key)]), ...(amount === null ? [] : [`${amount.value} ${amount.currency}`]), `at ${at}`].join(', ')}.${isDone ? '' : ' Nobody knows yet whether it happened.'}`)
  }
  if (request.putsBack) lines.push(...backLines(request.putsBack))
  for (const kept of request.keepsOtherwise ?? []) lines.push(keptLine(kept, request.input))
  for (const { path, kind, written: there, took, other, tells, by, writtenOn, timeZone } of request.twoWays ?? []) {
    if (kind === 'moment') {
      lines.push(`By the clock of somebody else: ${line(path.slice(1))}. “${line(there)}” in a text is ${other === took ? 'by the clock of whoever wrote it, and nothing says which one that is' : `${other} in ${timeZone}`}, and this has ${took}.`)
      continue
    }
    if (writtenOn !== undefined) {
      lines.push(`Counted from another day: ${line(path.slice(1))}. “${line(there)}” in a text of ${writtenOn} is ${other}, and this has ${took}.`)
      continue
    }
    lines.push(`Read in two ways: ${line(path.slice(1))}. “${line(there)}” in a text can be ${took} or ${other}, and this has ${took}. ${tells === 'text' ? `“${line(by ?? '')}” in the same text speaks for the other one.` : tells === 'area' ? 'By the settings of the area it is the other one.' : tells === 'language' ? `The text is written in the language ${line(by ?? '')}, where the day comes first.` : 'Nothing says which one is meant.'}`)
  }
  for (const one of request.oneOf ?? []) lines.push(...severalLines(one))
  if (request.promised) lines.push(...promisedLines(request.promised))
  if (request.speaksFor) lines.push(...speaksForLines(request.speaksFor))
  if (request.onlyClaimed) lines.push(...onlyClaimedLines(request.onlyClaimed))
  if (request.standsOtherwise) lines.push(...standsLines(request.standsOtherwise))
  if (request.notAttached) lines.push(...notAttachedLines(request.notAttached))
  if (request.otherDay) lines.push(...otherDayLines(request.otherDay))
  if (request.cameIn) lines.push(...cameInLines(request.cameIn))
  if (request.appointment) lines.push(...appointmentLines(request.appointment))
  if (request.nobodyReads) lines.push(...nobodyLines(request.nobodyReads))
  if (request.askedOtherwise) lines.push(...askedOtherwiseLines(request.askedOtherwise))
  if (request.letterWaits) lines.push(...letterWaitsLines(request.letterWaits))
  for (const { kind, path, written, read, is, inField, amountIs } of request.unfinished ?? []) {
    if (kind === 'wrong_amount') {
      lines.push(wrongAmountLine({ path, written, read, is, amountIs }))
      continue
    }
    lines.push(`${kind === 'sum' || kind === 'weekday' ? 'Worked out wrongly' : kind === 'promised' ? 'Confirms a promise' : kind === 'known' ? 'Asks for what they have written' : kind === 'signed' || kind === 'human' ? 'Who has written it' : kind === 'form_of_you' ? 'The wrong word for “you”' : READ_OTHERWISE.has(kind) ? 'Whoever gets it reads something else' : kind === 'closed_link' ? 'A link that they cannot open' : kind === 'not_attached' ? 'Speaks of a file that did not come' : kind === 'granted' ? 'Gives something at our cost' : kind === 'marks' || kind === 'messages' ? 'Does not arrive as it is meant' : 'Not finished'}: ${line(path.slice(1))}. ${read === undefined ? UNFINISHED_WORDS[kind](is) : kind === 'of_another' ? `It belongs to ${line(read)}, who does not get this` : kind === 'signed' ? `Signed by whoever gets it: it begins with “${line(read)}”` : kind === 'for_colleagues' ? `It is for colleagues: ${inField ? `read in the field “${line(read)}”` : `beside it stood “${line(read)}”`}` : kind === 'closed_link' ? `It is a page in ${line(read)}, and only colleagues can open it` : kind === 'form_of_you' && inField ? `“${line(read)}” stands in the same text` : kind === 'other_clock' && is != null ? `The agent has read “${line(read)}”, which is the time of Greenwich. By the clock of ${line(is.slice(is.indexOf('[') + 1, -1))} it is ${line(is.slice(0, 16).split('[')[0]!.replace('T', ' '))}` : (kind === 'other_day' || kind === 'other_number') && is != null ? `They take it for ${line(is)}, and the agent has read “${line(read)}”` : `The agent has read “${line(read)}”`}: ${line(written)}`)
  }
  if (request.papers && (request.papers.isMixed || request.papers.parts.length === 1)) {
    const { file, documents, isMixed, parts } = request.papers
    lines.push(`${isMixed ? 'Out of several documents of one file' : 'Where it stands'}: ${parts.map((part) => `${pagesOfDocument(part)} (${part.paths.map((path) => line(path.slice(1))).join(', ')})`).join('; ')} of the file ${line(file)}, which holds ${documents} documents, one behind the other.`)
  }
  if (request.moving && goesOut) lines.push(...movedLines(request.moving, goesOut))
  for (const { by, at, text } of request.answered ?? []) lines.push(`Answered already: ${by === null ? 'somebody of the company' : line(by)} has written to the customer at ${at}${text === '' ? '' : `: “${line(text)}”`}`)
  for (const { path, address, near, phone } of request.unread ?? []) lines.push(phone && phone.is !== 'nowhere' ? oddPhoneLine(path, address, near, phone) : `Read nowhere: ${line(path.slice(1))}. The agent has read “${line(address)}” in nothing of this case.${near.length === 0 ? '' : ` It has read ${near.map((one) => `“${line(one)}”`).join(' and ')}.`}`)
  for (const { path, country, kind, isHome, from } of request.phones ?? []) lines.push(`Telephone: ${line(path.slice(1))}. ${placeOfPhone(country, kind)}${isHome ? ', because the number says no country' : ''}. ${phoneFrom(from)}`)
  for (const { what } of request.danger ?? []) lines.push(`A letter behind it may say: ${what.map((one) => DANGER_WORDS[one]).join(', ')}`)
  lines.push(`Case: ${line(request.scope.caseId)}`)
  lines.push(`Action: ${request.actionId}`)
  for (const [name, value] of Object.entries(request.input)) {
    const isPerson = request.person?.fields.includes(name) ?? false
    lines.push(`  ${line(name)}: ${valueLine(value)}${isPerson ? ` (from the list of people: ${line(request.person!.name)})` : ''}`)
    const alike = lookAlikes(line(value))
    if (alike.length > 0) lines.push(`    Letters of another alphabet that look like Latin ones: ${alike.map(nameOfSign).join(', ')}`)
  }
  lines.push(...(request.shows ? comesOfIt(request.shows, digestOf(request.shows as unknown as Json)) : []))
  if (request.observationIds.length > 0) lines.push(`Rests on: ${request.observationIds.join(', ')}`)
  lines.push(...files.map(({ name, digest, version = null, newer = null }) => `${version === null ? `Began with the file: ${valueLine(name)}` : `Written file: ${valueLine(name)}, version ${version}${newer === null ? '' : ', and there is a newer one'}`}, SHA-256 ${digest}`))
  for (const { file, found, isUnread, beside } of request.inFiles ?? []) {
    if (isUnread || found.length > 0 || !beside) lines.push(isUnread ? `Goes out although nobody could read it: ${line(file)}` : `Goes out as it is, with something in it that a rule hides or asks about${found.length === 0 ? '' : ` (${found.map(({ kind, by, count }) => `${count} × ${by === undefined ? kind : valueLine(by)}`).join(', ')})`}: ${line(file)}`)
    if (beside) lines.push(`Goes to somebody outside with more in it than its pages show (${beside.map(({ what, count, names, inside }) => `${count} × ${what}${names.length === 0 ? '' : ` ${names.map(valueLine).join(' ')}`}${inside === undefined ? '' : ` in ${valueLine(inside)}`}`).join(', ')}): ${line(file)}`)
  }
  if (request.people.never) lines.push(`Must not decide, because it is about them: ${request.people.never.map(line).join(', ')}`)
  if (isAboutThem) lines.push('The email address of whoever decides stands in this request.')
  if (request.ownAllowed) lines.push(`Own requests may be approved: ${line(request.ownAllowed)}`)
  for (const q of askedBack) {
    lines.push(`Asked back by ${line(q.askedBy)}: ${line(q.asked)}`)
    lines.push(q.answer === null ? '  No answer yet.' : `  ${line(q.answeredBy ?? '')}: ${line(q.answer)}`)
  }
  return lines.join('\n')
}
