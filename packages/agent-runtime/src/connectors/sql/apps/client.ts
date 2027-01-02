/**
 * The calls to a system that is asked over HTTP. There is one kind of call, `get`, and nobody can send anything with it. How many were made is counted, because every one
 * of them costs the company a part of what its system takes in a day.
 */
import { SqlFailure } from '../failure.ts'
import type { Around, Taken } from '../driver.ts'
import { exactJson } from '../values.ts'
import { Caller, type Said } from '../warehouse/caller.ts'

export interface Reply extends Said {
  headers: Headers
}
export interface ClientOptions {
  title: string
  /** `https://acme.my.salesforce.com`, without a slash at the end. */
  base: string
  around: Pick<Around, 'fetch' | 'now' | 'day'>
  signIn(refused: boolean): Promise<Record<string, string>>
  /** What the system says when it does not answer, in our words. Null: it is an answer all the same. */
  failure(said: Said): SqlFailure | null
  mayPass?(said: Said): boolean | 'too_many'
  isSignedOut?(said: Said): boolean
  /** For answers that are no JSON. `read` reads them as JSON, and throws for others. */
  read?(text: string, read: (text: string) => unknown): unknown
}

export const MOST_CALLS = 20
export const callsOf = (count: number): string => `${count.toLocaleString('en-US')} ${count === 1 ? 'call' : 'calls'}`
export const tooManyCalls = (title: string, most: number, needs?: string): SqlFailure =>
  new SqlFailure('refused', 'needs_calls', `${needs ?? `This question needs more than ${callsOf(most)} to ${title}.`} The connection allows ${callsOf(most)} for one question, so that the other programs of the company keep theirs. Say more in WHERE, such as a shorter time, or ask for a sum in place of each record.`)

export class Client {
  /** Since the last `begin`. */
  bytes = 0
  /** What whoever asked should know beside the answer. */
  readonly notes = new Set<string>()
  private most = Number.POSITIVE_INFINITY
  private taken: Taken = { calls: 0, needs: null }
  private readonly caller: Caller

  constructor(private readonly options: ClientOptions) {
    const { title, base, around: { fetch, now, day }, signIn, mayPass, isSignedOut, read = (text, asJson) => asJson(text) } = options
    this.caller = new Caller({
      base, title, now, signIn, ...(mayPass && { mayPass }), ...(isSignedOut && { isSignedOut }),
      fetch: day === undefined ? fetch : async (input, init) => {
        await day.begin()
        const answer = await fetch(input, init)
        day.said(answer.headers)
        return answer
      },
      read: (text: string) => {
        this.bytes += text.length
        // an amount has more digits than a number of this language holds
        return read(text, exactJson)
      },
      before: () => {
        if (this.calls >= this.most) throw tooManyCalls(title, this.most)
        this.taken.calls++
      },
    })
  }

  /** Of the question that is asked now. */
  get calls(): number {
    return this.taken.calls
  }

  /** From here on no more than `most` calls are made, and those of `taken` count: the estimate of a question is a part of it. */
  begin(most = Number.POSITIVE_INFINITY, taken: Taken = { calls: 0, needs: null }): void {
    this.taken = taken
    this.bytes = 0
    this.notes.clear()
    this.most = most
  }

  note(text: string): void {
    this.notes.add(text)
  }

  /** `path`: with everything behind "?", ready to be sent. Rejects with a `SqlFailure`, or with the reason of `signal`. */
  async get(path: string, signal: AbortSignal, headers: Record<string, string> = {}): Promise<Reply> {
    const said = await this.caller.call({ method: 'GET', path, headers }, signal, true)
    const failure = this.options.failure(said)
    if (failure !== null) throw failure
    return said as Reply
  }
}

/** `a=1&b=%20x`. A space is never a "+", which some systems take for what it is. */
export const queryOf = (fields: Record<string, string | number | undefined>): string => Object.entries(fields).flatMap(([name, value]) => (value === undefined ? [] : [`${encodeURIComponent(name).replaceAll('%24', '$')}=${encodeURIComponent(value)}`])).join('&')
