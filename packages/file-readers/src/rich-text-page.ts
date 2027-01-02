/**
 * The page of an email that Outlook has wrapped into rich text (MS-OXRTFEX). Each tag lies in a group of its own (`{\*\htmltag84 <b>}`), the words stand between
 * them, and what only programs without pages need is marked (`\htmlrtf`). Taken out, it is the page as somebody has sent it.
 */
import { isOfTheFile, readRich } from './rich-text.ts'

/** The first words of a rich text say what it was made from. */
const BEGIN = /^\{(?:\s*\\[a-z]{1,32}-?\d{0,10} ?){1,10}/
export function madeFrom(bytes: Uint8Array): 'page' | 'plain text' | null {
  const [begin] = BEGIN.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 400))) ?? ['']
  return /\\fromhtml1(?!\d)/.test(begin) ? 'page' : /\\fromtext(?![a-z])/.test(begin) ? 'plain text' : null
}

interface Place {
  /** It is there for programs that show no pages. */
  isForOthers: boolean
}

/** The page, and whether all of it is there. */
export function pageInside(bytes: Uint8Array): { html: string; isWhole: boolean } {
  const parts: string[] = []
  const places: Place[] = []
  let place: Place = { isForOthers: false }
  const isWhole = readRich(bytes, {
    open: () => {
      places.push(place)
      place = { ...place }
    },
    close: () => {
      place = places.pop()!
    },
    text: (words) => {
      if (!place.isForOthers) parts.push(words)
    },
    word: (name, value, isExtra) => {
      if (isExtra) {
        if (name !== 'htmltag') return 'skip'
        // a tag counts also between words for other programs
        place.isForOthers = false
        return 'own page'
      }
      if (name === 'htmlrtf') place.isForOthers = value !== 0
      else if (isOfTheFile(name) || name === 'colortbl' || name === 'pict' || name === 'object') return 'skip'
      else if (!place.isForOthers) {
        if (name === 'par' || name === 'line') parts.push('\r\n')
        else if (name === 'tab') parts.push('\t')
      }
      return undefined
    },
  })
  return { html: parts.join(''), isWhole }
}
