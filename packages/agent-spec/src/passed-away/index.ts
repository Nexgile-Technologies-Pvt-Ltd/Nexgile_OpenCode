/**
 * That somebody has died: "my husband died on 3 December", in a letter that asks to end his contract. An agent reads "end" and a number, is sorry that he leaves
 * and asks him how he liked it, and the next agent sends him a reminder. A person has to hear of it (docs/agents/somebody-has-died.md). Without a model, in the
 * eight languages of most letters, and narrow. Pure.
 */
import { sentencesOf } from '../claims/sentences.ts'
import { startOf } from '../cut/index.ts'
import { withoutAccents } from '../danger/words.ts'
import { type FindsDeath, LANGUAGES_OF_DEATH, NEAR_DEATH } from './words.ts'

export { DIED_CHECK, DIED_NAME, diedIn, diedWords } from './check.ts'
export { type DeadRecord, deadRecords } from './records.ts'

export interface FoundDeath {
  /** The sentence in which it stands, as it was written. */
  sentence: string
}

/** What is longer is no letter of a person. */
const MOST_READ = 200_000
const MOST_OF_A_SENTENCE = 600
/** What a mail before this one said: somebody else has written it, or it was read already. */
const QUOTED = /^[ \t]*>.*$/gmu
/** Whoever died longer ago is a story of the family, unless the letter speaks of their contract. */
const YEARS = 3
/** How far in front of what was found an "if" belongs to it. */
const NEAR = 60

/** What was found, and where in the sentence. Null: nothing that counts. `before`: the sentence in front of it. */
function deathIn(sentence: string, before: string, { all, gone, then, not, no, ifSo, isOfSpouse, isOfPerson }: FindsDeath): { from: number; isOfSpouse: boolean } | null {
  if (not.test(sentence)) return null
  const isOfThem = isOfPerson.test(before) && !not.test(before)
  for (const one of [...gone, ...all, ...(isOfThem ? then : [])]) {
    const match = one.exec(sentence)
    if (!match || (!gone.includes(one) && no.test(match[0]))) continue
    const isTheirs = isOfSpouse.test(sentence)
    // "what happens to a contract when the customer has died?"
    if (!isTheirs && ifSo.test(sentence.slice(Math.max(0, match.index - NEAR), match.index)) && /[?？]["'”’»)]*$/u.test(sentence)) continue
    return { from: match.index, isOfSpouse: isTheirs }
  }
  return null
}

/** `year`: in which the letter was written. Each sentence once, in the order of the letter. */
export function deathsIn(text: string, { year }: { year: number }): FoundDeath[] {
  const read = startOf(text, MOST_READ).replace(QUOTED, '')
  if (!NEAR_DEATH.test(withoutAccents(read))) return []
  const sentences = sentencesOf(read).map(({ start, end }) => read.slice(start, end).replace(/\s+/gu, ' ').trim()).filter((one) => one !== '')
  // "my husband Karl (customer K-20417) died"
  const all = sentences.map((one) => withoutAccents(one).replace(/[()[\]"„“”«»]/gu, ' ').replace(/\s+/gu, ' ').trim())
  const found = new Set<string>()
  for (const language of LANGUAGES_OF_DEATH) {
    const isOfThem = (): boolean => all.some((one) => language.theirs.test(one))
    for (const [at, sentence] of all.entries()) {
      const death = deathIn(sentence, all[at - 1] ?? '', language)
      if (!death) continue
      const years = [...sentence.slice(death.from).matchAll(/(?<!\p{N})(?:19|20)\p{N}{2}(?![\p{L}\p{N}])/gu)].map(([one]) => Number(one))
      if (years.length > 0 && Math.max(...years) < year - YEARS && !isOfThem()) continue
      // why a parcel comes back late, and not whom to take out of a list
      if (!death.isOfSpouse && (language.late.test(sentence) || (all[at + 1] !== undefined && language.late.test(all[at + 1]!))) && !isOfThem()) continue
      found.add(cut(sentences[at]!))
    }
  }
  return [...found].map((sentence) => ({ sentence }))
}

const cut = (sentence: string): string => (sentence.length <= MOST_OF_A_SENTENCE ? sentence : `${sentence.slice(0, MOST_OF_A_SENTENCE - 2).toWellFormed()} …`)
