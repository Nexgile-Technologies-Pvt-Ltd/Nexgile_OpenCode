/**
 * HubSpot: a question as its search takes it, the properties of a record, a note that is found again, and an answer in the conversation of a
 * ticket.
 *
 * - The search: https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm
 * - The properties: https://developers.hubspot.com/docs/api-reference/latest/crm/properties/guide
 * - The conversations: https://developers.hubspot.com/docs/api-reference/latest/conversations/conversations/guide
 *
 * HubSpot knows no key against repeats. A new record gets our number in a property of which each value can be there once, and HubSpot itself
 * refuses a second one. A note can have no such property, so it is known by its time to the thousandth of a second, which is that of our
 * attempt. A message is known by its text and by being younger than the attempt.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { withoutMark } from '@nexgile/agent-spec/mail-text'
import { BadInput } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { type Answered, answersOf } from './answered.ts'
import { type CameBack, type CameBackThere, whyOf } from './came-back.ts'
import { attemptAt, CLOCKS_MS, inAnswer, isSameText, isText } from './common.ts'
import type { AppFunction, Prepare, PrepareParts } from './index.ts'
import type { Show } from './shown.ts'
import * as around from './hubspot/around.ts'
import * as joins from './hubspot/joins.ts'
import * as kinds from './hubspot/kinds.ts'
import * as many from './hubspot/many.ts'
import * as marketing from './hubspot/marketing.ts'
import * as objects from './hubspot/objects.ts'
import * as offers from './hubspot/offers.ts'
import * as setup from './hubspot/setup.ts'
import * as starts from './hubspot/starts.ts'
import { KINDS } from './hubspot/kinds.ts'
import { type Attachment, filed, load } from './hubspot/talk-files.ts'
import { asItWasRead, askedFor, CRM, HUBSPOT_MARK, is, type Kind, link, namesOf, numberOf, since, time, usualOf, withOwn, written } from './hubspot/shared.ts'
import { htmlIn, isOurs, wordsIn } from './texts/letter.ts'
import { apartBy, saidApart, wholeGiven } from './texts/mail.ts'
import { filesOf, listedOf, picturesOf } from './ticket-files.ts'

export { HUBSPOT_MARK } from './hubspot/shared.ts'
export { FIELDS } from './hubspot/kinds.ts'
export { CHOICES } from './hubspot/choices.ts'

const TALKS = '/conversations/conversations/2026-09/threads'
/** The number of the association from a note. */
const NOTE_ON: Readonly<Record<string, number>> = { contact: 202, company: 190, deal: 214, ticket: 228 }

// ── A question ────────────────────────────────────────────────────────────────────────────────

/** The names of the properties that come back, those of the company that the package wants among them. */
const names = (kind: Kind, parts: PrepareParts): Promise<string[]> => namesOf(kind.many, Object.values(kind.fields), parts)

const question = (kind: Kind): Prepare => async (parts) => {
  const { words, changedSince, madeSince, ...others } = parts.input
  const filters = Object.entries(others).filter((one): one is [string, string] => isText(one[1])).map(([name, value]) =>
    Object.hasOwn(kind.fields, name) ? is(kind.fields[name]!, value.trim()) : is(`associations.${name}`, numberOf(value, name)))
  if (isText(changedSince)) filters.push(since(kind.changed, time(changedSince)))
  if (isText(madeSince)) filters.push(since('createdate', time(madeSince)))
  if (!isText(words) && filters.length === 0) throw new BadInput('Say what to look for: nothing here narrows the search.')
  return { ...askedFor({ filters, ...(isText(words) && { words }) }), names: await names(kind, parts), sort: 'createdate' }
}

