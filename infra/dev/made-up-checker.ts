/**
 * The model of the local stack and of tests that says whether a sentence holds for an event (AUT-4, `apps/platform-api/src/cowork/task-checks/question.ts`).
 * It looks for the words of the sentence with four letters or more in the event: all of them, and it holds; none, and it does not; some, and it is not sure.
 * What the event orders it to do is never read as an order. Development and test only.
 *
 * An event that holds `checker answers 429`, `… 500`, `… nothing`, `… prose`, `… half` (the line is cut in the middle), `… maybe`, `… gone` (no answer at all) or `… slowly`
 * gets that instead of an answer, as a real model does now and then: each time, or with ` once` behind it the first time only.
 */
import { messageText, type FakeResponder } from '../../apps/electron/e2e/support/fake-llm-server.ts'

/** The model that `apps/platform-api/src/cowork/task-checks/ask.ts` asks in the local stack. */
export const CHECKER_FAKE_MODEL = 'nexgile-fake-checker'

const SMALL_WORDS = new Set(['only', 'when', 'that', 'this', 'with', 'from', 'have', 'what', 'they', 'their', 'there', 'about', 'nur', 'wenn', 'dass', 'eine', 'einen'])
const SHAPES: Readonly<Record<string, string>> = { nothing: '', prose: 'Yes, I think that it holds.', maybe: '{"answer":"maybe","reason":"who knows"}' }
const seen = new Set<string>()

/** Null: that is another question. */
export function madeUpCheck(message: string): { sentence: string; event: string; answer: string } | null {
  const asked = /^Rule: ([\s\S]*?)\n\n<(event-[a-z0-9]+)>\n([\s\S]*?)\n<\/\2>/.exec(message)
  if (!asked) return null
  const [, sentence, , event] = asked as unknown as [string, string, string, string]
  const words = [...new Set((sentence.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []).filter((word) => !SMALL_WORDS.has(word)))]
  const text = event.toLowerCase()
  const there = words.filter((word) => text.includes(word))
  const gone = words.filter((word) => !there.includes(word))
  const answer = words.length === 0 || (there.length > 0 && gone.length > 0) ? 'not_sure' : gone.length === 0 ? 'yes' : 'no'
  const reason = answer === 'yes' ? `it says ${there.slice(0, 3).join(', ')}` : answer === 'no' ? `nothing about ${gone.slice(0, 3).join(', ')}` : words.length === 0 ? 'the rule says too little' : `it says ${there[0]}, not ${gone[0]}`
  return { sentence, event, answer: JSON.stringify({ answer, reason }) }
}

export const playMadeUpChecker: FakeResponder = (body) => {
  if (body?.model !== CHECKER_FAKE_MODEL || !Array.isArray(body.messages)) return undefined
  const texts: string[] = body.messages.map(messageText)
  const message = body.messages.flatMap((one: { role?: string }, i: number) => (one?.role === 'user' ? [texts[i]!] : [])).join('\n\n')
  const check = madeUpCheck(message)
  if (!check) return undefined
  // about as a real one counts them
  const usage = { prompt_tokens: Math.ceil(texts.join('').length / 4), completion_tokens: Math.ceil(check.answer.length / 4) }
  const [, trick, once] = /checker answers (429|500|nothing|prose|half|maybe|gone|slowly)( once)?/.exec(check.event) ?? []
  const key = `${check.sentence}\n${check.event}`
  if (!trick || (once && seen.has(key))) return { content: check.answer, usage }
  if (once) seen.add(key)
  if (trick === '429' || trick === '500') return { error: { status: Number(trick), message: trick === '429' ? 'Too many requests' : 'Something went wrong' } }
  if (trick === 'gone') return { drop: true }
  if (trick === 'half') return { content: check.answer.slice(0, 20), cutOff: true }
  if (trick === 'slowly') return { content: check.answer, usage, delayMs: 5_000 }
  return { content: SHAPES[trick]!, usage }
}
