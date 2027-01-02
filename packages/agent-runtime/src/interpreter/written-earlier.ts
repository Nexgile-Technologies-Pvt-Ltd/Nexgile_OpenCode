/**
 * When the texts of a run were written. An agent writes the letter on Monday, a person answers a question on Wednesday, and the step that sends the letter
 * comes after that: its "tomorrow" is Tuesday (docs/agents/days-that-move.md). What a system has answered, and what the run began with, is from
 * somebody else, and says itself when it is from.
 */
import { movingWordsIn } from '@nexgile/agent-spec/claims'
import type { ActionRequest, Json } from '../contracts/index.ts'

/** So much on each side of a word says that it is the same one: a step can put a greeting before the letter of an agent. */
const BESIDE = 16
/** With less than this, "tomorrow" alone would be found everywhere. */
const LEAST_BESIDE = 4

const textsAt = (value: Json, path = ''): Array<{ path: string; text: string }> =>
  typeof value === 'string' ? (/\s/u.test(value) ? [{ path, text: value }] : []) : typeof value !== 'object' || value === null ? [] : Object.entries(value).flatMap(([name, one]) => textsAt(one, `${path}/${name}`))

export class WrittenEarlier {
  private readonly texts: Array<{ text: string; at: string }> = []

  /** What an agent has written, or a person in a form. The newest counts where both say the same. */
  add(output: Json, at: Date): void {
    const now = at.toISOString()
    const nobody = { day: now.slice(0, 10), moment: now }
    for (const one of textsAt(output)) if (movingWordsIn({ texts: [one], writtenAt: () => nobody }).length > 0) this.texts.unshift({ text: one.text, at: now })
  }

  /** `at`: when the step has put its input together. */
  of(input: Json, at: Date): NonNullable<ActionRequest['written']> {
    const now = at.toISOString()
    if (this.texts.length === 0) return { at: now }
    const earlier: Array<{ path: string; words: string; at: string }> = []
    movingWordsIn({
      texts: textsAt(input),
      writtenAt: (path, found) => {
        const from = found && this.texts.find(({ text }) => isIn(text, found))
        if (from && from.at !== now) earlier.push({ path, words: found.words, at: from.at })
        const moment = from ? from.at : now
        return { day: moment.slice(0, 10), moment }
      },
    })
    return { at: now, ...(earlier.length > 0 && { earlier }) }
  }
}

function isIn(written: string, { text, start, end }: { text: string; start: number; end: number }): boolean {
  if (written === text) return true
  const [before, behind] = [text.slice(Math.max(0, start - BESIDE), start), text.slice(end, end + BESIDE)]
  const word = text.slice(start, end)
  return (before.trim().length >= LEAST_BESIDE && written.includes(before + word)) || (behind.trim().length >= LEAST_BESIDE && written.includes(word + behind))
}
