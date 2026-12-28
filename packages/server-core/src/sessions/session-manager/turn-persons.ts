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
 * - Words of another agent that do not say for whom they are sent are nobody's. Beside a person's own they make it unclear for
 *   whom the turn works, and so do the words of two people: then nothing is read in anybody's name.
 *
 * A session's own folder is no witness: the commands that the agent runs may write there, so whoever is named in the chat's
 * file could be put there by a program of the repository. Only what arrived while the server runs counts, and what it wrote
 * down itself where those commands cannot reach (`keepTurnPersonsIn`; the cloud runner's config folder). A message that is
 * read back from the chat's file is nobody's.
 */
import type { Message } from '@nexgile/core/types'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import type { ManagedSession } from './managed-session.ts'

/** The person a turn works for, that there are several (or it is unclear which one), or that nobody known asked. */
export type TurnPerson = { kind: 'person'; id: string } | { kind: 'several' } | { kind: 'nobody' }

/** What is kept of a session: for whom its last turn worked (null: somebody unknown), and for whom it works by itself. */
export interface KeptTurnPersons {
  turn: Array<string | null>
  worksFor: string | null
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

type Persons = Pick<ManagedSession, 'id' | 'turnPersons' | 'worksFor'>
type Words = Pick<SendMessageOptions, 'author' | 'actsFor' | 'sender' | 'hidden'>

/** Whether the app adds this to the work that is going on, in nobody's name. */
const goesOn = (words: Words): boolean => !words.author && !words.actsFor && (words.hidden === true || words.sender === 'app' || words.sender === 'github')

function personsOf(managed: Persons, words: Words): Array<string | null> {
  if (words.author) return [words.author.id]
  if (words.actsFor) return words.actsFor.length > 0 ? [...words.actsFor] : [null]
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
}

const keep = (managed: Persons): void => store?.write(managed.id, { turn: [...managed.turnPersons ?? []], worksFor: managed.worksFor ?? null })

/** Who is behind each message that arrived while the server runs. 'work before': it goes on with that. */
const behind = new WeakMap<Message, ReadonlyArray<string | null> | 'work before'>()

/** A message arrived with these options, and may wait in the queue before a turn takes it. */
export function noteMessagePersons(managed: Persons, message: Message, options: SendMessageOptions | undefined): void {
  recall(managed)
  behind.set(message, goesOn(options ?? {}) ? 'work before' : personsOf(managed, options ?? {}))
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

/** From now on the session works for this person by itself (undefined: for nobody known). */
export function setWorksFor(managed: Persons, person: string | undefined): void {
  managed.worksFor = person
  if (person !== undefined || managed.turnPersons) keep(managed)
}

/** The session was deleted. */
export const forgetTurnPersons = (sessionId: string): void => store?.write(sessionId, null)

/** The person whose rights count for what the session reads now. */
export function turnPersonOf(managed: Persons): TurnPerson {
  recall(managed)
  const persons = [...managed.turnPersons ?? [managed.worksFor ?? null]]
  if (persons.length > 1) return { kind: 'several' }
  const [only] = persons
  return only ? { kind: 'person', id: only } : { kind: 'nobody' }
}

/** For whom a message is sent that this session's agent writes to another session (`SendMessageOptions.actsFor`). */
export function actsForOf(managed: Persons): readonly string[] {
  const person = turnPersonOf(managed)
  return person.kind === 'person' ? [person.id] : []
}

/** Whom a session works for that this session makes now, when that is one known person. */
export const worksForOf = (managed: Persons | undefined): string | undefined => (managed ? actsForOf(managed)[0] : undefined)
