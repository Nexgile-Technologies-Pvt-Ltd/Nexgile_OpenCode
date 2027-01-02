/**
 * An agent that an administrator has opened for everybody (#2177), as programs of others ask it over A2A 1.0 without a key. It is the same visit as
 * that of a person in the window: every message goes through `runtime.publicAgents.visits`, so the walls, the proofs and the record are the same ones.
 *
 * Who asks is known by the `contextId` alone: 32 random bytes that the Runtime makes for the first message. Whoever knows it reads this one talk and
 * goes on with it, so nobody can bring one of their own, and the number of a task, `<contextId>.<message>`, opens no more than its talk.
 */
import { createHash } from 'node:crypto'
import { withoutOpenSigns } from '@nexgile/agent-runtime/agent-step'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { firstWords, testSentence } from '@nexgile/agent-runtime/for-tests'
import type { MustSolve, NotTaken, PublicFace, Visit, VisitorFrame, VisitorMessage, VisitRefusal } from '@nexgile/agent-runtime/public-agents'
import { isSaveable } from '@nexgile/agent-runtime/store'
import { startOf } from '@nexgile/agent-spec/cut'
import { hasFeature } from '../features.ts'
import { errorWords } from '../log.ts'
import { SAYS } from '../routes/visitors.ts'
import type { Runtime } from '../runtime.ts'
import { objectIn } from './input.ts'
import { assertId, assertLength, type TaskPage } from './operations.ts'
import { type Artifact, AskedError, type AskedCode, invalid, isOver, type Message, noSuchTask, type Requests, type StreamEvent, type Task, type TaskState, VERSION } from './protocol.ts'
import { LONGEST_LINE_MS } from './stream.ts'

/** Says what the card says beside the protocol: before a talk begins, a program may have to count for a moment. */
export const RIDDLE_EXTENSION = 'urn:nexgile:a2a:riddle:1'

export interface VisitorAsking {
  runtime: Runtime
  request: Request
  /** Without a secret: which one it is, each request says itself. */
  visit: Visit
  face: PublicFace
}

const visitsOf = ({ runtime }: Pick<VisitorAsking, 'runtime'>): Runtime['publicAgents']['visits'] => runtime.publicAgents.visits

// ── the card ──────────────────────────────────────────────────────────────

const WORDS = {
  en: {
    person: 'A person of the company', personHow: 'Leaves a message for a person. Send one part "data" with "contact", which says how they reach you, and "message". The answer is a message and no task.',
    please: 'Please call me back.', riddle: 'When many talks begin from one network, the answer to a first message is the error EXTENSION_SUPPORT_REQUIRED with a riddle. Count until the riddle is solved, and send the message again with the answer in its metadata.',
    code: 'I have typed in the code.', number: 'I have typed in the number.',
  },
  de: {
    person: 'Ein Mensch der Firma', personHow: 'Hinterlässt eine Nachricht für einen Menschen. Schicken Sie einen Teil "data" mit "contact", also wie man Sie erreicht, und "message". Die Antwort ist eine Nachricht und keine Aufgabe.',
    please: 'Bitte rufen Sie mich zurück.', riddle: 'Wenn viele Gespräche aus einem Netz beginnen, ist die Antwort auf eine erste Nachricht der Fehler EXTENSION_SUPPORT_REQUIRED mit einem Rätsel. Zählen Sie, bis es gelöst ist, und schicken Sie die Nachricht noch einmal mit der Antwort in ihren metadata.',
    code: 'Ich habe den Code eingegeben.', number: 'Ich habe die Nummer eingegeben.',
  },
} as const

