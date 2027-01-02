/**
 * A saved knowledge base on its way into this one (docs/agents/knowledge-bases.md, "A base as a file"): how it is searched, when nothing is in this one yet, then the documents, which go the way of
 * every file that somebody adds (`adding.ts`), and at the end the known questions. It goes on while its person is on another page of the Console.
 */
import { ApiError, type Answer, type Client } from '../api/client.ts'
import type { BaseDesk } from './adding.ts'
import type { SavedBase, SavedDocument } from './saved-base.ts'

type Brought = Answer<'knowledge_bases.bring_questions'>

export interface TakingIn {
  title: string
  /** `documents`: they are on their way, or the way in which the base is searched is. `over`: nothing more comes. */
  step: 'documents' | 'questions' | 'over'
  /** How the base is searched could not be taken along. */
  hasOtherSearch: boolean
  /** `waits`: the version with the documents waits for the owner, and a question names documents of one that answers. `lost`: nobody knows it. Null: the file has none, or nobody has asked yet. */
  questions: 'waits' | 'lost' | ApiError | Pick<Brought, 'questions' | 'problems'> | null
}

interface Options {
  client: Client
  area: string
  base: string
  desk: BaseDesk
}
interface Wanted {
  saved: Pick<SavedBase, 'base' | 'questions'>
  documents: readonly SavedDocument[]
  /** Nothing is in the base yet, so it is searched as the saved one was. */
  isFirst: boolean
  /** The largest file that the base takes. */
  most: number
}

const TRIES = 5
const AGAIN_MS = 2_000

export class Taker {
  private now: TakingIn | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly options: Options, private readonly pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly get = (): TakingIn | null => this.now

  async take({ saved, documents, isFirst, most }: Wanted): Promise<void> {
    if (this.now !== null && this.now.step !== 'over') return
    const { client, desk, area, base } = this.options
    const params = { area, base }
    this.set({ title: saved.base.title, step: 'documents', hasOtherSearch: false, questions: null })
    // before the first document: then none of them has to be read a second time for parts of another length
    if (isFirst && saved.base.settings) {
      const { settings } = saved.base
      const isSet = await this.sure(() => client('knowledge_bases.set_settings', { params, body: settings }))
      if (isSet instanceof ApiError || isSet === 'lost') this.set({ hasOtherSearch: true })
    }
    desk.add({ chosen: documents.map(({ name, ...said }) => ({ name, file: null, said })), leftOut: 0, lost: 0 }, most)
    await this.whenOver()
    if (saved.questions.count === 0) return this.set({ step: 'over' })
    this.set({ step: 'questions' })
    const now = await this.sure(() => client('knowledge_bases.get', { params }))
    if (!(now instanceof ApiError) && now !== 'lost' && now.latest > now.inUse) return this.set({ step: 'over', questions: 'waits' })
    this.set({ step: 'over', questions: await this.sure(() => client('knowledge_bases.bring_questions', { params, query: { try: 'false' }, body: saved.questions.table }, { timeoutMs: 60_000 })) })
  }

  /** The person has read what became of it. */
  close(): void {
    if (this.now?.step !== 'over') return
    this.now = null
    this.tell()
  }

  /** Each of these can be asked twice and does the same, so a line that breaks costs nothing but time. */
  private async sure<T>(ask: () => Promise<T>): Promise<T | ApiError | 'lost'> {
    for (let left = TRIES; ; left--) {
      try {
        return await ask()
      } catch (error) {
        const canPass = !(error instanceof ApiError) || error.status === 401 || error.status === 429 || error.status >= 500
        if (!canPass) return error
        // nobody waits for a line that is gone for good, and the file can be taken in once more
        if (left === 1) return error instanceof ApiError ? error : 'lost'
        await this.pause(AGAIN_MS)
      }
    }
  }

  private whenOver(): Promise<void> {
    const { desk } = this.options
    const isOver = (): boolean => desk.get()?.isOver !== false
    if (isOver()) return Promise.resolve()
    return new Promise((resolve) => {
      const off = desk.subscribe(() => {
        if (!isOver()) return
        off()
        resolve()
      })
    })
  }

  private set(next: Partial<TakingIn>): void {
    this.now = { ...(this.now as TakingIn), ...next }
    this.tell()
  }
  private tell(): void {
    for (const listener of this.listeners) listener()
  }
}

const OF = new WeakMap<BaseDesk, Taker>()
/** The one of this base, for as long as the page of the Console lives. */
export function takerOf(options: Options): Taker {
  let taker = OF.get(options.desk)
  if (!taker) OF.set(options.desk, (taker = new Taker(options)))
  return taker
}

/** A base that was just made out of a file. Its page shows what would come, until somebody has said yes or no to it. */
const given = new Map<string, SavedBase>()
const keyOf = (area: string, base: string): string => JSON.stringify([area, base])
export const giveTo = (area: string, base: string, saved: SavedBase): void => void given.set(keyOf(area, base), saved)
export const givenTo = (area: string, base: string): SavedBase | null => given.get(keyOf(area, base)) ?? null
export const forgetGiven = (area: string, base: string): void => void given.delete(keyOf(area, base))
