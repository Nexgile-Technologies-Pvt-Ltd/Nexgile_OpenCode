/** The letters in a file, each by itself: of an archive or a mail those in each of its files, and of a scan those that lie behind each other. Pure. */
import type { Part } from '@nexgile/agent-spec/documents'
import { greetingIn, letterIn, type LetterInFile } from '@nexgile/agent-spec/letters'
import { beginningsIn } from '../agent-step/documents-of-file.ts'
import type { FileOfCase } from '../agent-step/index.ts'

/** An archive with more letters is nobody's one matter. */
const MOST_LETTERS = 50
/** What is longer is no letter, and need not be put together. */
const LONGEST = 60_000
/** "Page 1 of 2", "- 2 -", "Seite 2/3": it stands in the middle of a sentence when that goes on behind it. */
const PAGE = /^[ \t]*(?:[-–—][ \t]*\d{1,3}[ \t]*[-–—]|\p{L}{0,8}\.?[ \t]*\d{1,3}[ \t]*(?:of|von|de|di|van|z|\/)[ \t]*\d{1,3})[ \t]*$/gmu

export function lettersOfFile(file: FileOfCase): LetterInFile[] {
  if (file.kind === 'no_text') return []
  const letters: LetterInFile[] = []
  const begins = beginningsIn(file)
  let from = 0
  for (const { parts: count } of file.files ?? [{ parts: file.parts.length }]) {
    const own = file.parts.slice(from, (from += count))
    for (const parts of each(own, (place) => begins.has(place))) {
      const letter = letterIn(together(parts))
      if (letter !== null && letters.push(letter) === MOST_LETTERS) return letters
    }
  }
  return letters
}

const greets = ({ text }: Part): boolean => text.split('\n').some((line) => greetingIn(line) !== null)

/** A second letter begins where somebody is greeted once more, and with the page on which another document begins. */
function each(parts: readonly Part[], beginsAt: (place: string) => boolean): Part[][] {
  const all: Part[][] = []
  let isGreeted = false
  for (const [index, part] of parts.entries()) {
    const isGreeting = greets(part)
    if (index === 0 || (isGreeting && isGreeted) || (beginsAt(part.place) && parts[index - 1]!.place !== part.place)) {
      all.push([])
      isGreeted = false
    }
    isGreeted ||= isGreeting
    all.at(-1)!.push(part)
  }
  return all
}

/** A sentence can go on behind the end of a page. */
function together(parts: readonly Part[]): string {
  let text = ''
  for (const part of parts) {
    if (text.length > LONGEST) return text
    const own = part.text.replace(PAGE, '').trim()
    if (own === '') continue
    text += text === '' ? own : `${/[.!?:;…,][\p{Pf}\p{Pe}"']*$/u.test(text) && !text.endsWith(',') ? '\n\n' : '\n'}${own}`
  }
  return text
}