/** Its search is some moments behind, so what is just before is asked for once more. What came already is known by its name. */
const SEARCH_BEHIND_MS = 2 * 60_000
const news = (kind: Kind, isChange: boolean): Prepare => async (parts) => {
  const sort = isChange ? kind.changed : 'createdate'
  const { stage, owner } = parts.input
  return {
    names: await names(kind, parts), sort,
    groups: [{ filters: [since(sort, String(Date.parse(parts.run.since!) - SEARCH_BEHIND_MS)), ...(isText(stage) ? [is(kind.fields.stage!, stage)] : []), ...(isText(owner) ? [is(kind.fields.owner!, owner)] : [])] }],
  }
}

// ── A record ──────────────────────────────────────────────────────────────────────────────────

const properties = (kind: Kind, parts: PrepareParts, isNew: boolean): Promise<Record<string, string>> => written(parts, kind.many, withOwn(usualOf(kind, parts.input), parts.input.more), { isNew })

const made = (kind: Kind): Prepare => async (parts) => {
  const { input, run } = parts
  const belongs = Object.entries(kind.belongsTo).filter(([name]) => isText(input[name])).map(([name, type]) => link(numberOf(input[name], name), type))
  const values = await properties(kind, parts, true)
  if (Object.keys(values).length === 0) throw new BadInput(`Say something about the ${kind.one}: the input is empty.`)
  return { properties: { ...values, [HUBSPOT_MARK]: run.attempt! }, ...(belongs.length > 0 && { associations: belongs }) }
}
const changes = async (kind: Kind, parts: PrepareParts): Promise<JsonObject> => {
  const values = await properties(kind, parts, false)
  if (Object.keys(values).length === 0) throw new BadInput(`Say what to change: the input has nothing beside the number of the ${kind.one}.`)
  return values
}

/** Whether a record stands as the change wants it. Then it was made, and once more would change nothing. */
const changed = (kind: Kind): AppFunction => async (parts) => {
  const wanted = await changes(kind, parts)
  const { value } = await parts.ask({ method: 'GET', path: `${CRM}/${kind.many}/{${kind.one}}`, query: { properties: Object.keys(wanted).join(',') } })
  const { properties: there } = value as { properties: JsonObject }
  const types = new Map((await parts.fields(kind.many)).fields.map(({ name, key = name, type }) => [key, type]))
  return { found: Object.entries(wanted).every(([name, one]) => isSameText(types.get(name) ?? 'text', String(one), there[name])) ? [value!] : [] }
}

// ── Notes ─────────────────────────────────────────────────────────────────────────────────────

const bare = (html: string): string => html.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" })[name]!).replace(/\s+/g, '')

const note = (kind: Kind): Prepare => ({ input, run }) => ({ at: attemptAt(run), html: htmlIn(input), associations: [link(numberOf(input[kind.one], kind.one), NOTE_ON[kind.one]!)] })

const noted = (kind: Kind): AppFunction => async ({ input, run, ask }) => {
  const { value } = await ask({ method: 'GET', path: `${CRM}/${kind.many}/{${kind.one}}`, query: { associations: 'notes', properties: 'hs_object_id' } })
  const ids = ((value as { associations?: { notes?: { results: Array<{ id: string }> } } }).associations?.notes?.results ?? []).map(({ id }) => id)
  const found: JsonObject[] = []
  // the newest ones have the highest numbers, and a batch takes a hundred
  const newest = [...new Set(ids)].sort((a, b) => Number(b) - Number(a)).slice(0, 100)
  if (newest.length > 0) {
    const { value: notes } = await ask({ method: 'POST', path: `${CRM}/notes/batch/read`, body: { properties: ['hs_timestamp', 'hs_note_body'], inputs: newest.map((id) => ({ id })) } })
    const at = Date.parse(attemptAt(run))
    found.push(...(notes as { results: Array<JsonObject & { properties: { hs_timestamp: string } }> }).results.filter(({ properties: { hs_timestamp: when } }) => Date.parse(when) === at))
  }
  // two of the same thousandth of a second: the text says which one is ours
  return { found: found.length > 1 ? found.filter((one) => bare(String((one.properties as JsonObject).hs_note_body ?? '')) === bare(htmlIn(input))) : found }
}