/** Everybody may read it, so it says what the window says. No way to sign in stands in it: a list that is empty is signed in one way by the document and in another one by the kits. */
export function visitorsCardOf({ url, version, face }: { url: string; version: string; face: PublicFace }): JsonObject {
  const words = WORDS[face.language]
  const modes = ['text/plain', 'application/json']
  const name = firstWords(face.isForTests, face.name)
  return {
    name,
    description: [...testSentence(face.isForTests, face.language, 'agent'), face.greeting, face.data, face.privacy].filter((one) => one !== null).join('\n\n'),
    supportedInterfaces: [{ url, protocolBinding: 'JSONRPC', protocolVersion: VERSION }, { url, protocolBinding: 'HTTP+JSON', protocolVersion: VERSION }],
    version,
    capabilities: { streaming: true, pushNotifications: false, extendedAgentCard: false, extensions: [{ uri: RIDDLE_EXTENSION, description: words.riddle }] },
    defaultInputModes: modes,
    defaultOutputModes: modes,
    skills: [
      { id: 'talk', name, description: face.greeting, tags: ['talk'], ...(face.questions.length > 0 && { examples: face.questions }) },
      ...(face.canHandOver ? [{ id: 'person', name: words.person, description: words.personHow, tags: ['person'], examples: [JSON.stringify({ contact: 'name@example.com', message: words.please })] }] : []),
    ],
  }
}

// ── why not ───────────────────────────────────────────────────────────────

const CODES: Record<VisitRefusal, AskedCode> = {
  gone: 'NOT_THERE', stopped: 'AWAY', used_up: 'TOO_MANY', too_fast: 'TOO_MANY', limit: 'TOO_MANY', later: 'AWAY', over: 'UNSUPPORTED_OPERATION', empty: 'INVALID_PARAMS', too_long: 'INVALID_PARAMS', content: 'INVALID_PARAMS', away: 'AWAY', wrong: 'INVALID_PARAMS',
}
/** So many seconds later the same can go, where nobody knows better. */
const COME_AGAIN: Partial<Record<VisitRefusal, number>> = { later: 3, stopped: 60, away: 30 }
/** What the words of the visit call a field, and where it stands in a message. */
const FIELDS = { contact: 'message.parts.data.contact', message: 'message.parts.data.message', key: 'message.messageId', secret: 'message.contextId' } as const

export const nobodyHere = (): AskedError => new AskedError('NOT_THERE', SAYS.gone)
function refusedVisit({ face }: Pick<VisitorAsking, 'face'>, { reason, seconds = COME_AGAIN[reason], say, field }: NotTaken): AskedError {
  if (reason === 'gone') return nobodyHere()
  const headers = seconds === undefined ? undefined : { 'retry-after': String(seconds) }
  if (reason === 'wrong' && field === 'key') return invalid([{ field: FIELDS.key, description: 'came before with another content. Give each message a number of its own' }])
  const isForToday = reason === 'limit' || reason === 'used_up'
  const words = [say ?? (reason === 'used_up' && face.closed !== null ? face.closed : SAYS[reason]), ...(isForToday || reason === 'stopped' || reason === 'away' ? [face.otherWay] : [])].filter((one) => one !== null).join(' ')
  return new AskedError(CODES[reason], words, { about: { reason }, ...(headers && { headers }), ...(field !== undefined && { violations: [{ field: FIELDS[field], description: 'is empty or too long' }] }) })
}
const mustSolve = ({ riddle: { text, bits } }: MustSolve): AskedError =>
  new AskedError('EXTENSION_SUPPORT_REQUIRED', `Many talks begin from your network. Find a text of at most 12 small letters and digits with which the SHA-256 of "<text>:<answer>" begins with ${bits} zero bits, and send the message again with {"${RIDDLE_EXTENSION}": {"text": "…", "answer": "…"}} as its metadata.`, {
    about: { extension: RIDDLE_EXTENSION, text, bits: String(bits) },
  })

// ── what a message means ──────────────────────────────────────────────────

type Meant =
  | { kind: 'text'; text: string }
  | { kind: 'person'; contact: string; message: string }
  | { kind: 'proof'; proof: string; answer: string }
  | { kind: 'code_again'; proof: string }

