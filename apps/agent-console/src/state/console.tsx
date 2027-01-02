/** What every page of the Console works with: the Runtime, the address, the language. Made once in `main.tsx`, and by tests for themselves. */
import { LEFT_EVERY_MS, watchUse, type LastUse } from '@nexgile/ui/last-use'
import { Leaving, type LeavingWindow } from '@nexgile/ui/leaving'
import { serverNow, serverTime } from '@nexgile/ui/server-clock'
import { onWake } from '@nexgile/ui/steady-clock'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createClient, createFetchFile, createOpenStream, type Answer, type CallInput, type Client, type ClientOptions, type FetchFile, type OpenStream } from '../api/client.ts'
import { API_ROUTES, type RouteId } from '../api/routes.ts'
import { languageOf, LANGUAGES, loadTexts, textsOf, type Language, type Texts } from '../i18n/index.ts'
import { Address, type AddressOptions, type Place } from './address.ts'
import { Answers, type Known } from './answers.ts'
import { Connection, type ConnectionOptions, type ConnectionState } from './connection.ts'
import { HeldAnswers } from './held.ts'
import { LeftBehind } from './left-behind.ts'
import { createMemory, languageCookie, type Memory } from './storage.ts'
import { Voice } from './voice.ts'

export interface Console {
  client: Client
  /** For what is shown while it happens, such as an answer that is being written. */
  openStream: OpenStream
  /** For a file that the Runtime makes when somebody asks for it. */
  fetchFile: FetchFile
  connection: Connection
  leaving: Leaving
  answers: Answers
  address: Address
  left: LeftBehind
  held: HeldAnswers
  memory: Memory
  voice: Voice
  lastUse: LastUse
}

export interface ConsoleOptions {
  /** The address of the Runtime with its path and a slash at the end. */
  base: string
  build: string
  memory?: Memory
  fetch?: ClientOptions['fetch']
  window?: AddressOptions['window']
  connection?: Pick<ConnectionOptions, 'now' | 'firstMs' | 'longestMs'>
}

/**
 * Nothing else on a page is another one after these, and nobody has pressed for each of them: a file goes to the Runtime in many small pieces, what somebody types is looked at while they type,
 * and a page that opens asks a server what it offers today.
 */
const PIECES: ReadonlySet<RouteId> = new Set<RouteId>(['files.go_on', 'knowledge_bases.go_on_with_file', 'event_addresses.look', 'schedules.look', 'start_lists.check', 'mcp_servers.look_again', 'other_agents.look_again'])

export function createConsole({ base, build, memory = createMemory(), ...options }: ConsoleOptions): Console {
  const address = new Address({ base: new URL(base).pathname, window: options.window })
  // nobody is signed in on the page of somebody outside the company, so a session never ends there, and the Runtime is back as soon as it says no
  const isStranger = address.get().kind === 'outside'
  /** The first one that the Runtime named: this page is theirs until it is loaded anew. */
  let person: string | null = null
  const lastUse = watchUse()
  const asks: Omit<ClientOptions, 'timeoutMs'> = { base, fetch: options.fetch, person: () => person, idleSeconds: lastUse.idleSeconds, onAnswer: (answer) => connection.heard(isStranger ? { ...answer, signedOut: false } : answer) }
  const send = createClient(asks)
  const ask: Client = async (id, ...rest) => {
    const answer = await send(id, ...rest)
    if (id === 'me.get') person ??= (answer as Answer<'me.get'>).id
    return answer
  }
  const left = new LeftBehind(address)
  const change: Client = async (id, ...rest) => {
    const failed = left.sends(id)
    try {
      return await ask(id, ...rest)
    } catch (error) {
      failed(error)
      throw error
    } finally {
      // also when no answer came: it may have been done
      answers.changed(PIECES.has(id))
    }
  }
  // that a page broke changes nothing of what the others show
  const client: Client = (id, ...rest) => (API_ROUTES[id].method === 'GET' || id === 'broken_pages.tell' ? ask : change)(id, ...rest)
  const leaving = new Leaving(options.window ?? (globalThis.window as LeavingWindow | undefined))
  const connection = new Connection({ build, probe: () => client('me.get'), isLeaving: () => leaving.isNow, ...options.connection })
  const voice = new Voice()
  // a page that asks has changed nothing, also where it asks with a POST, such as with the secret of a link: else it would ask because it has asked, without end
  const answers = new Answers(ask, options.connection?.now, isStranger, () => voice.hold(), undefined, () => connection.get().awaySince === null && !connection.get().signedOut)
  return { client, openStream: createOpenStream(asks), fetchFile: createFetchFile(asks), connection, leaving, answers, address, left, held: new HeldAnswers(), memory, voice, lastUse }
}

