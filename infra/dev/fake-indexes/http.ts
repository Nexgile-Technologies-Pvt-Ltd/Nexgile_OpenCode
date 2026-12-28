/** A made-up store that speaks HTTP: its sign-in, its answers, and the faults that a test orders. */
import { type Call, type FaultOrder, type HttpFake, type Reply, startHttp } from '../fake-warehouses/core.ts'
import type { Fields } from './shelf.ts'

export interface Asked {
  method: string
  /** The way, cut at each stroke and read. */
  steps: string[]
  query: URLSearchParams
  headers: Call['headers']
  body: any
  /** A text with one JSON value in each line. */
  lines: Fields[]
}
export interface About {
  /** How a request shows who it is from: the name of the header and what has to stand in it. Null: everybody may ask. */
  signIn: { header: string; value: string } | null
  /** What it says to a wrong one. */
  noSignIn: Reply
  /** What it says when it breaks, is asked too often, or is away. */
  failure(status: 429 | 500 | 503): Reply
  notJson: Reply
  answer(asked: Asked): Reply
}
export class No extends Error {
  constructor(readonly reply: Reply) {
    super(JSON.stringify(reply.body))
  }
}

export interface IndexFake extends HttpFake {
  order(order: FaultOrder): void
  /** Takes this for the sign-in from now on. */
  signIn(value: string): void
}

export async function startStore(about: About, port = 0): Promise<IndexFake> {
  let signedIn = about.signIn?.value
  const fake = await startHttp({
    port,
    faultBody: (fault) => (fault === 'token_over' ? about.noSignIn : about.failure(fault === 'too_many' ? 429 : fault === 'broken' ? 500 : 503)),
    async answer({ method, path, query, headers, text }) {
      if (about.signIn && headers[about.signIn.header] !== signedIn) return about.noSignIn
      let body: unknown
      let lines: Fields[] = []
      try {
        if (/^application\/x-ndjson/.test(headers['content-type'] ?? '')) lines = text.split('\n').filter((one) => one !== '').map((one) => JSON.parse(one) as Fields)
        else body = text === '' ? undefined : JSON.parse(text)
      } catch {
        return about.notJson
      }
      try {
        return about.answer({ method, steps: path.split('/').slice(1).map(decodeURIComponent), query, headers, body, lines })
      } catch (error) {
        if (error instanceof No) return error.reply
        throw error
      }
    },
  })
  return { ...fake, signIn: (value) => void (signedIn = value) }
}
