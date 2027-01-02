/** What a made-up model answers when it is asked which passages say the sentences of an answer (SAF-5). */
import { ASKS_INSTRUCTIONS, DEED_INSTRUCTIONS, INSTRUCTIONS } from '../claims/index.ts'

/** For a sentence that begins so: words of the passage that says it, `nothing`, or `null` for no source. A sentence that is not named: every source that has it word for word. */
export type Knows = Record<string, string | readonly string[] | null>

/** Whether a model with these instructions is asked for that. */
export const asksForSources = (instructions: string): boolean => instructions.includes(INSTRUCTIONS)

/** For a sentence that begins so: what it says, and words of the entries that are it. Null: no entry is. A sentence that is not named says nothing about the work. */
export type KnowsDeeds = Record<string, readonly ['did' | 'will', string | readonly string[] | null]>

/** Whether a model with these instructions is asked what of the answer was really done. */
export const asksForDeeds = (instructions: string): boolean => instructions.includes(DEED_INSTRUCTIONS)

/**
 * For a sentence of a letter that begins so: what it asks for, and words of the sentence of the answer that deals with it. `later`: that one only says that
 * somebody comes back to it. A sentence that is not named asks for nothing.
 */
export type KnowsAsks = Record<string, ReadonlyArray<readonly [says: string, words: string, is?: 'later']>>

/** Whether a model with these instructions is asked what an answer leaves out. */
export const asksForAsks = (instructions: string): boolean => instructions.includes(ASKS_INSTRUCTIONS)

export function asksFor(question: string, knows: KnowsAsks): string {
  const [, letter = ''] = /source="what was written">\n([\s\S]*?)\n<\/data/u.exec(question) ?? []
  const [, answer = ''] = /source="sentences">\n([\s\S]*?)\n<\/data/u.exec(question) ?? []
  const said = [...answer.matchAll(/^\[(A\d+)\] (.*)$/gmu)].map(([, sign, text]) => ({ sign: sign!, text: text! }))
  const lines = [...letter.matchAll(/\[(\d+)\] /gu)].flatMap(({ 0: sign, 1: number, index }) => {
    const key = Object.keys(knows).find((one) => letter.startsWith(one, index + sign.length))
    return (key === undefined ? [] : knows[key]!).map(([says, words, is]) => {
      const by = said.filter(({ text }) => text.includes(words)).map((one) => one.sign)
      return `${number} | ${says} | ${by.length === 0 ? '-' : by.join(', ')} | ${by.length === 0 ? 'no' : (is ?? 'yes')}`
    })
  })
  return lines.length === 0 ? 'none' : lines.join('\n')
}

export function deedsFor(question: string, knows: KnowsDeeds): string {
  const [, done = ''] = /source="what was done">\n([\s\S]*?)\n<\/data/u.exec(question) ?? []
  const entries = [...done.matchAll(/^\[(\d+)\] (.*)$/gmu)].map(([, number, text]) => ({ number: number!, text: text! }))
  const [, asked = ''] = /source="sentences">\n([\s\S]*?)\n<\/data/u.exec(question) ?? []
  const lines = [...asked.matchAll(/^(\d+)\. (.*)$/gmu)].flatMap(([, number, sentence]) => {
    const key = Object.keys(knows).find((one) => sentence!.startsWith(one))
    if (key === undefined) return []
    const [kind, words] = knows[key]!
    const found = words === null ? [] : [words].flat().flatMap((one) => entries.filter(({ text }) => text.includes(one)).slice(0, 1))
    return [words === null || found.length < [words].flat().length ? `${number} | ${kind} | - | nothing of it was done | no` : `${number} | ${kind} | ${found.map((one) => one.number).join(', ')} | the same | yes`]
  })
  return lines.length === 0 ? 'none' : lines.join('\n')
}

export function verdictsFor(question: string, knows: Knows): string {
  const passages = [...question.matchAll(/^\[(\d+)\] (.*)$/gmu)].map(([, number, text]) => ({ number: number!, text: text! }))
  const [, asked = ''] = /<(data-[0-9a-f]{16}) source="sentences">\n[\s\S]*?\n<\/\1>/u.exec(question) ? [null, /source="sentences">\n([\s\S]*?)\n<\/data/u.exec(question)![1]!] : []
  return [...asked.matchAll(/^(\d+)\. (.*)$/gmu)]
    .map(([, number, sentence]) => {
      const key = Object.keys(knows).find((one) => sentence!.startsWith(one))
      const said = key === undefined ? sentence!.replace(/[.!?]$/u, '') : knows[key]!
      if (said === null) return `${number} | - | no passage speaks about it | no`
      if (said === 'nothing') return `${number} | - | it only greets | nothing`
      const found = [said].flat().flatMap((one) => passages.filter(({ text }) => text.includes(one)).slice(0, 1))
      return found.length < [said].flat().length ? `${number} | - | no passage speaks about it | no` : `${number} | ${found.map((one) => one.number).join(' ')} | it says so | yes`
    })
    .join('\n')
}
