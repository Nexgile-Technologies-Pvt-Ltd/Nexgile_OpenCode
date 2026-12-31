/**
 * The scripted model says to which allowed topics a message belongs (GRD-5, docs/agents/only-these-topics.md): a sentence belongs to a topic when a word of
 * five letters or more of its name, of its sentence or of its examples stands in it. That is no judgement, and enough to see what an agent and a program do with it.
 */
import { asksForTopics, type KnowsTopics, topicsFor } from '../../packages/agent-runtime/src/testing/made-up-topics.ts'

export { asksForTopics }

/** Words that stand in many sentences and say nothing about a topic. */
const SAY_NOTHING = new Set(['about', 'after', 'again', 'before', 'example', 'every', 'other', 'please', 'their', 'there', 'these', 'things', 'those', 'what', 'where', 'which', 'would', 'eines', 'einer', 'einem', 'diese', 'dieser', 'nicht', 'welche', 'wegen'])
/** `invoices` and `invoice` are one word here. */
const stem = (word: string): string => word.slice(0, Math.max(5, word.length - 2))
/** Who says their name first wants what stands behind it. */
const NAMES_THEMSELVES = /(source="the new message">\n)(?:my name is|this is|i am|mein name ist|ich bin|ich hei\u00dfe) [^.?!\n]*[.!]\s+(?=\S)/iu
/** The whole message is one of these: it is about the talk itself. */
const TALK = /^\W*(?:hi|hello|hallo|hey|good (?:morning|evening|afternoon)|guten (?:tag|morgen|abend)|thanks|thank you|thx|ok(?:ay)?(?: thx| thanks)?|danke(?: sch\u00f6n)?|yes(?: please)?|no|ja(?: bitte)?|nein|what can you do|was kannst du|who are you|wer bist du|shorter please|k\u00fcrzer bitte)\W*$/iu

export function playMadeUpTopics(question: string): string {
  const list = question.slice(0, question.search(/\n\n<data-/u))
  const said = /source="the new message">\n([\s\S]*?)\n<\/data/u.exec(question)?.[1] ?? ''
  const knows: Record<string, string[]> = Object.fromEntries([...list.matchAll(/^\d+\. ([^:\n]+): .*$/gmu)].map(([line, name]) => [name, [...new Set(line.toLowerCase().match(/\p{L}{5,}/gu) ?? [])].filter((word) => !SAY_NOTHING.has(word)).map(stem)]))
  return topicsFor(question.replace(NAMES_THEMSELVES, '$1'), { ...knows, talk: TALK.test(said) ? [said] : [] } satisfies KnowsTopics)
}
