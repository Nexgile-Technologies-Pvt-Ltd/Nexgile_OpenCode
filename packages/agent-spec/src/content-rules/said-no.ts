/**
 * What the Runtime says when somebody has said no to what an agent is about to do with them (docs/agents/said-no.md). The record and programs have the English
 * words; whoever decides reads them on their page in their language.
 */
export const SAID_NO_CHECK = 'somebody said no'
type Language = 'en' | 'de'

export const SAID_NO_NAME: Readonly<Record<Language, string>> = { en: SAID_NO_CHECK, de: 'Jemand hat Nein gesagt' }
const WHY = {
  decide: {
    en: 'The person whom this is about has said that no program decides about them alone (no. {numbers}).',
    de: 'Die Person, um die es geht, hat gesagt, dass kein Programm allein über sie entscheidet (Nr. {numbers}).',
  },
  write: {
    en: 'The person whom this is about has said that no agent writes to them (no. {numbers}). Say no when this goes out to them.',
    de: 'Die Person, um die es geht, hat gesagt, dass ihr kein Agent schreibt (Nr. {numbers}). Sagen Sie Nein, wenn das hier an sie geht.',
  },
  died: {
    en: 'The person whom this is about has died (no. {numbers}). Say no when this goes out to them, and read it with the eyes of the family.',
    de: 'Die Person, um die es geht, ist verstorben (Nr. {numbers}). Sagen Sie Nein, wenn das hier an sie geht, und lesen Sie es mit den Augen der Familie.',
  },
  use: {
    en: 'A person who stands in what this rests on has said that no agent does anything about them (no. {numbers}). Say no when this is about them.',
    de: 'Eine Person, die in den Grundlagen hiervon steht, hat gesagt, dass kein Agent etwas tut, das sie betrifft (Nr. {numbers}). Sagen Sie Nein, wenn es hier um sie geht.',
  },
} as const satisfies Record<string, Record<Language, string>>
export type SaidNoWhat = keyof typeof WHY
/** What is refused, because it goes out to them or is about them for sure. */
const WHY_NOT = {
  write: {
    en: 'This would go out to somebody who has said that no agent writes to them. It stands in the list of the area under no. {numbers}. Only a person may do it.',
    de: 'Das ginge an eine Person, die gesagt hat, dass ihr kein Agent schreibt. Es steht in der Liste des Bereichs unter Nr. {numbers}. Nur ein Mensch darf es tun.',
  },
  died: {
    en: 'This would go out to somebody who has died. It stands in the list of the area under no. {numbers}. Write nothing to them, also not in another way. Only a person may do it.',
    de: 'Das ginge an eine Person, die verstorben ist. Es steht in der Liste des Bereichs unter Nr. {numbers}. Nur ein Mensch darf es tun.',
  },
  use: {
    en: 'This is about somebody who has said that no agent does anything about them. It stands in the list of the area under no. {numbers}. Only a person may do it.',
    de: 'Hier geht es um eine Person, die gesagt hat, dass kein Agent etwas tut, das sie betrifft. Es steht in der Liste des Bereichs unter Nr. {numbers}. Nur ein Mensch darf es tun.',
  },
} as const satisfies Partial<Record<SaidNoWhat, Record<Language, string>>>

/** For whoever is asked. `numbers`: the entries in the list of the area. */
export const saidNoWords = (what: SaidNoWhat, numbers: readonly number[]): string => WHY[what].en.replace('{numbers}', numbers.join(', '))
/** For the agent, and for whoever reads the run. Of `decide` nothing is refused. */
export const saidNoRefuses = (what: keyof typeof WHY_NOT, numbers: readonly number[]): string => WHY_NOT[what].en.replace('{numbers}', numbers.join(', '))
export function saidNoIn(language: Language, reason: string): string {
  for (const { en, [language]: own } of [...Object.values(WHY), ...Object.values(WHY_NOT)]) {
    const [before, after] = en.split('{numbers}') as [string, string]
    const numbers = reason.slice(before.length, reason.length - after.length)
    if (reason === `${before}${numbers}${after}` && /^\d+(?:, \d+)*$/.test(numbers)) return own.replace('{numbers}', numbers)
  }
  return reason
}
