/** A question and its answer as written words, for whoever reads line by line, and for an editor whose program has no place for the question. */
import { plain } from '../screen/text'
import type { Dialog } from './dialog'
import type { Talk } from './talk'

/** Whoever shows the lines breaks them: a screen reader then reads a sentence as one. */
export const CELLS = 1_000

/** A question with its answers as numbers. */
export function dialogText(dialog: Dialog): string[] {
  return [
    ...dialog.body(CELLS).map(plain),
    ...dialog.options.map((option, i) => `  ${i + 1}. ${option.label}${option.isCurrent ? ' (in use)' : ''}${option.detail ? `: ${option.detail}` : ''}${dialog.several?.ticked.includes(i) ? ' (chosen now)' : ''}`),
    dialog.several ? 'Write the numbers that you want, with commas between them, 0 for none, or cancel.' : 'Write a number, or cancel.',
  ]
}

/** Carries out what was written to a question. False: it is no answer, and may be a message. */
export async function answer(dialog: Dialog, line: string, talk: Talk): Promise<boolean> {
  const text = line.trim().toLowerCase()
  if (text === 'cancel' || text === 'c') { await talk.run(() => dialog.cancel()); return true }
  if (dialog.several) {
    if (!/^\d+(\s*[, ]\s*\d+)*$/.test(text)) return false
    const numbers = text.split(/[, ]+/).map(Number).filter((one) => one > 0)
    if (numbers.some((one) => one > dialog.options.length)) return false
    const own = numbers.length === 1 && dialog.options[numbers[0]! - 1]?.label === 'Something else' ? dialog.options[numbers[0]! - 1] : undefined
    await talk.run(() => (own ? own.run() : dialog.several!.done(numbers.map((one) => one - 1).toSorted((a, b) => a - b))))
    return true
  }
  const option = /^\d+$/.test(text) ? dialog.options[Number(text) - 1] : undefined
  if (!option) return false
  await talk.run(() => option.run())
  return true
}
