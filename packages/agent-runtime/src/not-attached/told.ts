/** What an agent hears of a letter that says that something is attached, when nothing came. In no word of the letter, which is data. */
import type { NotAttachedLetter, WhyNotAttached } from './letters.ts'

const WHERE: Record<WhyNotAttached, string> = {
  none: 'No file came with it: whoever wrote it has forgotten the file, or a mail program has left it out.',
  unknown: 'No file came here with it. It can lie in the system that the letter comes from: where a tool of yours can look there, look first.',
  link: 'No file came with it: only the address of a file stands in the letter, and nobody here has opened it.',
}
const ASK: Record<WhyNotAttached, string> = {
  none: 'say that nothing was attached, and ask for it',
  unknown: 'say that no file has reached you, and ask for it',
  link: 'say that you cannot open the address, and ask for the file itself',
}
/** Of several letters what needs the most is said: a file that can be looked for. */
const whyOf = (all: readonly Pick<NotAttachedLetter, 'why'>[]): WhyNotAttached => (['unknown', 'link', 'none'] as const).find((why) => all.some((one) => one.why === why)) ?? 'none'

/** When it was written, in the words of no letter. */
const daysOf = (all: readonly Pick<NotAttachedLetter, 'at'>[]): string => {
  const days = [...new Set(all.flatMap(({ at }) => (at === null ? [] : [at.toISOString().slice(0, 16).replace('T', ' ')])))]
  return days.length === 0 || days.length > 5 ? '' : ` (${days.map((day) => `${day} UTC`).join(', ')})`
}

/** Null: each letter has what it speaks of. */
export function tellNotAttached(all: readonly NotAttachedLetter[], isTalk = false): string | null {
  if (all.length === 0) return null
  const why = whyOf(all)
  return [
    `${isTalk ? 'The person writes that something is attached' : `A letter that you work on says that something is attached${daysOf(all)}`}, and you do not have it. ${WHERE[why]}`,
    'So do not write as if you had seen it: do not thank for it, do not say that it was received or checked, and say nothing about what it shows. Decide nothing that rests on it.',
    `Where you need it, ${isTalk && why === 'none' ? 'say that it did not arrive, and ask for it again' : ASK[why]}. Where you do not need it, go on without it.`,
  ].join(' ')
}

interface Says {
  /** The field in which it stands: `/text`. Empty for an answer that is one text. */
  path: string
  written: string
}
const lines = (all: readonly Says[]): string => all.map(({ path, written }) => `- ${path === '' ? '' : `"${path.slice(1)}" says: `}“${written}”`).join('\n')
const WHY = 'Their letter says that something is attached, and nothing came with it. Nobody here has seen it, and nothing that you have read comes from it.'
const INSTEAD = 'Write that nothing was attached, and ask for it, or write the text without it.'
/** When the text of its action speaks of a file that nobody has, before a person is asked. */
export const tellSeenNothing = (all: readonly Says[]): string =>
  `The text of this action reads as if you had seen what they have attached:\n${lines(all)}\n${WHY} Nothing has happened. ${INSTEAD} When it has to stand there all the same, ask for the same again: a person then reads it before it goes out.`
/** The same of its answer. */
export const answerSeenNothing = (all: readonly Says[]): string => `Your answer reads as if you had seen what they have attached:\n${lines(all)}\n${WHY} ${INSTEAD} Write the whole answer again. When you are sure of it, give the same answer again.`
