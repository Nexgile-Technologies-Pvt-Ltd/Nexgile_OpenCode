/**
 * USE-4 (#2468): answers a question for a number that stands in a chat (docs/cloud/chat-programs.md). The message "I look it up …" is there already; here it becomes the answer.
 *
 * - **Who reads it is looked at twice**: before the sources are asked, so that only what each of them may see is counted, and once more with the answer in hand. When somebody has
 *   come who was not counted with, the answer is thrown away and counted anew.
 * - **What was counted is kept nowhere.** It goes from the source through this process to the chat program. The row of the message knows that an answer was given, not which one. So a
 *   process that is stopped in between counts again, and changes the same message again.
 * - **Everything else is a sentence of ours**, which the queue of the bot brings like any other message (say.ts).
 */
import { type OrgTx, throughOutage } from '@nexgile/db'
import { type Channel, type Message, problemOf, sendOnce, waitAfter } from '@nexgile/agent-runtime/chat'
import type { MapAnswer, MapAskLine } from '@nexgile/platform-client'
import { memberNow } from '../../../authz/own-roles.ts'
import { memberAllows } from '../../../authz/policy.ts'
import type { RowsPart } from '../../../data-connections/ask.ts'
import { RetryJobAt } from '../../../jobs/registry.ts'
import { spendTimeZone } from '../../../modules/usage/budgets.ts'
import { channelOf, type ChatEnv } from '../env.ts'
import { enqueueSend } from '../queue.ts'
import { type AccountRow, isHeardIn, type ProgramRow, readAccount, readProgram, readRoom, type RoomRow, saveAccount, wantMessage } from '../store.ts'
import { SPEAKER } from '../words.ts'
import { type Audience, audienceOf } from './audience.ts'
import type { Person } from './env.ts'
import { type DataMessage, endData, takeData } from './store.ts'
import { type AloneWhy, answerShown, askedBack, askLink, type DataContent, type NotWhy, noNumber, whyAlone } from './words.ts'

/** So long a process has for one question; after it another one goes on. Longer than a question may take (company-map/ask/answer.ts). */
const HELD_MS = 8 * 60_000
/** So often it is counted anew because somebody else has come into the channel. */
const MOST_TRIES = 3
/** Rows of an answer that stand in a message, fewer when the chat program does not take so many in one. */
const ROWS = [20, 10, 5, 0] as const
/** An answer that could not be brought is not counted anew for each short moment in which the chat program does not take it. */
const SENDS = 4
const LONGEST_WAIT_MS = 10_000
/**
 * A chat program takes only so many calls in a minute of everybody in a company together, and a channel only so many messages in a second. Whoever has to wait for that has failed in
 * nothing: "I look it up" stands there, and the answer comes when it is their turn. Nobody waits longer than this.
 */
const IN_LINE_MS = 10 * 60_000
/** Those who wait for the same do not all come back in the same moment. */
const soon = (ms: number): number => Math.round(ms * (1 + Math.random()))

interface Work {
  env: ChatEnv
  orgId: string
  worker: string
  message: DataMessage
  program: ProgramRow
  channel: Channel
  account: AccountRow
  room: RoomRow | null
  person: Person
  timeZone: string
}
type Said = { answer: MapAnswer; part: readonly RowsPart[] } | { not: NotWhy }

