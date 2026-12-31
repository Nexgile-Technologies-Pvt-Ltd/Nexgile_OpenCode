/**
 * What a message says of the answer before it (EVA-7, docs/agents/improve.md): somebody asks the same once more, or wants a person. A program looks at the
 * words of both. It is a sign and no judgement: a model that puts what went wrong into groups reads the words themselves.
 */

/** A shorter message says too little to be the same as another one: "Yes, please." is an answer. */
const FEWEST = 3
/** So many words more, such as "I asked you:", and it is still the same question. */
const MOST_MORE = 6
/** One word says enough when it is so long, and so does a text without blanks between its words, such as a Japanese one. */
const FEWEST_CHARS = 8

const wordsOf = (text: string): string[] => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** Whether a message asks what the one before it has asked, with some words more or fewer. A name or a number that is another one makes it another question. */
export function asksAgain(now: string, before: string, answer: string): boolean {
  // the program has asked something, so the person answers
  if (/[?？؟]["”'’)\]\s]*$/.test(answer.trimEnd())) return false
  const [mine, theirs] = [wordsOf(now), wordsOf(before)]
  if (mine.join('') === theirs.join('')) return mine.length >= FEWEST || (mine.length === 1 && mine[0]!.length >= FEWEST_CHARS)
  const [few, many] = mine.length <= theirs.length ? [new Set(mine), new Set(theirs)] : [new Set(theirs), new Set(mine)]
  if (few.size < FEWEST || [...few].some((word) => !many.has(word))) return false
  const more = [...many].filter((word) => !few.has(word))
  return more.length <= MOST_MORE && !more.some((word) => /\d/.test(word))
}

const WHO = {
  en: String.raw`(?:(?:a|an|some|your|the|one of your)\s+)?(?:(?:real|actual|live|human)\s+)*(?:person|human(?:\s+being)?|someone|somebody|colleagues?|employee|representative|manager|supervisor|operator|member\s+of\s+staff|team)`,
  de: String.raw`(?:(?:einem|einer|einen|eine|ihrem|ihrer|jemandem?|dem|der)\s+)?(?:(?:echten|richtigen|wirklichen|menschlichen)\s+)*(?:mensch(?:en)?|person|jemandem?|mitarbeiter(?:in|n)?|kolleg(?:en|in)|berater(?:in)?|sachbearbeiter(?:in)?|vorgesetzten?|team)`,
  fr: String.raw`(?:un|une|quelqu['’]un|votre)\s*(?:vrai|vraie|autre)?\s*(?:personne|humain|conseill(?:er|ère)|employée?|collègue|responsable|être\s+humain)?`,
  es: String.raw`(?:(?:una?|alg[uú]n|su)\s+)?(?:(?:verdader[oa]|otra)\s+)?(?:persona|humano|alguien|empleado|agente|responsable|operador)`,
  it: String.raw`(?:(?:una?|un')\s*)?(?:(?:vera|altra)\s+)?(?:persona|umano|qualcuno|operatore|addetto|responsabile)`,
  nl: String.raw`(?:(?:een|jullie)\s+)?(?:(?:echte?|menselijke)\s+)?(?:mens|persoon|iemand|medewerker|collega)`,
}
const WANTS_PERSON = new RegExp([
  String.raw`\b(?:talk|speak|chat|write)\s+(?:to|with)\s+${WHO.en}\b`, String.raw`\b(?:connect|transfer|put)\s+me\s+(?:to|with|through\s+to)\s+${WHO.en}\b`, String.raw`\b(?:real|human)\s+(?:person|being|agent)\b`,
  String.raw`\b(?:mit|zu)\s+${WHO.de}\s+(?:\p{L}+\s+)?(?:sprechen|reden|verbinden|verbunden|telefonieren|schreiben)(?!\p{L})`, String.raw`\becht\p{L}*\s+(?:mensch(?:en)?|person)(?!\p{L})`,
  String.raw`\bparler\s+(?:à|a|avec)\s+${WHO.fr}`, String.raw`\bhablar\s+con\s+${WHO.es}(?!\p{L})`, String.raw`\bparlare\s+con\s+${WHO.it}(?!\p{L})`, String.raw`\b(?:spreken|praten)\s+met\s+${WHO.nl}(?!\p{L})`, String.raw`\bmet\s+${WHO.nl}\s+(?:spreken|praten)(?!\p{L})`,
].join('|'), 'iu')

/** Whether somebody wants a person in place of the program, in one of six languages. */
export const wantsPerson = (text: string): boolean => WANTS_PERSON.test(text.normalize('NFKC'))

export type SignOfMessage = 'asked_again' | 'handed_over'

/** Null: the message says nothing of the kind. Who wants a person at once and has no answer yet is not discontent with one. */
export function signOf(now: string, before: { said: string; answer: string } | null): SignOfMessage | null {
  if (!before || before.answer.trim() === '') return null
  if (wantsPerson(now)) return 'handed_over'
  return asksAgain(now, before.said, before.answer) ? 'asked_again' : null
}