const HOW = 'It takes a text; or one part "data" with "proof" and "answer", when it asks who you are; or one with "contact" and "message" for a person of the company.'
/** The fields of a part "data", by what it is for. Nothing else goes unheard. */
const FORMS: Array<{ fields: readonly string[]; meant(given: Record<string, string>, text: string): Meant }> = [
  { fields: ['proof', 'answer'], meant: ({ proof, answer }) => ({ kind: 'proof', proof: proof!, answer: answer! }) },
  { fields: ['proof', 'again'], meant: ({ proof }) => ({ kind: 'code_again', proof: proof! }) },
  { fields: ['contact', 'message'], meant: ({ contact, message }) => ({ kind: 'person', contact: contact!, message: message! }) },
  { fields: ['contact'], meant: ({ contact }, text) => ({ kind: 'person', contact: contact!, message: text }) },
]
function meantBy({ parts }: Pick<Message, 'parts'>): Meant {
  const texts: string[] = []
  let data: { fields: Record<string, unknown>; at: string } | null = null
  parts.forEach((part, index) => {
    const at = `message.parts[${index}]`
    // many callers can send nothing but texts
    const inText = part.text === undefined ? null : objectIn(part.text)
    const fields = part.data !== undefined ? part.data : inText && ('proof' in inText || 'contact' in inText) ? inText : undefined
    if (fields !== undefined) {
      if (data !== null) throw invalid([{ field: at, description: 'is a second part with data, and one message says one thing' }])
      if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) throw invalid([{ field: `${at}.data`, description: `is not an object. ${HOW}` }])
      data = { fields: fields as Record<string, unknown>, at: `${at}.data` }
    } else if (part.text !== undefined) texts.push(part.text)
    else throw new AskedError('CONTENT_TYPE_NOT_SUPPORTED', `${at}: This agent takes no files and reads no addresses. ${HOW}`, { about: { part: String(index) } })
  })
  const text = texts.join('\n')
  for (const [index, one] of texts.entries()) if (!isSaveable(one)) throw invalid([{ field: `message.parts[${index}].text`, description: 'has a sign that is none' }])
  if (data === null) return { kind: 'text', text }
  const { fields, at } = data as { fields: Record<string, unknown>; at: string }
  const names = Object.keys(fields)
  const form = FORMS.find((one) => one.fields.length === names.length && one.fields.every((name) => names.includes(name)))
  if (!form) throw invalid([{ field: at, description: `has other fields. ${HOW}` }])
  if (form.fields.includes('again') && fields.again !== true) throw invalid([{ field: `${at}.again`, description: 'is not true' }])
  const wrong = names.filter((name) => name !== 'again' && (typeof fields[name] !== 'string' || !isSaveable(fields[name])))
  if (wrong.length > 0) throw invalid(wrong.map((name) => ({ field: `${at}.${name}`, description: 'is not a text' })))
  const meant = form.meant(fields as Record<string, string>, text)
  if (text.trim() !== '' && !(meant.kind === 'person' && meant.message === text)) throw invalid([{ field: 'message.parts', description: `say two things at once. ${HOW}` }])
  return meant
}
/** What stands in the metadata of a message for a riddle that is solved. */
function riddleIn({ metadata }: Message): { text: string; answer: string } | undefined {
  const given = metadata?.[RIDDLE_EXTENSION] as { text?: unknown; answer?: unknown } | null | undefined
  if (given === undefined) return undefined
  if (typeof given?.text !== 'string' || typeof given.answer !== 'string') throw invalid([{ field: `message.metadata["${RIDDLE_EXTENSION}"]`, description: 'has not the texts "text" and "answer"' }])
  return { text: startOf(given.text, 300), answer: startOf(given.answer, 100) }
}

// ── one talk ──────────────────────────────────────────────────────────────

/** One message in the talk of a context. */
interface Place {
  contextId: string
  /** With the secret. */
  visit: Visit
  conversation: string
  turn: number
}
const taskIdOf = ({ contextId, turn }: Pick<Place, 'contextId' | 'turn'>): string => `${contextId}.${turn}`
const TASK_ID = /^([A-Za-z0-9_-]{43})\.([1-9]\d{0,5})$/