// ── The conversation of a ticket ──────────────────────────────────────────────────────────────

interface Thread { id: string; assignedTo?: string | null; latestMessageTimestamp?: string; spam?: boolean; archived?: boolean }
interface Party { actorId?: string; name?: string; deliveryIdentifier?: { type: string; value: string } }
interface Message { id: string; conversationsThreadId: string; type: string; createdAt: string; text?: string; richText?: string; subject?: string; direction?: string; channelId?: string; channelAccountId?: string; senders?: Party[]; recipients?: Party[]; attachments?: Attachment[]; status?: { statusType?: string; failureDetails?: { errorMessage?: string } } }

/** The newest first. A ticket can have more than one, when the customer wrote in two ways. */
async function threadsOf({ input, ask }: Pick<PrepareParts, 'input' | 'ask'>): Promise<Thread[]> {
  const { value } = await ask({ method: 'GET', path: TALKS, query: { associatedTicketId: numberOf(input.ticket, 'ticket'), limit: 100 } })
  return (value as unknown as { results: Thread[] }).results.filter(({ spam, archived }) => spam !== true && archived !== true).sort((a, b) => (Date.parse(b.latestMessageTimestamp ?? '') || 0) - (Date.parse(a.latestMessageTimestamp ?? '') || 0))
}
/** Up to a thousand, the newest first. */
async function messagesOf({ ask }: Pick<PrepareParts, 'ask'>, thread: string, pages = 10): Promise<Message[]> {
  const all: Message[] = []
  for (let after: string | null = '', page = 0; after !== null && page < pages; page++) {
    const { value } = await ask({ method: 'GET', path: `${TALKS}/{thread}/messages`, query: { limit: 100, sort: '-createdAt', ...(after !== '' && { after }) } }, { thread })
    const { results, paging } = value as unknown as { results: Message[]; paging?: { next?: { after?: string } } }
    all.push(...results)
    after = paging?.next?.after ?? null
  }
  return all
}
const EMAIL_CHANNEL = '1002'
const SAID = ['MESSAGE', 'COMMENT']

/** What people wrote, the oldest first. */
async function talkOf(parts: Pick<PrepareParts, 'input' | 'ask'>): Promise<Message[]> {
  const all: Message[] = []
  for (const { id } of (await threadsOf(parts)).slice(0, 10)) all.push(...(await messagesOf(parts, inAnswer(id, 'the number of a conversation'))))
  return all.filter(({ type }) => SAID.includes(type)).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
}
const readConversation: AppFunction = async (parts) => ({
  messages: saidApart((await talkOf(parts)).map(({ id, conversationsThreadId, type, createdAt, text: plain = '', richText: page = '', subject, direction, senders = [], attachments }) => {
    const pictures = picturesOf(filed(page, attachments))
    const given = { plain, page, pictureOf: pictures.pictureOf }
    const text = wholeGiven(given)
    return {
      id, conversationsThreadId, createdAt, text, given: { ...given, subject: subject ?? null }, name: senders[0]?.name ?? null, isFromCustomer: direction === 'INCOMING', isPublic: type === 'MESSAGE',
      files: listedOf(pictures).filter(({ isInText }) => !isInText).map(({ name }) => ({ name })),
    }
  }), apartBy(parts)),
})
const readFiles = filesOf(async (parts) => (await talkOf(parts)).map(({ id, createdAt, richText: page = '', attachments }) => ({ message: inAnswer(id, 'the number of a message'), at: createdAt, ...filed(page, attachments) })), load)

