/**
 * For whom the agent works now (CWK-1). What a session reads in somebody's name, such as the specs of the workspace's
 * repositories, is read with the rights of that person, in a workspace that several people share. `turn-authors.ts` beside
 * it answers another question: who wrote each word, and whether that was the workspace's owner alone.
 *
 * - A message a person wrote is theirs (`author`, from the connection, never from the client).
 * - A message that another session's agent, or a service of the platform, writes names for whom it is sent (`actsFor`).
 * - What the app adds by itself (a finished background task, a retry, a sub-task's result, GitHub's news) goes on with the work
 *   before it, and so with its person.
 * - A session that works for another one (a sub-task, a chat that an agent started) works for the person whose request made
 *   it (`worksFor`), until somebody else writes to it.
 * - Words that a token of the organisation sends for a person (DOR-1's service tokens) are read with that person's rights, but nobody
 *   is in front of them: nothing is committed in the person's name (PRQ-6). `throughService` marks them, and the mark goes along
 *   to whatever is sent or made for them.
 * - What a schedule or an event starts is nobody's, and `nobodySince` says which of them it was.
 * - Words of another agent that do not say for whom they are sent are nobody's. Beside a person's own they make it unclear for
 *   whom the turn works, and so do the words of two people: then nothing is read in anybody's name.
 *
 * A session's own folder is no witness: the commands that the agent runs may write there, so whoever is named in the chat's
 * file could be put there by a program of the repository. Only what arrived while the server runs counts, and what it wrote
 * down itself where those commands cannot reach (`keepTurnPersonsIn`; the cloud runner's config folder). A message that is
 * read back from the chat's file is nobody's.
 */
import type { Message } from '@nexgile/core/types'
import type { GitTurnPerson, NoPersonStart } from '@nexgile/shared/git/person-git'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import type { ManagedSession } from './managed-session.ts'

/** The person a turn works for, that there are several (or it is unclear which one), or that nobody known asked. */
export type TurnPerson = { kind: 'person'; id: string } | { kind: 'several' } | { kind: 'nobody' }

/** What kind of work a session does, as a budget and the page of the use name it (CTL-1; the cloud runner's `SpendWork`). */
export type SessionWorkKind = 'chat' | 'thread' | 'automation' | 'cloud_run' | 'review' | 'scan' | 'specs' | 'studio'
/** `askedBy`: what started it when that is no person of the chat, but something of which the platform knows the person (`run:<id>`, `automation:<id>`). */
export interface SessionWork {
  kind: SessionWorkKind
  askedBy?: string
  /**
   * Who goes on with it after the end of a budget, when that is not the session itself (`budget-end.ts`): the project whose thread it is, or whoever sent
   * the message, and sends it again then (the platform for Specs and Studio, a project's coordinator, the parent of a sub-task).
   */
  goesOnBy?: 'thread' | 'sender'
  /**
   * CTL-6: what this work comes from, beside whoever writes in the session: named sets of rules hold for the work of a scheduled task (`task:<id>`), an automation
   * (`automation:<id>`), a door for threads from outside (`door:<name>`) and of a person (`person:<id>`), and for everything that is made on the way.
   */
  from?: readonly string[]
}

/** What is kept of a session: for whom its last turn worked (null: somebody unknown), for whom it works by itself, and what kind of work it does. */
export interface KeptTurnPersons {
  turn: Array<string | null>
  worksFor: string | null
  work?: SessionWork
}
export interface TurnPersonsStore {
  read(sessionId: string): KeptTurnPersons | undefined
  /** null: the session is gone. */
  write(sessionId: string, kept: KeptTurnPersons | null): void
}

let store: TurnPersonsStore | null = null
/** Where it is kept over a restart. Without one (the desktop) a session works for nobody known until a person writes again. */
export function keepTurnPersonsIn(next: TurnPersonsStore | null): void {
  store = next
}

type Persons = Pick<ManagedSession, 'id' | 'turnPersons' | 'worksFor' | 'work'>
type Words = Pick<SendMessageOptions, 'author' | 'actsFor' | 'sender' | 'hidden' | 'outside'>

