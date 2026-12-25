/**
 * What a person needs who has to decide between two changes of the same place (STU-6): one text with everything that could be joined, in
 * which their own words stand at the places to decide, and for each of them what the other person wrote.
 */
import { joinTexts } from './index.ts'
import { replacedParts } from './sequence.ts'
import { lines } from './text-files.ts'

/** `text.slice(from, to)` is what the person wrote, in whole lines. Either side can be empty: one of them deleted what stood there. */
export interface Undecided {
  from: number
  to: number
  theirs: string
}

export interface HalfJoined {
  text: string
  places: Undecided[]
}

const closed = (text: string) => (text === '' || text.endsWith('\n') ? text : `${text}\n`)

/** Every place where the lines of two texts are different. */
function differences(theirs: string, mine: string): HalfJoined {
  const text = closed(mine)
  const [their, my] = [lines(closed(theirs)), lines(text)]
  const parts = replacedParts(their, my) ?? [{ from: 0, to: their.length, start: 0, end: my.length }]
  const starts = [0]
  for (const line of my) starts.push(starts.at(-1)! + line.length)
  return { text, places: parts.map(({ from, to, start, end }) => ({ from: starts[start]!, to: starts[end]!, theirs: their.slice(from, to).join('') })) }
}

/**
 * Two changes of one file, joined where they go together (`joinTexts`). No places: all of it could be joined. `base` is undefined when both
 * made a new file with one name.
 *
 * The file is joined twice, once with the words of each person where they do not agree. So the two are different at these places only, and
 * nothing else of either change is asked about or lost. A file that cannot be read is compared line by line.
 */
export function joinOrAsk(file: string, base: string | undefined, theirs: string, mine: string): HalfJoined {
  if (base === undefined) return differences(theirs, mine)
  const joined = joinTexts(file, base, theirs, mine)
  if ('text' in joined) return { text: joined.text, places: [] }
  const [withTheirs, withMine] = [joinTexts(file, base, theirs, mine, 'theirs'), joinTexts(file, base, theirs, mine, 'mine')]
  return 'text' in withTheirs && 'text' in withMine ? differences(withTheirs.text, withMine.text) : differences(theirs, mine)
}
