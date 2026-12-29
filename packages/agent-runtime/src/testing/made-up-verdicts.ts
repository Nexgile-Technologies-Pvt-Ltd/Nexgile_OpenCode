/** What a made-up model answers when it is asked which passages say the sentences of an answer (SAF-5). */
import { INSTRUCTIONS } from '../claims/index.ts'

/** For a sentence that begins so: words of the passage that says it, `nothing`, or `null` for no source. A sentence that is not named: every source that has it word for word. */
export type Knows = Record<string, string | readonly string[] | null>

/** Whether a model with these instructions is asked for that. */
export const asksForSources = (instructions: string): boolean => instructions.includes(INSTRUCTIONS)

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