const SERVICE = 'service:'
const NOBODY = 'nobody:'
/** This person, for whom a token of the organisation asks: their rights count, and their name does not. */
export const throughService = (personId: string): string => (personId.startsWith(SERVICE) ? personId : `${SERVICE}${personId}`)
/** For `worksFor`: nobody, because this started the session. */
export const nobodySince = (start: Exclude<NoPersonStart, 'service'>): string => `${NOBODY}${start}`
const isNobody = (behind: string | null): boolean => behind === null || behind.startsWith(NOBODY)
const personIn = (behind: string): string => (behind.startsWith(SERVICE) ? behind.slice(SERVICE.length) : behind)

/** The people among those for whom something is done: each once, without what stands for nobody. */
export const peopleNamed = (behind: ReadonlyArray<string | null>): string[] => [...new Set(behind.filter((one): one is string => !isNobody(one)).map(personIn))]

/** Whether the app adds this to the work that is going on, in nobody's name. */
const goesOn = (words: Words): boolean => !words.author && !words.actsFor && (words.hidden === true || words.sender === 'app' || words.sender === 'github')

function personsOf(managed: Persons, words: Words): Array<string | null> {
  if (words.actsFor) return words.actsFor.length > 0 ? [...words.actsFor] : [null]
  if (words.author) return [words.outside?.service ? throughService(words.author.id) : words.author.id]
  // The app's own request in a session of somebody's: theirs. Another agent's words that name nobody: unclear.
  return [words.sender ? null : managed.worksFor ?? null]
}

/** After a restart: what the server wrote down before it. */
function recall(managed: Persons): void {
  if (managed.turnPersons || managed.worksFor !== undefined) return
  const kept = store?.read(managed.id)
  if (!kept) return
  managed.turnPersons = new Set(kept.turn)
  managed.worksFor = kept.worksFor ?? undefined
  managed.work ??= kept.work
}

const keep = (managed: Persons): void => store?.write(managed.id, { turn: [...managed.turnPersons ?? []], worksFor: managed.worksFor ?? null, ...(managed.work ? { work: managed.work } : {}) })

/** Who is behind each message that arrived while the server runs. 'work before': it goes on with that. */
const behind = new WeakMap<Message, ReadonlyArray<string | null> | 'work before'>()

/** A message arrived with these options, and may wait in the queue before a turn takes it. */
export function noteMessagePersons(managed: Persons, message: Message, options: SendMessageOptions | undefined): void {
  recall(managed)
  behind.set(message, goesOn(options ?? {}) ? 'work before' : personsOf(managed, options ?? {}))
}

/** A message that no turn has read yet, after a restart: it is of those whom the session worked for when it arrived, as the server wrote it down. */
export function noteWaitingPersons(managed: Persons, message: Message): void {
  recall(managed)
  if (!behind.has(message)) behind.set(message, [...managed.turnPersons ?? [managed.worksFor ?? null]])
}

/** A turn begins with these messages; see the head of this file for one that only goes on with the work before it. */
export function noteTurnPersons(managed: Persons, sent: readonly Message[]): void {
  recall(managed)
  const own = sent.map(message => behind.get(message) ?? [null]).filter(persons => persons !== 'work before')
  if (own.length > 0) managed.turnPersons = new Set(own.flat())
  else managed.turnPersons ??= new Set([managed.worksFor ?? null])
  keep(managed)
}

/** A message was given to the running turn: it works for that person too from now on. */
export function noteSteerPerson(managed: Persons, options?: SendMessageOptions): void {
  if (goesOn(options ?? {})) return
  const persons = managed.turnPersons ??= new Set()
  for (const person of personsOf(managed, options ?? {})) persons.add(person)
  keep(managed)
}

/** From now on the session works for this person by itself (undefined: for nobody known), and does this kind of work. */
export function setWorksFor(managed: Persons, person: string | undefined, work: SessionWork | undefined = managed.work): void {
  recall(managed)
  managed.worksFor = person
  // Whoever says what kind of work it is knows not always what it comes from
  managed.work = work && !work.from && managed.work?.from ? { ...work, from: managed.work.from } : work
  if (person !== undefined || work || managed.turnPersons) keep(managed)
}

/** The work of an agent of Specs, which a person asked for or an automation (`automation:<id>`). */
export const specsWork = (askedBy: string | undefined): SessionWork =>
  ({ kind: 'specs', goesOnBy: 'sender', ...(askedBy ? { askedBy, from: [askedBy.startsWith('automation:') ? askedBy : `person:${askedBy}`] } : {}) })