async function contextOf(asking: VisitorAsking, contextId: string): Promise<{ visit: Visit; conversation: string | null; isOpen: boolean } | null> {
  const visit = { ...asking.visit, secret: contextId }
  const found = await visitsOf(asking).context(visit)
  if (found === 'gone') throw nobodyHere()
  return found && { visit, ...found }
}

async function placeOf(asking: VisitorAsking, id: string): Promise<Place> {
  const [, contextId, turn] = TASK_ID.exec(id) ?? []
  const context = contextId === undefined ? null : await contextOf(asking, contextId)
  if (!context || context.conversation === null) throw noSuchTask(id)
  return { contextId: contextId!, visit: context.visit, conversation: context.conversation, turn: Number(turn) }
}

const STATES: Record<VisitorMessage['state'], TaskState> = {
  in_line: 'TASK_STATE_SUBMITTED', works: 'TASK_STATE_WORKING', waits: 'TASK_STATE_WORKING', held: 'TASK_STATE_WORKING', answered: 'TASK_STATE_COMPLETED', stopped: 'TASK_STATE_CANCELED', failed: 'TASK_STATE_FAILED',
}
const SAID: Partial<Record<VisitorMessage['state'], string>> = {
  held: 'The company has stopped this agent for now. The answer goes on when they let it.',
  failed: 'There is no answer. Send the message once more.',
}

type Proofs = NonNullable<Awaited<ReturnType<Runtime['publicAgents']['visits']['messages']>>>['proofs']
function proofsIn(proofs: Proofs): Artifact {
  const how = proofs.map(({ id, kind, label }) => (kind === 'email' ? `A code went to the email address of the person: send {"proof": "${id}", "answer": "<the code>"}, or the six digits alone. {"proof": "${id}", "again": true} sends another code.` : `${label ?? 'A number that only this person knows'}: send {"proof": "${id}", "answer": "<the number>"}.`))
  return {
    artifactId: 'proofs', name: 'Who are you?', description: 'What the agent has read about a person is for this person alone. Prove it in the next message of this context.',
    parts: [{ text: how.join('\n') }, { data: { proofs: proofs.map(({ id, kind, label, nextAt }) => ({ id, kind, asks: label, nextAt: nextAt?.toISOString() ?? null })) }, mediaType: 'application/json' }],
  }
}
function taskOf(contextId: string, { turn, state, answer, changedAt }: VisitorMessage, proofs: Proofs | null): Task {
  const id = taskIdOf({ contextId, turn })
  const words = SAID[state]
  const artifacts: Artifact[] = proofs === null || state !== 'answered' ? [] : [...(answer === '' ? [] : [{ artifactId: 'answer', name: 'Answer', parts: [{ text: answer }] }]), ...(proofs.length === 0 ? [] : [proofsIn(proofs)])]
  return {
    id, contextId,
    status: { state: STATES[state], timestamp: changedAt.toISOString(), ...(words !== undefined && { message: { messageId: `${id}.${state}`, contextId, taskId: id, role: 'ROLE_AGENT', parts: [{ text: words }] } }) },
    ...(artifacts.length > 0 && { artifacts }),
  }
}

/** The task as it is now. Throws when the talk has been deleted. */
async function seen(asking: VisitorAsking, { visit, contextId, conversation, turn }: Place): Promise<Task> {
  const talk = await visitsOf(asking).messages(visit, conversation, { before: turn + 1 })
  const one = talk?.messages.at(-1)
  if (!talk || one?.turn !== turn) throw noSuchTask(taskIdOf({ contextId, turn }))
  return taskOf(contextId, one, talk.proofs)
}

