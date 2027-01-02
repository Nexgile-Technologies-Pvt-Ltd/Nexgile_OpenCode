/** What an agent hears before a person is asked: a letter of whoever gets this still waits for an answer. In no word of the letter, which is data. */
import type { WantsFromThem } from '@nexgile/agent-spec/wants-from-them'
import type { LetterWaits } from '../contracts/index.ts'

const WANTS: Record<WantsFromThem, string> = {
  threat: 'says what happens to them otherwise', money: 'reminds them to pay', waiting: 'says that nothing has come from them', day: 'asks them for something by a day', review: 'asks them how they liked it', advert: 'offers them something to buy',
}
const both = (all: readonly string[]): string => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`)

/** `timeZone`: of the workflow. */
export function tellLetterWaits({ wants, letters, more }: LetterWaits, timeZone: string): string {
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  const lines = letters.map(({ workflow, writtenAt, stands, by }) => {
    const lies = stands === 'failed' ? `It lies in the work "${workflow}", which has failed.` : stands === 'over' ? `It came when the work "${workflow}" was over, and nobody has read it.` : `It lies in the work "${workflow}", which goes on.`
    return `- ${by === 'writer' ? 'A letter from them' : 'A letter that names the same number'} of ${time.format(new Date(writtenAt))}. ${lies}`
  })
  const does = wants.length === 0 ? 'The package says that nobody gets this while a letter of theirs waits.' : `This ${both(wants.map(({ what }) => WANTS[what]))}.`
  return [
    `Whoever gets this has written to us, and nobody has answered yet:\n${[...lines, ...(more > 0 ? [`- and ${more} more`] : [])].join('\n')}`,
    `${does} For them it is the answer to their letter, and it is none. Nothing has happened.`,
    'Most often it is right to leave it: send nothing now, and say in your answer that it waits until their letter is answered, and why. When it has to go out today all the same, ask for the same again: a person then decides.',
  ].join('\n')
}
