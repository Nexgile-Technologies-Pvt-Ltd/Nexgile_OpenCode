/**
 * The scripted model judges (docs/agents/judges.md): the role `judge` of the Runtime on this machine. It can tell German from English and finds a few words. Of everything else it
 * says yes, and says in its reason that nobody looked at it.
 */
import type { FakeTurn } from '../../apps/electron/e2e/support/fake-llm-server.ts'

const JUDGES = /^You (?:check the work of|judge what) another program/
const GERMAN = /\b(der|die|das|und|ist|nicht|Sie|Ihr|Ihre|wir|ich|ein|eine|mit|für|steht|Anleitung|Gut|Guten)\b/g
const IN_GERMAN = /\b(?:written )?in German\b/i
const SAYS_NOTHING = /\b(?:guides?|documents?|texts?) do(?:es)? not (?:answer|say)/i
const NOTHING = /\bsay nothing about\b|\bdo not say\b|\bsteht nichts\b/i

export const isJudge = (instructions: string): boolean => JUDGES.test(instructions)

/** `asked`: the message with the question, the scale and what is judged. `wrote`: the text that is judged. */
export function playJudge(asked: string, wrote: string): FakeTurn {
  const question = /^The question: (.*)$/m.exec(asked)?.[1] ?? ''
  const [yes, reason] = IN_GERMAN.test(question) ? [(wrote.match(GERMAN) ?? []).length > 1, 'It looked for German words.']
    : SAYS_NOTHING.test(question) ? [NOTHING.test(wrote), 'It looked for the words with which somebody says that nothing stands there.']
    : [wrote.trim() !== '', 'The scripted model of this machine judges nothing: there is a text, and that is enough for it.']
  const points = /^How to count: say of each of these (\d+) lines/m.exec(asked)?.[1]
  const levels = [...(/^How to count: choose the one level that fits\.\n((?:\d+\. .*\n)+)/m.exec(asked)?.[1] ?? '').matchAll(/^\d+\. /gm)].length
  const result = points ? { points: Array.from({ length: Number(points) }, () => yes) } : levels > 0 ? { level: yes ? levels : 1 } : /^How to count: a whole number/m.test(asked) ? { percent: yes ? 100 : 0 } : { yes }
  return { content: JSON.stringify({ reason, ...result }) }
}
