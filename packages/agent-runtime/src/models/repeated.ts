/**
 * What a vendor repeats of the question in the words of its error. Some servers put the whole request there, or a piece of it. The record of the
 * run may hold that, encrypted with the key of the case. The problems that operators read may not, and a word of a customer such as "expired"
 * does not say why a call failed.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { ModelRequest } from '../contracts/index.ts'

/** So many words in the same order are the question. Fewer can be chance: "is not valid" stands in many letters. */
const WORDS = 4
/** An error that is longer says nothing more at its end. */
const LONGEST_SAID = 20_000
/** A number or an address, such as `INV-1042` or `mia@example.com`: also one that stands alone is of the question. */
const LEAST_ALONE = 5

interface Word {
  text: string
  from: number
  to: number
}

const WORD = /[\p{L}\p{N}](?:[\p{L}\p{N}@._+-]*[\p{L}\p{N}])?/gu
const wordsOf = (text: string): Word[] => [...text.matchAll(WORD)].map((found) => ({ text: found[0].toLowerCase(), from: found.index, to: found.index + found[0].length }))

const SIGNS: Record<string, string> = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&', nbsp: ' ' }
/** `text` as it was before somebody wrote it as JSON, or as a page. */
const unwritten = (text: string): string =>
  text
    .replaceAll(/\\u([0-9a-f]{4})/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)))
    .replaceAll(/\\([nrt"'/\\])/g, (_, sign: string) => ('nrt'.includes(sign) ? ' ' : sign))
    .replaceAll(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|(quot|apos|lt|gt|amp|nbsp));/gi, (_, number?: string, hex?: string, name?: string) =>
      name === undefined ? String.fromCodePoint(Math.min(number === undefined ? Number.parseInt(hex!, 16) : Number(number), 0x10ffff)) : SIGNS[name.toLowerCase()]!)

/** JSON in JSON in JSON: each time that somebody writes it, the signs of the last time are written again. */
const plain = (text: string): string => {
  let now = text
  for (let times = 0; times < 4; times++) {
    const next = unwritten(now)
    if (next === now) break
    now = next
  }
  return now
}

function* textsOf({ instructions, messages, tools }: ModelRequest): Generator<string> {
  yield instructions
  for (const message of messages) {
    yield message.text
    if (message.role === 'assistant') for (const call of message.toolCalls) yield JSON.stringify(call.input)
  }
  for (const { description } of tools) yield description
}

/** A piece of a picture in Base64. No word, key or address is so long. */
const PICTURE = /[A-Za-z0-9+/]{200,}={0,2}/g
/** What a vendor says, without the pictures that it sends back with it. */
export const withoutPictures = (said: string): string => said.replaceAll(PICTURE, '…')

/** `said` without the parts of the question that it repeats, and whether there were any. */
export function withoutQuestion(said: string, request: ModelRequest): { words: string; repeats: boolean } {
  const text = plain(startOf(said, LONGEST_SAID))
  const words = wordsOf(text)
  const places = new Map<string, number[]>()
  const alone = new Map<string, number[]>()
  const note = (map: Map<string, number[]>, key: string, at: number) => void (map.get(key)?.push(at) ?? map.set(key, [at]))
  for (const [at, { text: word }] of words.entries()) {
    if (at + WORDS <= words.length) note(places, words.slice(at, at + WORDS).map((one) => one.text).join(' '), at)
    if (word.length >= LEAST_ALONE && /[\d@]/.test(word)) note(alone, word, at)
  }

  const repeated = new Set<number>()
  for (const one of textsOf(request)) {
    const last: string[] = []
    for (const found of plain(one).matchAll(WORD)) {
      const word = found[0].toLowerCase()
      for (const at of alone.get(word) ?? []) repeated.add(at)
      if (last.push(word) > WORDS) last.shift()
      if (last.length === WORDS) for (const at of places.get(last.join(' ')) ?? []) for (let i = 0; i < WORDS; i++) repeated.add(at + i)
    }
  }
  if (repeated.size === 0) return { words: said, repeats: false }
  let left = ''
  let end = 0
  for (const at of [...repeated].sort((a, b) => a - b)) {
    const { from, to } = words[at]!
    left += repeated.has(at - 1) ? '' : `${text.slice(end, from)}…`
    end = to
  }
  return { words: left + text.slice(end), repeats: true }
}