/** What the session does comes from there too, from now on (CTL-6). */
export function alsoFrom(managed: Persons, from: readonly string[], kind: SessionWorkKind): void {
  recall(managed)
  const known = managed.work?.from ?? []
  const more = from.filter(one => !known.includes(one))
  if (more.length > 0) setWorksFor(managed, managed.worksFor, { ...(managed.work ?? { kind }), from: [...known, ...more] })
}

/** The session was deleted. */
export const forgetTurnPersons = (sessionId: string): void => store?.write(sessionId, null)

/** Who is behind the session's work now: persons, marked ones among them, and null or a reason for nobody known. */
function behindOf(managed: Persons): ReadonlyArray<string | null> {
  recall(managed)
  return [...managed.turnPersons ?? [managed.worksFor ?? null]]
}

/** The person whose rights count for what the session reads now. */
export function turnPersonOf(managed: Persons): TurnPerson {
  const persons = new Set(behindOf(managed).map(behind => (isNobody(behind) ? null : personIn(behind!))))
  if (persons.size > 1) return { kind: 'several' }
  const [only] = persons
  return only ? { kind: 'person', id: only } : { kind: 'nobody' }
}

/** Everybody known for whom the session works now, each once: what it does only with a right needs that right of all of them (CTL-3). */
export const personsBehind = (managed: Persons): string[] => peopleNamed(behindOf(managed))

/** The same of whoever a session is made for (`worksFor`). */
export const fromPerson = (worksFor: string | undefined): string[] => (worksFor === undefined || isNobody(worksFor) ? [] : [`person:${personIn(worksFor)}`])

/** What the session's work comes from now, for the sets of rules that hold for it (CTL-6): the people behind it, and `SessionWork.from`. */
export const comesFrom = (managed: Persons): string[] => [...new Set([...personsBehind(managed).map(id => `person:${id}`), ...managed.work?.from ?? []])]

/** The person in whose name the session commits now (PRQ-6): one who asked for it themselves. */
export function gitPersonOf(managed: Persons): GitTurnPerson {
  const behind = behindOf(managed)
  if (behind.length > 1) return { kind: 'several' }
  const [only = null] = behind
  if (only !== null && !isNobody(only)) return only.startsWith(SERVICE) ? { kind: 'nobody', start: 'service' } : { kind: 'person', id: only }
  const start = only?.slice(NOBODY.length)
  return start === 'schedule' || start === 'event' ? { kind: 'nobody', start } : { kind: 'nobody' }
}

/** For whom a message is sent that this session's agent writes to another session (`SendMessageOptions.actsFor`). */
export function actsForOf(managed: Persons): readonly string[] {
  if (turnPersonOf(managed).kind !== 'person') return []
  const behind = behindOf(managed) as string[]
  // of one person's own words and those of a service for them, the service's: the rights are the same, and no name is given by mistake
  return [behind.find(one => one !== personIn(one)) ?? behind[0]!]
}

/** Whom a session works for that this session makes now, when that is one known person; for nobody known, what started the work. */
export function worksForOf(managed: Persons | undefined): string | undefined {
  if (!managed) return undefined
  const [only, ...more] = behindOf(managed)
  return actsForOf(managed)[0] ?? (more.length === 0 ? only ?? undefined : undefined)
}

/**
 * Whose budget the session's work counts for, and as what (CTL-1): the person it works for now, the one who began the turn when there are several; else
 * what started it. Null: nobody known. A session that another one made does that one's work.
 */
export function spendingOf(managed: Persons & Pick<ManagedSession, 'triggeredBy' | 'parentSessionId'>, of: (sessionId: string) => ManagedSession | undefined, depth = 0): { payer: string | null; work: SessionWorkKind } {
  const above = managed.parentSessionId && depth < 20 ? of(managed.parentSessionId) : undefined
  const parent = above && above.id !== managed.id ? spendingOf(above, of, depth + 1) : undefined
  const person = behindOf(managed).find(one => !isNobody(one))
  const automation = managed.triggeredBy?.automationId
  return {
    payer: (person && personIn(person)) ?? managed.work?.askedBy ?? (automation ? `automation:${automation}` : undefined) ?? parent?.payer ?? null,
    work: managed.work?.kind ?? (managed.triggeredBy ? 'automation' : parent?.work ?? 'chat'),
  }
}