/** Says each time how a task stands, first at once, until it is closed. */
async function watch(asking: VisitorAsking, place: Place, { onTask, onText, onEnd, onError }: { onTask(task: Task): void; onText?(frame: Extract<VisitorFrame, { type: 'text' | 'again' }>): void; /** The talk is gone, or this program ends. */ onEnd(): void; onError(error: unknown): void }): Promise<{ close(): void }> {
  let isOpen = true
  let looking = Promise.resolve()
  const look = (): void => {
    looking = looking.then(async () => {
      if (!isOpen) return
      const task = await seen(asking, place)
      if (isOpen) onTask(task)
    }).catch((error: unknown) => {
      if (isOpen) onError(error)
    })
  }
  const line = await visitsOf(asking).follow(place.visit, place.conversation, undefined, {
    send(frames) {
      for (const frame of frames) {
        if (frame.type === 'again') onText?.(frame)
        if (frame.type === 'again' || frame.turn !== place.turn) continue
        if (frame.type === 'text') onText?.(frame)
      }
      if (frames.some((frame) => frame.type === 'again' || (frame.turn === place.turn && frame.type !== 'text'))) look()
    },
    end: () => onEnd(),
  })
  if (!line) throw noSuchTask(taskIdOf(place))
  look()
  return {
    close() {
      isOpen = false
      line.close()
    },
  }
}

/** So long an answer waits for the end of a task. Proxies cut one in which nothing moves, often after a minute. */
const LONGEST_WAIT_MS = 50_000
/** The task when it is over, or as it is after a while. */
async function whenOver(asking: VisitorAsking, place: Place, longestMs = LONGEST_WAIT_MS): Promise<Task> {
  const { runtime: { programs: { closing } }, request: { signal } } = asking
  const { promise, resolve, reject } = Promise.withResolvers<void>()
  let last: Task | null = null
  const enough = (): void => resolve()
  const late = setTimeout(enough, longestMs)
  closing.addEventListener('abort', enough)
  signal.addEventListener('abort', enough)
  if (closing.aborted || signal.aborted) enough()
  let line: { close(): void } | null = null
  try {
    line = await watch(asking, place, {
      onTask(task) {
        last = task
        if (isOver(task.status.state)) enough()
      },
      onEnd: enough, onError: reject,
    })
    await promise
  } finally {
    clearTimeout(late)
    line?.close()
    closing.removeEventListener('abort', enough)
    signal.removeEventListener('abort', enough)
  }
  return last ?? (await seen(asking, place))
}

// ── a message ─────────────────────────────────────────────────────────────

type Took = { place: Place } | { message: Message }

const CODE = /^\s*\d{3}[ -]?\d{3}\s*$/
/** The name of a message as the visits know it: letters and digits, whatever the program calls it. */
const keyOf = (messageId: string): string => createHash('sha256').update(messageId).digest('base64url')
const newSecret = (): string => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')