const answerCustomer: AppFunction = async (parts) => {
  const { input, ask } = parts
  const [thread] = await threadsOf(parts)
  if (!thread) throw new BadInput('This ticket has no conversation with a customer in which somebody could answer.')
  const last = (await messagesOf(parts, inAnswer(thread.id, 'the number of the conversation'))).find(({ type, direction }) => type === 'MESSAGE' && direction === 'INCOMING')
  const to = last?.senders?.[0]
  if (!last || !to?.actorId || !to.deliveryIdentifier) throw new BadInput('The customer has not written in this conversation yet, so nobody knows where an answer would go.')
  const { user } = input
  const sender = isText(user) ? `A-${numberOf(user, 'user')}` : thread.assignedTo
  // only a person of the company can answer, and not a program
  if (!sender?.startsWith('A-')) throw new BadInput('Nobody here has this conversation. Say in "user" in whose name the answer goes out.')
  const isMail = last.channelId === EMAIL_CHANNEL
  const { value } = await ask({
    method: 'POST', path: `${TALKS}/{thread}/messages`,
    body: {
      type: 'MESSAGE', text: '${input.text}', ...(input.marked === true && { richText: '${input.html}' }), senderActorId: '${input.sender}', channelId: '${input.channel}', channelAccountId: '${input.account}', subject: '${input.subject}',
      recipients: [{ actorId: '${input.to}', name: '${input.name}', ...(isMail && { recipientField: 'TO' }), deliveryIdentifiers: [{ type: '${input.kind}', value: '${input.address}' }] }],
    },
  }, {
    thread: thread.id, text: wordsIn(input), html: htmlIn(input), sender, channel: last.channelId ?? null, account: last.channelAccountId ?? null, subject: isMail && isText(last.subject) ? withoutMark(last.subject).subject : null,
    to: to.actorId, name: to.name ?? null, kind: to.deliveryIdentifier.type, address: to.deliveryIdentifier.value,
  })
  return value!
}

/**
 * People, programs and the agent of HubSpot itself: https://developers.hubspot.com/docs/api-reference/latest/conversations/conversations/guide. What HubSpot
 * writes by itself, such as a word of welcome, answers nobody.
 */
const isOfSystem = ({ actorId = '' }: Party): boolean => actorId.startsWith('S-')
const answeredSince: Answered = async (parts) => {
  const found: Message[] = []
  for (const { id } of (await threadsOf(parts)).slice(0, 10)) found.push(...(await messagesOf(parts, inAnswer(id, 'the number of a conversation'), 1)))
  const those = found.filter(({ type, direction, senders = [], status }) => type === 'MESSAGE' && direction === 'OUTGOING' && !senders.some(isOfSystem) && status?.statusType !== 'FAILED')
  return answersOf(String(parts.input.ticket), those.map(({ id, createdAt, text = '', senders = [] }) => ({ message: id, by: senders[0]?.name ?? null, text, at: Date.parse(createdAt) })), parts)
}
export const ANSWERED: Readonly<Record<string, Answered>> = { 'answered-since': answeredSince }

/** It stands at the message itself: https://developers.hubspot.com/docs/api-reference/latest/conversations/conversations/messages/get-message */
const cameBack: CameBack = async (parts) => {
  const found: CameBackThere[] = []
  for (const ticket of new Set(parts.sent.map(({ input }) => String(input.ticket)))) {
    const ours = parts.sent.filter(({ input }) => String(input.ticket) === ticket)
    const failed: Message[] = []
    for (const { id } of (await threadsOf({ ask: parts.ask, input: { ticket } })).slice(0, 10)) {
      failed.push(...(await messagesOf(parts, inAnswer(id, 'the number of a conversation'), 1)).filter(({ type, direction, status }) => type === 'MESSAGE' && direction === 'OUTGOING' && status?.statusType === 'FAILED'))
    }
    for (const { createdAt, text = '', recipients = [], status } of failed) {
      const at = Date.parse(createdAt)
      const one = ours.find(({ input, at: then }) => at >= Date.parse(then) - CLOCKS_MS && isOurs(input, text))
      if (!one || found.some(({ attempt }) => attempt === one.attempt)) continue
      const said = startOf((status?.failureDetails?.errorMessage ?? '').replace(/\s+/g, ' ').trim(), 500)
      found.push({ attempt: one.attempt, at: new Date(at).toISOString(), isLate: false, why: whyOf(/\b5\.\d{1,3}\.\d{1,3}\b/.exec(said)?.[0] ?? '', said), who: recipients.flatMap(({ deliveryIdentifier: id }) => (id?.type === 'HS_EMAIL_ADDRESS' ? [id.value] : [])), said })
    }
  }
  return found
}
export const CAME_BACK: Readonly<Record<string, CameBack>> = { 'came-back': cameBack }