/** The one that somebody has chosen in this browser, else that of the browser. */
export const languageNow = ({ memory }: Pick<Console, 'memory'>): Language => LANGUAGES.find((one) => one === memory.get('language')) ?? languageOf(globalThis.navigator?.languages ?? [])

interface Shared extends Console {
  texts: Texts
  setLanguage(language: Language): void
}
const Context = createContext<Shared | null>(null)

/** The texts of `languageNow` have to be loaded before. */
export function ConsoleProvider({ console, children }: { console: Console; children: ReactNode }) {
  const { memory, connection, client, address } = console
  const [language, setOwn] = useState<Language>(() => languageNow(console))
  useEffect(() => {
    document.documentElement.lang = language
    // without a choice of theirs, the Runtime reads the language of the browser as this page does
    if (memory.get('language') === language) document.cookie = languageCookie(address.base, language, globalThis.location.protocol === 'https:')
  }, [language])
  // Somebody who comes back to the page does not wait for the next question of the clock
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === 'visible') connection.askNow()
    }
    window.addEventListener('online', back)
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      window.removeEventListener('online', back)
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [connection])
  const shared = useMemo<Shared>(
    () => ({
      ...console,
      texts: textsOf(language),
      setLanguage(next) {
        memory.set('language', next)
        loadTexts(next).then(
          () => setOwn(next),
          // its answer, or that there is none, says why: the page stays in the language that it has
          () => client('me.get').catch(() => undefined),
        )
      },
    }),
    [console, language, memory, client],
  )
  return <Context.Provider value={shared}>{children}</Context.Provider>
}

/** A part of the page in the language of the person for whom it is, until they choose another one. What they choose for the Console stays as it is. */
export function InLanguage({ language: first, children }: { language: Language; children: ReactNode }) {
  const shared = useConsole()
  /** Null until its texts are here. Where they do not come, the page stays in the language that it has. */
  const [language, setOwn] = useState<Language | null>(first === shared.texts.language ? first : null)
  const setLanguage = useCallback((next: Language) => void loadTexts(next).then(() => setOwn(next), () => setOwn((now) => now ?? shared.texts.language)), [shared])
  useEffect(() => {
    if (language === null) setLanguage(first)
  }, [])
  useEffect(() => {
    if (language === null) return
    document.documentElement.lang = language
    return () => {
      document.documentElement.lang = shared.texts.language
    }
  }, [language])
  const own = useMemo<Shared | null>(() => language && { ...shared, texts: textsOf(language), setLanguage }, [shared, language, setLanguage])
  return own && <Context.Provider value={own}>{children}</Context.Provider>
}

/** A part of the page that says some things in other words. `words` stays the same function. */
export function InOtherWords({ words, children }: { words(texts: Texts): Texts; children: ReactNode }) {
  const shared = useConsole()
  const own = useMemo<Shared>(() => ({ ...shared, texts: words(shared.texts) }), [shared, words])
  return <Context.Provider value={own}>{children}</Context.Provider>
}

/** What a page does later than its person leads nowhere once they are on another page (`Address.ofPage`). */
export function FromHere({ children }: { children: ReactNode }) {
  const shared = useConsole()
  usePlace()
  const { address: everywhere } = shared
  const { pages } = everywhere
  // another language is no other page: what reads the address again when it is another one would forget what was chosen a moment ago
  const address = useMemo(() => everywhere.ofPage(), [everywhere, pages])
  const own = useMemo<Shared>(() => ({ ...shared, address }), [shared, address])
  return <Context.Provider value={own}>{children}</Context.Provider>
}

export function useConsole(): Shared {
  const shared = useContext(Context)
  if (!shared) throw new Error('A page of the Console stands outside of its ConsoleProvider')
  return shared
}

export const useTexts = (): Texts => useConsole().texts

export function useConnection(): ConnectionState {
  const { connection } = useConsole()
  return useSyncExternalStore(connection.subscribe, connection.get, connection.get)
}

export function usePlace(): Place {
  const { address } = useConsole()
  return useSyncExternalStore(address.subscribe, address.get, address.get)
}