/** Takes a message, and answers as soon as it is written down. */
export async function takeWithoutKey(asking: VisitorAsking, message: Message): Promise<Took> {
  assertId(message.messageId, 'message.messageId')
  if (message.taskId !== undefined) await refuseTask(asking, message.taskId)
  const riddle = riddleIn(message)
  let meant = meantBy(message)
  const context = message.contextId === undefined ? null : await contextOf(asking, message.contextId)
  if (message.contextId !== undefined && !context) throw invalid([{ field: 'message.contextId', description: 'is none that this agent has given, or its talk was deleted. Leave it out to begin a talk, and then take the one of the answer' }])
  const contextId = message.contextId ?? newSecret()
  const visit = context?.visit ?? { ...asking.visit, secret: contextId }
  const conversation = context?.conversation ?? null
  const visits = visitsOf(asking)
  const key = keyOf(message.messageId)
  const answered = (parts: Message['parts']): Took => ({ message: { messageId: Bun.randomUUIDv7(), contextId, role: 'ROLE_AGENT', parts } })

  if (meant.kind === 'person') {
    const { contact, message: words } = meant
    if (!asking.face.canHandOver) throw new AskedError('UNSUPPORTED_OPERATION', 'This agent gives no message to a person.', { about: { reason: 'no_person' } })
    const given = await visits.handOver(visit, { contact, message: words, key, conversation, ...(riddle && { riddle }) })
    if (given.kind === 'refused') throw refusedVisit(asking, given)
    if (given.kind === 'riddle') throw mustSolve(given)
    return answered([...(given.say === undefined ? [] : [{ text: given.say }]), { text: `Your message is with the company. A person answers you: ${contact.trim()}` }])
  }

  const words = WORDS[asking.face.language]
  let texts = meant.kind === 'text' ? [meant.text] : []
  const proofs = conversation === null || (meant.kind === 'text' && !CODE.test(meant.text)) ? [] : ((await visits.messages(visit, conversation))?.proofs ?? [])
  if (meant.kind === 'text') {
    const [one, ...more] = proofs.filter(({ kind }) => kind === 'email')
    if (one && more.length === 0) meant = { kind: 'proof', proof: one.id, answer: meant.text.replace('-', '') }
  }
  if (meant.kind === 'code_again') {
    const sent = await visits.codeAgain(visit, meant.proof)
    if (sent.kind === 'unknown') throw noSuchProof()
    if (sent.kind === 'wait') throw refusedVisit(asking, { kind: 'refused', reason: 'too_fast', seconds: Math.max(1, Math.ceil((sent.until.getTime() - asking.runtime.clock.now().getTime()) / 1000)) })
    return answered([{ text: 'Another code is on its way, if we know an address.' }, { data: { proof: meant.proof, nextAt: sent.nextAt.toISOString() }, mediaType: 'application/json' }])
  }
  if (meant.kind === 'proof') {
    const { proof, answer } = meant
    const typed = await visits.prove(visit, proof, answer)
    if (typed.kind !== 'proven') throw notProven(typed)
    // as in the window, the agent hears that it can go on, and not what was typed. When the same message comes again, nobody asks for this proof any
    // more, so its kind is not known: the first message with this name had one of these texts
    const kind = proofs.find(({ id }) => id === proof)?.kind
    texts = kind === undefined ? [words.code, words.number] : [kind === 'number' ? words.number : words.code]
  }

  if (context && !context.isOpen) throw new AskedError('UNSUPPORTED_OPERATION', 'This talk is over. Send the message without a contextId to begin another one.', { about: { reason: 'over' } })
  let not: NotTaken | null = null
  for (const text of texts) {
    const taken = await visits.say(visit, { text, key, conversation, ...(riddle && { riddle }) })
    if (taken.kind === 'riddle') throw mustSolve(taken)
    if (taken.kind === 'taken') return { place: { contextId, visit, conversation: taken.conversation, turn: taken.turn } }
    not = taken
    if (taken.field !== 'key') break
  }
  throw refusedVisit(asking, not!)
}

const noSuchProof = (): AskedError => invalid([{ field: 'message.parts.data.proof', description: 'is none that this agent asks for now' }])
function notProven(typed: Exclude<Awaited<ReturnType<Runtime['publicAgents']['visits']['prove']>>, { kind: 'proven' }>): AskedError {
  switch (typed.kind) {
    case 'unknown': return noSuchProof()
    case 'wrong': return invalid([{ field: 'message.parts.data.answer', description: 'is not right' }], `This is not right. You can try ${typed.left === 1 ? 'once' : `${typed.left} times`} more.`)
    case 'over': return new AskedError('UNSUPPORTED_OPERATION', 'Too many answers were wrong, or the time is over. Ask the agent once more, and it asks again who you are.', { about: { reason: 'proof_over' } })
    case 'wait': return new AskedError('TOO_MANY', 'Too many answers were wrong today. Come back tomorrow.', { about: { reason: 'limit' } })
  }
}