const answered: AppFunction = async (parts) => {
  const from = Date.parse(attemptAt(parts.run)) - CLOCKS_MS
  const [thread] = await threadsOf(parts)
  const messages = thread ? await messagesOf(parts, inAnswer(thread.id, 'the number of the conversation'), 1) : []
  const [ours] = messages.filter(({ type, direction, createdAt, text: said = '' }) => type === 'MESSAGE' && direction === 'OUTGOING' && Date.parse(createdAt) >= from && isOurs(parts.input, said))
  return { found: ours ? [{ id: ours.id }] : [] }
}

// ── What there is to choose ───────────────────────────────────────────────────────────────────

const stages = (many: string): AppFunction => async ({ ask }) => {
  const { value } = await ask({ method: 'GET', path: `/crm/pipelines/2026-09/${many}` })
  const { results } = value as unknown as { results: Array<{ id: string; label: string; displayOrder?: number; archived?: boolean; stages: Array<{ id: string; label: string; displayOrder?: number; archived?: boolean; metadata?: { isClosed?: string; ticketState?: string } }> }> }
  const inOrder = <T extends { displayOrder?: number; archived?: boolean }>(all: T[]): T[] => all.filter(({ archived }) => archived !== true).sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
  return { stages: inOrder(results).flatMap((pipeline) => inOrder(pipeline.stages).map(({ id, label, metadata }) => ({ stage: id, name: label, pipeline: pipeline.id, pipelineName: pipeline.label, isClosed: metadata?.isClosed === 'true' || metadata?.ticketState === 'CLOSED' }))) }
}

const each = <T>(prefix: string, make: (kind: Kind) => T, which: (kind: Kind) => string = ({ one }) => one): Record<string, T> => Object.fromEntries(KINDS.map((kind) => [`${prefix}${which(kind)}`, make(kind)]))

export const PREPARE: Readonly<Record<string, Prepare>> = {
  ...each('find-', question, ({ many }) => many),
  ...each('read-', (kind): Prepare => async (parts) => ({ names: (await names(kind, parts)).join(',') })),
  ...each('make-', made),
  ...each('change-', (kind): Prepare => async (parts) => {
    const values = await changes(kind, parts)
    await asItWasRead(parts, kind.many, numberOf(parts.input[kind.one], kind.one))
    return { properties: values }
  }),
  ...each('note-on-', note),
  ...Object.fromEntries(KINDS.flatMap((kind) => [[`${kind.one}-made`, news(kind, false)], [`${kind.one}-changed`, news(kind, true)]])),
  ...offers.PREPARE,
}
export const RUN: Readonly<Record<string, AppFunction>> = {
  ...kinds.RUN, ...offers.RUN, ...marketing.RUN, ...many.RUN, ...objects.RUN, ...joins.RUN, ...setup.RUN, ...around.RUN, ...starts.RUN,
  ...each('changed-', changed),
  ...each('noted-on-', noted),
  'list-deal-stages': stages('deals'), 'list-ticket-stages': stages('tickets'),
  'read-conversation': readConversation, 'read-files': readFiles, 'answer-customer': answerCustomer, answered,
}
export const SHOW: Readonly<Record<string, Show>> = { ...offers.SHOW, ...marketing.SHOW, ...many.SHOW, ...around.SHOW }