/** `Address.wayOn` for a page that a part of it tells that something is done: the press is further down then, and where the person pressed is where this was drawn. */
export function useWayOn(): ReturnType<Address['wayOn']> {
  const { address } = useConsole()
  const visits = useSyncExternalStore(address.subscribe, () => address.visits, () => 0)
  return useMemo(() => address.wayOn(), [address, visits])
}

/** How old an answer may be when a page opens and shows it without asking anew, unless something was changed since. */
const FRESH_MS = 2000
/** Several parts of a page that show the same answer hear the same news one after the other: the first of them asks for all. */
const SAME_MOMENT_MS = 50
export const EVERY_MS = 30_000
/** A timer that comes a little early still asks. */
const NEARLY = 0.9

export interface Shown<T> extends Known<T> {
  /** Asks now, for example after a change. It never rejects: how it went is in `error` and in the state of the connection. */
  refresh(): Promise<void>
}

/**
 * What a route answers, asked again every 30 seconds while somebody looks at the page, and at once when the Runtime answers again. While it
 * does not answer, `data` stays with its age in `at`. For what changes something, call `useConsole().client`. `every`: how often instead, also by what
 * the last answer says. `waits`: something else has to be known first, and until then nobody asks.
 *
 * However many parts of a page show the same answer, one of them asks. A page that nobody has touched for ten minutes asks every 30 seconds at most, and
 * at once when somebody is there again: screens are left open for days, and hundreds of them would ask as much as people at work.
 */
export function useAnswer<Id extends RouteId>(id: Id, input?: CallInput<Id>, options: { every?: number | ((last: Answer<Id> | undefined) => number); timeoutMs?: number; waits?: boolean } = {}): Shown<Answer<Id>> {
  const { answers, connection, lastUse } = useConsole()
  const { timeoutMs, waits = false } = options
  const key = Answers.key(id, input)
  const ask = useCallback(() => answers.ask(id, input, timeoutMs), [answers, key, timeoutMs]) // `key` has the route and the input in it
  const known = useSyncExternalStore(
    useCallback((listener: () => void) => answers.subscribe(key, listener), [answers, key]),
    () => answers.get(key),
    () => answers.get(key),
  ) as Known<Answer<Id>>
  const usual = typeof options.every === 'function' ? options.every(known.data) : (options.every ?? EVERY_MS)
  // what seldom changes is asked for once an hour, but not when the Runtime made a mistake: a part of a page would be away as long
  const every = (known.error?.status ?? 0) < 500 ? usual : Math.min(usual, EVERY_MS)
  useEffect(() => {
    if (waits) return
    // several parts of a page may show the same answer, and one question is enough for them
    if (!answers.isFresh(key, FRESH_MS) && !answers.isComing(key, Infinity, timeoutMs)) void ask()
    const askForAll = () => void (answers.isComing(key, SAME_MOMENT_MS) || ask())
    const timer = setInterval(() => {
      const { awaySince, signedOut } = connection.get()
      // an answer that takes longer than the time between two questions would never count, because the next question is there already
      if (document.visibilityState !== 'visible' || awaySince !== null || signedOut || answers.isAsked(key)) return
      if (!answers.wasAsked(key, NEARLY * (lastUse.isLeft() ? Math.max(every, LEFT_EVERY_MS) : every))) void ask()
    }, every)
    const seen = () => {
      const last = answers.get(key).at
      if (document.visibilityState === 'visible' && (last === null || serverNow() - last > every)) askForAll()
    }
    document.addEventListener('visibilitychange', seen)
    const off = connection.onBack(askForAll)
    const offReturn = lastUse.onReturn(seen)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', seen)
      off()
      offReturn()
    }
  }, [answers, connection, lastUse, key, ask, every, waits])
  return { ...known, refresh: ask }
}

/** The time of the Runtime (`@nexgile/ui/server-clock`), anew every `everyMs`: for ages such as "3 minutes ago". */
export function useNow(everyMs = 10_000): number {
  const [own, setOwn] = useState(Date.now)
  useEffect(() => {
    const again = (): void => setOwn(Date.now())
    const timer = setInterval(again, everyMs)
    const offWake = onWake(again)
    return () => {
      clearInterval(timer)
      offWake()
    }
  }, [everyMs])
  // the first answer says how wrong the clock of the computer is, and a page can count before it
  return serverTime(own)
}
