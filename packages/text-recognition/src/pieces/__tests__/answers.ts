/**
 * What the models have answered for a few of the made-up pages, so that the tests need no models: 250 MB of them are in no repository. All that we do with the
 * answers runs as it does in the product. `bench/record-answers.ts` writes the file again after a change of what the models are asked.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import type { Nets } from '../here/nets.ts'
import type { ReadFirst } from '../here/read-here.ts'
import { type TestPage, testPage, testPageWithEverything, testPageWithSigns } from '../test-pages/pages.ts'

export const ANSWERS = fileURLToPath(new URL('./answers.json.gz', import.meta.url))
/** Page 0 has notes in Chinese signs, and -1 has one thing of every kind. */
export const RECORDED = [-1, 0, 11, 15, 19, 40, 47, 91, 102, 107, 108, 111, 130, 142, 181] as const

export const pageOf = (number: number): TestPage => (number === -1 ? testPageWithEverything() : number === 0 ? testPageWithSigns() : testPage(number))

export interface Recorded {
  first: ReadFirst
  /** By what was asked. */
  answers: Record<string, unknown>
}
/** `pictures`: the page is looked at in black and in its colours, and both are asked the same. */
export const askedFor = (what: string, picture: number, place: object | null): string => `${what} ${picture} ${place === null ? '' : Object.values(place).filter((value) => typeof value === 'number').map((value) => Math.round(value)).join(' ')}`

let all: Record<string, Recorded> | null = null
export const recorded = (page: number): Recorded => (all ??= JSON.parse(new TextDecoder().decode(gunzipSync(readFileSync(ANSWERS)))) as Record<string, Recorded>)[String(page)]!

/** Each method, with the number of the picture that it was given: the first one is 0. */
export function netsOf(ask: (key: string, what: keyof Nets, args: unknown[]) => Promise<unknown>): Nets {
  const pictures: object[] = []
  const of = (what: keyof Nets) => async (picture: object, place?: object) => {
    if (!pictures.includes(picture)) pictures.push(picture)
    return ask(askedFor(what, pictures.indexOf(picture), place ?? null), what, place ? [picture, place] : [picture])
  }
  return { parts: of('parts'), lines: of('lines'), read: of('read'), hand: of('hand'), formula: of('formula') } as Nets
}

export function netsFrom({ answers }: Recorded): Nets {
  return netsOf(async (key) => {
    if (!Object.hasOwn(answers, key)) throw new Error(`Nobody has recorded what the models say to "${key}". Run bench/record-answers.ts.`)
    return answers[key]
  })
}