/** Nothing is asked within a task: each message is one of its own, and what belongs together has the same context. */
async function refuseTask(asking: VisitorAsking, id: string): Promise<never> {
  const { status: { state } } = await seen(asking, await placeOf(asking, id))
  throw new AskedError('UNSUPPORTED_OPERATION', isOver(state) ? 'This task is over, and takes no message any more. Send one with its contextId and without a taskId to go on.' : 'This task does not ask you anything now. It goes on by itself.', { about: { taskId: id, state } })
}

// ── what somebody can do ──────────────────────────────────────────────────

export const noCalls = (): AskedError => new AskedError('PUSH_NOTIFICATION_NOT_SUPPORTED', 'This agent calls nobody back. Follow a task over an open line, or ask for it.')
export const noLongCard = (): AskedError => new AskedError('UNSUPPORTED_OPERATION', 'There is no longer card than the one that everybody reads.')

export async function sendWithoutKey(asking: VisitorAsking, { message, configuration }: Requests['SendMessage']): Promise<{ task: Task } | { message: Message }> {
  if (configuration?.taskPushNotificationConfig) throw noCalls()
  const took = await takeWithoutKey(asking, message)
  if ('message' in took) return took
  return { task: await (configuration?.returnImmediately ? seen(asking, took.place) : whenOver(asking, took.place)) }
}

export async function taskWithoutKey(asking: VisitorAsking, { id, historyLength }: Requests['GetTask']): Promise<Task> {
  assertLength(historyLength, 'historyLength')
  return await seen(asking, await placeOf(asking, id))
}

const [USUAL_PAGE, MOST_IN_A_PAGE] = [50, 100]
/** The messages of one talk, the newest first. Of the others nothing is said, not even that there are some: without a context nobody knows who asks. */
export async function tasksWithoutKey(asking: VisitorAsking, { contextId, status, pageSize = USUAL_PAGE, pageToken, historyLength, statusTimestampAfter, includeArtifacts = false }: Requests['ListTasks']): Promise<TaskPage> {
  if (contextId === undefined) throw invalid([{ field: 'contextId', description: 'is missing. Nobody signs in here, so say which talk is yours' }])
  if (pageSize < 1 || pageSize > MOST_IN_A_PAGE) throw invalid([{ field: 'pageSize', description: `is not between 1 and ${MOST_IN_A_PAGE}` }])
  if (pageToken !== undefined && !/^[1-9]\d{0,5}$/.test(pageToken)) throw invalid([{ field: 'pageToken', description: 'is none that this agent has given' }])
  assertLength(historyLength, 'historyLength')
  const context = await contextOf(asking, contextId)
  const all: Task[] = []
  // a talk has at most as many messages as its package says
  for (let before: number | undefined; context && context.conversation !== null; ) {
    const page = await visitsOf(asking).messages(context.visit, context.conversation, before === undefined ? {} : { before })
    if (!page) break
    all.push(...page.messages.toReversed().map((one) => taskOf(contextId, one, includeArtifacts ? [] : null)))
    if (!page.hasEarlier) break
    before = page.messages[0]!.turn
  }
  const since = statusTimestampAfter === undefined ? null : Date.parse(statusTimestampAfter)
  const fit = all.filter((task) => (status === undefined || task.status.state === status) && (since === null || Date.parse(task.status.timestamp) >= since))
  const turnOf = ({ id }: Task): number => Number(id.slice(id.lastIndexOf('.') + 1))
  const rest = pageToken === undefined ? fit : fit.filter((task) => turnOf(task) < Number(pageToken))
  const tasks = rest.slice(0, pageSize)
  return { tasks, nextPageToken: rest.length > pageSize ? String(turnOf(tasks.at(-1)!)) : '', pageSize, totalSize: fit.length }
}

/** The program that writes the answer hears it a moment later. */
const CANCEL_WAIT_MS = 5_000
export async function cancelWithoutKey(asking: VisitorAsking, { id }: Requests['CancelTask']): Promise<Task> {
  const place = await placeOf(asking, id)
  const before = await seen(asking, place)
  if (isOver(before.status.state) || !(await visitsOf(asking).stop(place.visit, place.conversation, place.turn))) throw new AskedError('TASK_NOT_CANCELABLE', 'This task is over: there is nothing to cancel.', { about: { taskId: id } })
  return await whenOver(asking, place, CANCEL_WAIT_MS)
}

