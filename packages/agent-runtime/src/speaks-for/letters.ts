/**
 * The letters of a case whose writer speaks for somebody else (docs/agents/for-somebody-else.md), with who that writer is, as far as the letter and its system
 * say it. What the company has written itself is none of them. Pure.
 */
import type { Writer } from '@nexgile/agent-spec/claims'
import { letterIn, writerOf } from '@nexgile/agent-spec/letters'
import { addressIn } from '@nexgile/agent-spec/mail-addresses'
import { readsLikeProof, saysForSomebody } from '@nexgile/agent-spec/speaks-for'
import type { Json, JsonObject } from '../contracts/index.ts'
import type { Said } from '../gateway/said-amounts.ts'
import { fieldsOfLetters } from '../person-requests/letters.ts'

export interface CaseLetter {
  /** The sentences that say so, as they stand there. Empty: it is a letter for whoever has written it. */
  sentences: string[]
  /** They write that they may. */
  hasProof: boolean
  writer: Writer
  isAnswered: boolean
}
export interface SpokenInCase {
  /** What these letters say, each sentence once. */
  sentences: Array<{ text: string; isHidden: boolean }>
  proof: 'said' | 'paper' | null
  writer: Writer
}

const SENDERS = /^(?:from|sender|absender|von|reply_?to|requester|reporter|submitter|author|person|e_?mail|(?:from|sender|contact|customer)_?e?_?mail)$/iu
const NAMES = /^(?:(?:from|sender|full|your|contact)?_?name|display_?name|(?:from|sender)_?name|person_?name)$/iu
/** An address that the area hides stands there as its sign. */
const SIGN = /^\[email \d[^\]]*\]$/u
const addressOf = (one: Json | undefined): string | null => {
  const text = typeof one === 'string' ? one.trim() : ''
  const sign = /\[email \d[^\]]*\]/u.exec(text)?.[0]
  return SIGN.test(text) ? text : (addressIn(text) ?? (sign !== undefined && /^[^<]*<\[email [^\]]*\]>$/u.test(text) ? sign : null))
}
const calledIn = (one: Json | undefined): string | null => {
  const text = typeof one === 'string' ? one.replace(/<[^<>]*>\s*$/u, '').replace(/["']/gu, '').trim() : ''
  return text !== '' && text.length <= 100 && !/[@\d]/u.test(text.replace(/^\[person [^\]]*\]$/u, '')) && (/\S\s+\S/u.test(text)) ? text : null
}

/** Who has sent it: the innermost group of fields that names a sender. */
function senderOf(groups: readonly JsonObject[]): Writer {
  for (const fields of groups.toReversed()) {
    const [addresses, names]: [Set<string>, Set<string>] = [new Set(), new Set()]
    const take = (one: Json | undefined): void => {
      const [address, name] = [addressOf(one), calledIn(one)]
      if (address !== null) addresses.add(address)
      if (name !== null) names.add(name)
    }
    for (const [key, one] of Object.entries(fields)) {
      if (!SENDERS.test(key)) continue
      if (one !== null && typeof one === 'object' && !Array.isArray(one)) for (const [inner, value] of Object.entries(one)) { if (/mail|address|name/iu.test(inner)) take(value) }
      else take(one)
    }
    if (addresses.size === 0 && names.size === 0) continue
    for (const [key, one] of Object.entries(fields)) if (NAMES.test(key)) take(one)
    return { addresses: [...addresses], names: [...names] }
  }
  return { addresses: [], names: [] }
}
const signedBy = (text: string): string[] => {
  const letter = letterIn(text)
  const name = letter && writerOf(letter)
  return name === null ? [] : [name]
}
const joined = (all: readonly Writer[]): Writer => ({ addresses: [...new Set(all.flatMap(({ addresses }) => addresses))], names: [...new Set(all.flatMap(({ names }) => names))] })

const ofText = (text: string, groups: readonly JsonObject[], isAnswered: boolean): CaseLetter => {
  const found = saysForSomebody(text)
  return { sentences: found.map(({ start, end }) => text.slice(start, end).trim()), hasProof: found.some(({ hasProof }) => hasProof), writer: joined([senderOf(groups), { addresses: [], names: signedBy(text) }]), isAnswered }
}
/** `isInput`: a run began with it, or an agent works on it. That can be one text. */
export const lettersIn = (value: Json, isInput: boolean): CaseLetter[] =>
  fieldsOfLetters(typeof value === 'string' ? { text: value } : value, isInput).map(({ text, fields, around, isAnswered }) => ofText(text, [...around, fields], isAnswered))
export const letterInWords = (text: string): CaseLetter => ofText(text, [], false)

const sharesWriter = (one: Writer, other: Writer): boolean => one.addresses.some((address) => other.addresses.some((its) => its.toLowerCase() === address.toLowerCase()))

/**
 * What was said in the case. Whoever talks with an agent and has an account speaks for no customer, and a visitor sees only what the company shows them after its
 * own proof (docs/agents/public-agents.md): their words are left out here. `names`: whether the action names the sender of a letter, for work that goes through the letters of many people.
 */
export function spokenInCase(all: ReadonlyArray<Said & { isHidden?: boolean }>, names: (writer: Writer) => boolean): SpokenInCase | null {
  const [began, read]: [Array<CaseLetter & { isHidden: boolean }>, Array<CaseLetter & { isHidden: boolean }>] = [[], []]
  let hasPaper = false
  for (const { by, texts, value, isHidden = false } of all) {
    if (by === 'others') {
      if (value !== undefined) began.push(...lettersIn(value, true).map((one) => ({ ...one, isHidden })))
      // a file that came with it
      else for (const text of texts) {
        hasPaper ||= readsLikeProof(text) && saysForSomebody(text).length === 0
        if (letterIn(text) !== null) began.push({ ...letterInWords(text), isHidden })
      }
    } else if (by === 'system' && value !== undefined) read.push(...lettersIn(value, false).map((one) => ({ ...one, isHidden })))
  }
  const writer = joined(began.map((one) => one.writer))
  const isByOne = (letters: readonly CaseLetter[]): boolean => letters.every((one, _, [first]) => one === first || sharesWriter(one.writer, first!.writer))
  const open = read.filter((one) => !one.isAnswered)
  const ofCase = began.length > 0
    // an earlier letter of whoever writes now: they say it once, and not again in each answer
    ? [...began, ...read.filter((one) => sharesWriter(one.writer, writer))]
    : isByOne(open) ? open : open.filter((one) => names(one.writer))
  const says = ofCase.filter(({ sentences }) => sentences.length > 0)
  if (says.length === 0) return null
  const sentences = new Map<string, boolean>()
  for (const { sentences: own, isHidden } of says) for (const text of own) sentences.set(text, (sentences.get(text) ?? true) && isHidden)
  return {
    sentences: [...sentences].map(([text, isHidden]) => ({ text, isHidden })), writer: joined(ofCase.map((one) => one.writer)),
    proof: hasPaper ? 'paper' : says.some(({ hasProof }) => hasProof) || ofCase.some(({ hasProof }) => hasProof) ? 'said' : null,
  }
}
