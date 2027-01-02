/**
 * The name of the check that says that a test reaches somebody for real (docs/agents/only-a-test.md), and its sentence in the language of whoever reads it. Without
 * a library and short: the pages of the Console load this at their start. What the sentence is made of stands in `words.ts`.
 */
export const REAL_PEOPLE_CHECK = 'a test for real people'
type Language = 'en' | 'de'
export const REAL_PEOPLE_NAME: Readonly<Record<Language, string>> = { en: REAL_PEOPLE_CHECK, de: 'Ein Test, der echte Menschen erreicht' }

export const IN_TESTS = 'This is an area for tests, and somebody outside of the company would get this for real'
/** In German it names the fields too. Who else would get it stands on the page of the decision. What is another sentence stays as it is. */
export function realPeopleIn(language: Language, reason: string): string {
  if (language === 'en' || !reason.startsWith(IN_TESTS)) return reason
  const fields = [...reason.matchAll(/“([^”]*)”/g)].map(([, field]) => `„${field}“`).join(', ')
  return `Das ist ein Testbereich, und jemand außerhalb des Unternehmens bekäme das wirklich${fields && `: ${fields}`}${reason.includes(', and more') ? ', und weitere' : ''}. Ein Mensch entscheidet.`
}
