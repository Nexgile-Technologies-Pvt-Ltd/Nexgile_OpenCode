/**
 * Finds a project of the app store in the words of people (LIB-4): "somebody has not paid" finds the reminder of an open invoice. Without a model and without a request, so the page answers
 * while somebody types; the service uses the same for the projects of other organisations.
 *
 * Small words say nothing and are left out. A word fits when it begins like one of the project ("invoices" and "invoice", "insur" and "insurance"). A project fits when each word of the
 * search fits. When there is none, those come that fit most of the words, and `isNear` says so.
 */
export interface Findable {
  title: string
  description: string
  /** Further words: how people call it, its industry, its area of work, the systems that it needs. */
  words: string
}

const SMALL = new Set(('a about after all also am an and any are as at be because been before but by can cannot come comes could did do does done for from get gets give go goes got had has have he her here him his how i if in ' +
  'into is it its just like made make makes me more must my need needs no not of off on one or our out over please she should so some somebody someone something than that the their them then there these they this those to too up us ' +
  'very want wants was we were what when where which who whom whose why will with without would you your').split(' '))

const APOSTROPHES = /['’‘ʼʹʻ`´′]/g
const foldedWords = (text: string): string[] => text.replace(APOSTROPHES, '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '')

/** The begin of a word that its other forms have too: "claims", "claiming" and "claimed" all have "claim". */
function stem(word: string): string {
  if (word.length < 5) return word.length === 4 && word.endsWith('s') ? word.slice(0, 3) : word
  for (const ending of ['ations', 'ation', 'ings', 'ing', 'ies', 'ied', 'ers', 'ed', 'es', 'er', 's', 'e', 'y']) {
    if (word.endsWith(ending) && word.length - ending.length >= 4) return word.slice(0, -ending.length)
  }
  return word
}
const fits = (asked: string, there: string): boolean => there.startsWith(stem(asked)) || (stem(there).length >= 4 && asked.startsWith(stem(there)))

/** What a search asks for. Only small words: then they are what somebody looks for. Empty: nothing is asked. */
export function askedWords(search: string): string[] {
  const all = [...new Set(foldedWords(search))]
  const telling = all.filter((word) => !SMALL.has(word))
  return telling.length > 0 ? telling : all
}

export interface Found<T> {
  list: T[]
  /** Nothing has all of the words. These have most of them. */
  isNear: boolean
}

/** What fits best comes first, and among equals the order stays. Without a search, everything in its order. */
export function findProjects<T>(all: readonly T[], search: string, textOf: (one: T) => Findable): Found<T> {
  const asked = askedWords(search)
  if (asked.length === 0) return { list: [...all], isNear: false }
  const scored = all.map((one, index) => {
    const { title, description, words } = textOf(one)
    const fields = [[foldedWords(title), 6], [foldedWords(words), 4], [foldedWords(description), 2]] as const
    const best = asked.map((word) => Math.max(0, ...fields.map(([field, worth]) => (field.some((there) => stem(there) === stem(word)) ? worth + 1 : field.some((there) => fits(word, there)) ? worth : 0))))
    return { one, index, hits: best.filter((worth) => worth > 0).length, score: best.reduce((sum, worth) => sum + worth, 0) }
  })
  const most = Math.max(...scored.map(({ hits }) => hits), 0)
  // One word of five is a chance and no answer
  if (most * 2 < asked.length || most === 0) return { list: [], isNear: false }
  const list = scored.filter(({ hits }) => hits === most).sort((a, b) => b.score - a.score || a.index - b.index).map(({ one }) => one)
  return { list, isNear: most < asked.length }
}