/** An open line: first the task, then the answer as it is written, and at the end the whole of it. */
async function lineOf(asking: VisitorAsking, place: Place, wrap: (event: StreamEvent) => unknown, { isAnswer }: { isAnswer: boolean }): Promise<Response> {
  const { runtime, request } = asking
  const { closing } = runtime.programs
  if (closing.aborted) throw new AskedError('AWAY', 'This Runtime ends. Ask again in a moment.', { headers: { 'retry-after': '1' } })
  const first = await seen(asking, place)
  const { id: taskId, contextId } = first
  if (!isAnswer && isOver(first.status.state)) throw new AskedError('UNSUPPORTED_OPERATION', 'This task is over: nothing comes any more. Read it once.', { about: { taskId, state: first.status.state } })
  const whose = await visitsOf(asking).who(place.visit)
  if (!whose) throw noSuchTask(taskId)
  const answer = await runtime.streams.answer(request, { kind: 'visitor', id: whose.visitor, agent: whose.agent }, async (out) => {
    const say = (events: StreamEvent[]): void => out.send(events.map((event) => ({ data: wrap(event) })))
    say([{ task: first }])
    if (isOver(first.status.state)) {
      out.end()
      return { close() {} }
    }
    let state = first.status.state
    /** As the model writes it, and what of it was said. Null: too much was missed, and the whole comes at the end. */
    let written: string | null = ''
    let read = ''
    return await watch(asking, place, {
      onText(frame) {
        if (frame.type === 'again') written = null
        if (frame.type === 'again' || written === null) return
        written = written.slice(0, frame.from) + frame.text
        const now = withoutOpenSigns(written)
        if (now === read) return
        const isMore = read !== '' && now.startsWith(read)
        say([{ artifactUpdate: { taskId, contextId, artifact: { artifactId: 'answer', name: 'Answer', parts: [{ text: isMore ? now.slice(read.length) : now }] }, append: isMore, lastChunk: false } }])
        read = now
      },
      onTask(task) {
        const { status, artifacts = [] } = task
        if (status.state === state) return
        state = status.state
        // the end is the last that is said
        say([...artifacts.map((artifact) => ({ artifactUpdate: { taskId, contextId, artifact, append: false, lastChunk: true } })), { statusUpdate: { taskId, contextId, status } }])
        if (isOver(state)) out.end()
      },
      onEnd: () => out.end(),
      onError(error) {
        if (!(error instanceof AskedError)) runtime.log.warn('task_line_ended', { area: asking.visit.areaId, ...errorWords(error) })
        out.end()
      },
    })
  }, { isPlain: true, isOn: () => isOnHere(runtime, asking.visit.areaId), longestMs: LONGEST_LINE_MS })
  return answer!
}

export async function streamWithoutKey(asking: VisitorAsking, { message, configuration }: Requests['SendMessage'], wrap: (event: StreamEvent) => unknown): Promise<Response> {
  if (configuration?.taskPushNotificationConfig) throw noCalls()
  const took = await takeWithoutKey(asking, message)
  if ('place' in took) return await lineOf(asking, took.place, wrap, { isAnswer: true })
  // a message is alone on its line
  return new Response(`data: ${JSON.stringify(wrap(took))}\n\n`, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' } })
}
export const followWithoutKey = async (asking: VisitorAsking, { id }: Requests['SubscribeToTask'], wrap: (event: StreamEvent) => unknown): Promise<Response> => await lineOf(asking, await placeOf(asking, id), wrap, { isAnswer: false })

/** The door is there only where an area lets agents of others ask at all. */
export const isOnHere = ({ settings }: Pick<Runtime, 'settings'>, area: string): boolean => (['public_agents', 'chat', 'a2a'] as const).every((part) => hasFeature(settings, area, part))
