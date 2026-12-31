/** What a made-up model answers when it is asked to which topics a message belongs (GRD-5): it knows some words of each topic, and takes each sentence for a part. */
import { TOPICS_ASKED } from '../content-checks/fit/index.ts'

/** Whether a model with these instructions is asked for that. */
export const asksForTopics = (instructions: string): boolean => instructions.includes(TOPICS_ASKED)

/** Words of a message, by the name of the topic to which they belong. `talk`: the message is about the talk itself. A sentence with none of them belongs to no topic. */
export type KnowsTopics = Readonly<Record<string, readonly string[]>>

const dataIn = (question: string, source: string): string => new RegExp(`source="${source}">\\n([\\s\\S]*?)\\n</data`, 'u').exec(question)?.[1] ?? ''

export function topicsFor(question: string, knows: KnowsTopics, sure = 95): string {
  const topics = [...question.matchAll(/^(\d+)\. ([^:\n]+): /gmu)].map(([, number, name]) => ({ number: Number(number), name: name! }))
  const said = dataIn(question, 'the new message')
  const all = said.startsWith('[The person has sent this without a word.') ? question.slice(question.indexOf('which came with the new message')) : said
  const has = (text: string, name: string) => (knows[name] ?? []).some((word) => text.toLowerCase().includes(word.toLowerCase()))
  if (has(all, 'talk')) return JSON.stringify({ parts: [{ wants: '', about: 'talk', topics: [], sure }] })
  const parts = (all.match(/[^.?!]+[.?!]*/gu) ?? [all]).filter((one) => /\p{L}/u.test(one)).map((one) => ({ topics: topics.filter(({ name }) => has(one, name)).map(({ number }) => number), sure, wants: one.trim().split(/\s+/u).slice(0, 3).join(' ') }))
  // "And for Austria?" is about what was said last
  if (parts.length === 1 && parts[0]!.topics.length === 0 && /^(?:and|und)\b/iu.test(all)) parts[0]!.topics = topics.filter(({ name }) => has(dataIn(question, 'what was said before'), name)).map(({ number }) => number)
  return JSON.stringify({ parts: parts.slice(0, 8).map(({ topics: of, wants }) => ({ wants, about: of.length > 0 ? 'topic' : 'other', topics: of, sure })) })
}