/** Holds out while the database is away for a moment, as the question itself does: each of these can be written twice, because only whoever holds the message writes. */
const inOrg = <T>({ env, orgId }: Pick<Work, 'env' | 'orgId'>, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => throughOutage(() => env.db.withOrg(orgId, work, { name: `cowork_chat.data_${name}` }))

/** Whether the person may ask at this moment, where they asked: asked before each step, and before an answer is given out. */
async function standing(tx: OrgTx, env: ChatEnv, { programId, accountId, content }: Pick<DataMessage, 'programId' | 'accountId' | 'content'>): Promise<Pick<Work, 'program' | 'account' | 'room' | 'person'> | null> {
  if (!env.enabled(tx.orgId) || !env.data.isOn(tx.orgId) || accountId === null) return null
  const [program, account] = [await readProgram(tx, programId), await readAccount(tx, { id: accountId })]
  if (!program || program.pausedAt || account?.userId !== content.personId || account.stranger) return null
  const who = await memberNow(tx, content.personId)
  if (!who || !memberAllows(who, 'data.ask')) return null
  const room = content.roomId === null ? null : await readRoom(tx, content.roomId)
  // the bot was taken out, or the settings let this person ask nothing there any more
  if (content.to === 'all' && (!room?.isThere || !isHeardIn(room, content.personId, who))) return null
  return { program, account, room, person: { userId: content.personId, standing: who } }
}

export async function answerData(env: ChatEnv, orgId: string, id: string, job: { worker: string; signal: AbortSignal; isLast: boolean }): Promise<void> {
  const { worker, signal } = job
  const of = { env, orgId }
  const found = await inOrg(of, 'begin', async (tx): Promise<Work | DataMessage | null> => {
    const now = new Date(env.now())
    const message = await takeData(tx, id, worker, now, new Date(now.getTime() + HELD_MS))
    if (message === null || message === 'held') return null
    const may = await standing(tx, env, message)
    const channel = may && (await channelOf(env, tx, may.program))
    return may && channel ? { ...of, worker, message, channel, ...may, timeZone: await spendTimeZone(tx) } : message
  })
  if (found === null) return
  if (!('env' in found)) return ends(of, worker, found, { what: 'not', why: 'access' })
  const w = found
  try {
    await (w.message.content.to === 'all' ? inRoom(w, signal) : alone(w, signal))
  } catch (error) {
    if (signal.aborted) throw error
    const problem = problemOf(error)
    env.logger.warn('An answer about a number did not go out', { event: 'cowork_chat.data_not_sent', org_id: orgId, program_id: w.program.id, message_id: id, code: problem.code, word: problem.word })
    const isInLine = problem.code === 'busy' && env.now() - w.message.createdAt.getTime() < IN_LINE_MS
    if ((job.isLast && !isInLine) || problem.code === 'gone' || problem.code === 'refused') return ends(of, worker, w.message, { what: 'not', why: 'away' })
    throw new RetryJobAt(new Date(env.now() + soon(Math.max(1_000, waitAfter(problem, 2)))), `An answer waits for the chat program (${problem.code})`, isInLine)
  }
}

/** A sentence of ours stands there from now on. */
async function ends(of: Pick<Work, 'env' | 'orgId'>, worker: string, m: Pick<DataMessage, 'id' | 'programId' | 'place' | 'content'>, end: NonNullable<DataContent['end']>, also: (tx: OrgTx) => Promise<void> = async () => undefined): Promise<void> {
  await inOrg(of, 'end', async (tx) => {
    const { question, ...rest } = m.content
    // the words are needed once more when somebody presses "Try again" and nothing was written down of the question yet
    if (!(await endData(tx, m.id, worker, { ...rest, question: end.what === 'not' ? question : null, end }, { isSent: false, at: new Date(of.env.now()) }))) return
    await also(tx)
    await enqueueSend(tx, { programId: m.programId, place: m.place })
  })
}

// ── in a channel ──────────────────────────────────────────────────────────

const audience = (w: Work): Promise<Audience> => patiently(w.env, () => audienceOf((name, work) => inOrg(w, name, work), w.channel, w.room!, w.person.userId))
const isSame = (one: readonly string[], other: readonly string[]): boolean => one.length === other.length && one.every((id, i) => id === other[i])

async function inRoom(w: Work, signal: AbortSignal): Promise<void> {
  const { env } = w
  let who = await audience(w)
  for (let n = 1; ; n++) {
    if (!who.isAll) return toPerson(w, who.why, who.whose)
    const { readers } = who
    const open = await inOrg(w, 'open', async (tx) => ({ all: await env.data.sourcesFor(tx, w.person, readers), own: await env.data.sourcesFor(tx, w.person) }))
    // for one person everything is open that is open for all of them
    const isLess = open.own.length > open.all.length
    if (open.all.length === 0) return toPerson(w, 'rights')
    const said = await ask(w, readers, signal)
    if ('not' in said) return ends(w, w.worker, w.message, { what: 'not', why: said.not })
    const { answer, part } = said
    // what not everybody may see is not missing for whoever asked: they get it, and the channel hears nothing of it
    const isClosed = answer.no?.why === 'closed' || answer.reasons.some(({ why }) => why === 'hidden')
    if (answer.result !== 'card' && answer.result !== 'which' && (isLess || isClosed)) return toPerson(w, 'rights')
    // in the moment in which it goes out, whoever reads there is who was counted with
    const now = await audience(w)
    if (!now.isAll) return toPerson(w, now.why, now.whose)
    if (now.readers.some((id) => !readers.includes(id)) || (isLess && !isSame(now.readers, readers))) {
      if (n >= MOST_TRIES) return ends(w, w.worker, w.message, { what: 'not', why: 'people' })
      who = now
      continue
    }
    return show(w, answer, part, { aside: null, isLess, readers: readers.length })
  }
}

/** The channel hears that the answer goes to one person, and they get it in their own chat, with their own rights. */
async function toPerson(w: Work, why: AloneWhy, whose?: string): Promise<void> {
  const { message: m, account, env } = w
  await ends(w, w.worker, m, { what: 'alone', name: account.name }, (tx) => wantAlone(tx, env, m, { accountId: account.id, personId: w.person.userId, why, ...(whose === undefined ? {} : { whose }) }))
}

/** The same question once more, in the chat with one person alone. */
export async function wantAlone(tx: OrgTx, env: Pick<ChatEnv, 'now'>, m: Pick<DataMessage, 'id' | 'programId' | 'content'>, to: { accountId: string; personId: string; why: AloneWhy; whose?: string; slot?: string }): Promise<void> {
  const place = `~${to.accountId}`
  const content: DataContent = {
    personId: to.personId, to: 'me', roomId: m.content.roomId, question: m.content.question, of: m.id, follows: m.content.follows, why: to.why, ...(to.whose === undefined ? {} : { whose: to.whose }), end: null,
  }
  await wantMessage(tx, { programId: m.programId, place, accountId: to.accountId, slot: to.slot ?? `data:${m.id}`, kind: 'data', content: { ...content } }, new Date(env.now()))
  await enqueueSend(tx, { programId: m.programId, place })
}

// ── with one person alone ──────────────────────────────────────────────────────────

async function alone(w: Work, signal: AbortSignal): Promise<void> {
  const said = await ask(w, undefined, signal)
  if ('not' in said) return ends(w, w.worker, w.message, { what: 'not', why: said.not })
  return show(w, said.answer, said.part, { aside: w.message.content.why === null ? null : whyAlone(w.message.content, w.room?.name ?? null), isLess: false, readers: 1 })
}

// ── the question ──────────────────────────────────────────────────────────

const NOT: Readonly<Record<string, NotWhy>> = {
  access: 'access', source: 'source', off: 'off', no_model: 'no_model', budget: 'budget', limited: 'limited', busy: 'limited', rules: 'rules', steps: 'again', too_long: 'again', filtered: 'again',
}

async function ask(w: Work, readers: readonly string[] | undefined, signal: AbortSignal): Promise<Said> {
  const { env, orgId, message: m, person } = w
  const { content } = m
  const question = content.question ?? (content.of === null ? null : await inOrg(w, 'words', (tx) => env.data.questionOf(tx, content.of!)))
  let [answer, not, part]: [MapAnswer | null, NotWhy | null, readonly RowsPart[]] = [null, null, []]
  const mayGoOn = (): Promise<boolean> => inOrg(w, 'may', async (tx) => (await standing(tx, env, m)) !== null)
  await env.data.ask({
    orgId, userId: person.userId, manages: memberAllows(person.standing, 'data.manage'), id: m.id, question: question ?? undefined, follows: content.follows, timeZone: w.timeZone, readers, isReadByAll: true, signal,
    mayGoOn,
    onPart: (one) => void (part = one),
    emit: (line: MapAskLine) => {
      if ('answer' in line) answer = line.answer
      else if ('error' in line) not = NOT[line.error] ?? 'away'
      // CTL-13: a rule holds it back, or asks the person first, which they can answer in the app only
      else if ('ruled' in line && line.ruled !== 'kept') not = 'rules'
    },
  })
  signal.throwIfAborted()
  if (answer !== null) return { answer, part }
  // a right that is gone ends it in some way or other, and is what there is to say
  return { not: (await mayGoOn()) ? (not ?? 'away') : 'access' }
}

// ── what goes out ──────────────────────────────────────────────────────────

async function show(w: Work, answer: MapAnswer, part: readonly RowsPart[], o: { aside: string | null; isLess: boolean; readers: number }): Promise<void> {
  const { env, orgId, message: m, program, channel, person } = w
  const { content } = m
  const { card } = answer
  const table = card?.tables.map(tableIn).find((one) => one !== null) ?? null
  const source = card && answer.connection && table ? { id: answer.connection.id, table } : undefined
  const common = { id: m.id, agent: SPEAKER, to: content.to, link: askLink(env.publicUrl, program.orgSlug, m.id, content.to === 'all' ? answer.question : null), timeZone: w.timeZone, aside: o.aside, isLess: o.isLess }
  const made = (rows: number): Message => (card ? answerShown(card, part, { ...common, rows }) : answer.which ? askedBack(answer.which, common) : noNumber(answer, common))
  // one message: a second one would stand there alone when this one is changed
  const whole = ROWS.map(made).find((one) => channel.parts(one).length === 1) ?? made(0)
  const place = await placeOf(w)
  // the person may have lost it while the last words were put together
  if (!(await inOrg(w, 'may', async (tx) => (await standing(tx, env, m)) !== null))) return ends(w, w.worker, m, { what: 'not', why: 'access' })
  const sentId = await patiently(env, () => sendOnce(channel, { id: m.id, place, createdAt: m.createdAt, outsideId: m.sent[0]!.id, version: 2, mayBeSent: false }, channel.parts(whole)[0]!, () => Promise.reject(new Error('an answer has no file'))))
  await inOrg(w, 'shown', async (tx) => {
    const { question: _, source: _before, hasRows: _rows, ...rest } = content
    const isMine = await endData(tx, m.id, w.worker, { ...rest, question: null, end: { what: 'shown' }, ...(source ? { source } : {}), ...(card?.kind === 'rows' ? { hasRows: true as const } : {}) }, { isSent: true, sentId: sentId ?? m.sent[0]!.id, at: new Date(env.now()) })
    if (!isMine || content.to !== 'all' || answer.result === 'which') return
    // who was shown something at once stands in the record beside the question that the source was asked
    await env.audit.record({
      action: 'cowork_chat.number_shown', orgId, actor: { type: 'user', id: person.userId }, target: { type: 'cowork_chat_room', id: content.roomId! }, outcome: 'success',
      details: { programId: program.id, kind: program.kind, question: m.id, result: answer.result, connection: answer.connection?.name ?? null, readers: o.readers, isPart: part.length > 0 || o.isLess },
    }, tx)
  })
  env.said.inc({ kind: program.kind, result: 'sent' })
}

/** `"sales"."orders"` or `sales.orders`, as a card names it. */
function tableIn(name: string): { schema: string; name: string } | null {
  const parts = [...name.matchAll(/"((?:[^"]|"")+)"|([^."]+)/g)].map(([, quoted, bare]) => quoted?.replaceAll('""', '"') ?? bare!)
  return parts.length === 2 ? { schema: parts[0]!, name: parts[1]! } : null
}

async function placeOf({ message: { place }, account, channel, ...w }: Work): Promise<string> {
  if (!place.startsWith('~')) return place
  if (account.privatePlace !== null) return account.privatePlace
  const own = await channel.openPrivate(account.outsideId)
  await inOrg(w, 'place', (tx) => saveAccount(tx, account.id, { privatePlace: own }, new Date(w.env.now())))
  return own
}

/** The chat program asks to wait a moment, or has a problem of its own: what was counted is still in hand. */
async function patiently<T>({ sleep = Bun.sleep }: Pick<ChatEnv, 'sleep'>, work: () => Promise<T>): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await work()
    } catch (error) {
      const problem = problemOf(error)
      if (n >= SENDS || !['busy', 'away'].includes(problem.code)) throw error
      await sleep(soon(Math.min(LONGEST_WAIT_MS, waitAfter(problem, n - 1))))
    }
  }
}
