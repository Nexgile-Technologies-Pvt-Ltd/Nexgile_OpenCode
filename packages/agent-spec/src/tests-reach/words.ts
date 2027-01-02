/**
 * What is said of an action in an area for tests that reaches somebody outside of the company for real (docs/agents/only-a-test.md). Without a library: the pages
 * of the Console load this at their start. The record and programs have the English words. No address stands in them, because an area may hide addresses: the
 * names of the fields say which one is meant.
 */
export const REAL_PEOPLE_CHECK = 'a test for real people'
type Language = 'en' | 'de'
export const REAL_PEOPLE_NAME: Readonly<Record<Language, string>> = { en: REAL_PEOPLE_CHECK, de: 'Ein Test, der echte Menschen erreicht' }

export interface RealPeople {
  /** Where in the input an address, a telephone number or a chat of somebody outside stands: `/to`, `/guests/1`. */
  at: readonly string[]
  /** An address or a number of somebody outside stands in the package itself. */
  inPackage: boolean
  /** It answers somebody, and only the other system knows whom. */
  answers: boolean
  /** Everybody can read it. */
  everybody: boolean
}

/** So many places are named. */
const MOST_NAMED = 10
const WORDS: Readonly<Record<Language, { before: string; after: string; inPackage: string; answers: string; everybody: string; more: string }>> = {
  en: { before: 'This is an area for tests, and somebody outside of the company would get this for real: ', after: '. A person decides.', inPackage: 'an address in the package', answers: 'whoever is answered', everybody: 'everybody who can read it', more: 'and more' },
  de: { before: 'Das ist ein Testbereich, und jemand außerhalb des Unternehmens bekäme das wirklich: ', after: '. Ein Mensch entscheidet.', inPackage: 'eine Adresse im Paket', answers: 'wer die Antwort bekommt', everybody: 'alle, die es lesen können', more: 'und weitere' },
}
/** The name of a field comes out of a package, and the sentence has to end where we say so. */
const placeOf = (path: string): string => `“${path.replace(/^\//, '').replace(/[“”,]/g, ' ')}”`

/** For whoever decides, and for the record. */
export function realPeopleWords({ at, inPackage, answers, everybody }: RealPeople): string {
  const { before, after, ...en } = WORDS.en
  return before + [...at.slice(0, MOST_NAMED).map(placeOf), ...(at.length > MOST_NAMED ? [en.more] : []), ...(inPackage ? [en.inPackage] : []), ...(answers ? [en.answers] : []), ...(everybody ? [en.everybody] : [])].join(', ') + after
}
function partsOf(reason: string): string[] | null {
  const { before, after } = WORDS.en
  return reason.startsWith(before) && reason.endsWith(after) ? reason.slice(before.length, reason.length - after.length).split(', ') : null
}
/** What `realPeopleWords` has been told. Null: it is another sentence. `hasMore`: not all fields are named there. */
export function realPeopleOf(reason: string): (RealPeople & { hasMore: boolean }) | null {
  const parts = partsOf(reason)
  return parts && { at: parts.flatMap((part) => (part.startsWith('“') && part.endsWith('”') ? [`/${part.slice(1, -1)}`] : [])), inPackage: parts.includes(WORDS.en.inPackage), answers: parts.includes(WORDS.en.answers), everybody: parts.includes(WORDS.en.everybody), hasMore: parts.includes(WORDS.en.more) }
}
/** The same in the language of whoever reads it. What is another sentence stays as it is. */
export function realPeopleIn(language: Language, reason: string): string {
  const parts = partsOf(reason)
  if (parts === null || language === 'en') return reason
  const { before, after, ...de } = WORDS[language]
  const known = (['more', 'inPackage', 'answers', 'everybody'] as const)
  return before + parts.map((part) => de[known.find((name) => WORDS.en[name] === part)!] ?? part.replace('“', '„').replace('”', '“')).join(', ') + after
}
