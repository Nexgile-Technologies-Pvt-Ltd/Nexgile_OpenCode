/**
 * What a model says to the questions of the steps that work with scores (FLW-6) and of the judges, read from the request as a real model reads it.
 * For a `ScriptedModel`: null when the request is another one, such as that of an agent.
 */
import type { ModelRequest } from '../contracts/index.ts'

export interface MadeUpScores {
  /** How likely each class is, in percent, by its title. What is not there is 0. `titles`: in the order in which they were offered. */
  classOf?(given: string, titles: readonly string[]): Record<string, number>
  /** The points of one entry, from 0 to 100. `beside`: all entries of the same question. */
  pointsOf?(entry: string, beside: readonly string[]): number
  /** What a judge says about an answer: yes or no, the percent, the level, or which of the points are true. */
  judge?(answer: string, question: string): boolean | number | boolean[]
  /** The reason that it gives, from all that it was given. Without it, a made-up one that holds nothing of it. */
  why?(given: string): string
}

/** The texts that stand between the marks, by their sources. */
export function dataIn(text: string): Array<{ source: string; text: string }> {
  return [...text.matchAll(/<(data-[0-9a-f]{16}) source="([^"]*)">\n([\s\S]*?)\n<\/\1>/g)].map(([, , source, inner]) => ({ source: source!, text: inner! }))
}

export function scoreReply({ messages }: Pick<ModelRequest, 'messages'>, { classOf = () => ({}), pointsOf = () => 50, judge = () => true, why }: MadeUpScores = {}): string | null {
  const [first] = messages
  if (first?.role !== 'user') return null
  const { text } = first
  if (text.includes('\nAnswer with {"class": ')) {
    const titles = [...text.slice(0, text.indexOf('<data-')).matchAll(/^([A-Z])\. (.+?): /gm)].map(([, letter, title]) => ({ letter: letter!, title: title! }))
    const said = classOf(dataIn(text)[0]!.text, titles.map(({ title }) => title))
    const percent = Object.fromEntries(titles.map(({ letter, title }) => [letter, said[title] ?? 0]))
    const best = titles.reduce((highest, one) => (percent[one.letter]! > percent[highest.letter]! ? one : highest))
    return JSON.stringify({ class: best.letter, percent, reason: why?.(text) ?? `It is about ${best.title}.` })
  }
  if (text.startsWith('What counts: ')) {
    const entries = dataIn(text).map(({ text: entry }) => entry)
    const withWhy = text.includes('"why": "a few words"')
    return JSON.stringify(Object.fromEntries(entries.map((entry, index) => {
      const points = pointsOf(entry, entries)
      return [String(index + 1), withWhy ? { points, why: why?.(entry) ?? `${points} points for it.` } : points]
    })))
  }
  if (text.startsWith('The question: ') && text.endsWith('Judge this last text alone, by the question at the top.')) {
    const said = judge(dataIn(text).at(-1)!.text, text.slice('The question: '.length, text.indexOf('\n')))
    const name = Array.isArray(said) ? 'points' : typeof said === 'boolean' ? 'yes' : text.includes('percent.\nAnswer') ? 'percent' : 'level'
    return JSON.stringify({ reason: why?.(text) ?? 'As the made-up judge sees it.', [name]: said })
  }
  return null
}
