/**
 * What the check of the rules in words says when a text was not judged (GRD-4). The record and programs have the English words; whoever decides about such a text
 * reads them on their page in their language. What a server of a company says stays as it is.
 */
import { CAME_BACK_CHECK, CAME_BACK_NAME, cameBackIn } from '../came-back-words.ts'
import { MESSAGES_CHECK, MESSAGES_NAME, messagesIn } from '../messages-words.ts'
import { DIED_CHECK, DIED_NAME, diedIn } from '../../passed-away/check.ts'
import { PHONES_CHECK, PHONES_NAME, phonesIn } from '../../telephones/words.ts'
import { REAL_PEOPLE_CHECK, REAL_PEOPLE_NAME, realPeopleIn } from '../../tests-reach/check.ts'
import { SAID_NO_CHECK, SAID_NO_NAME, saidNoIn } from '../said-no.ts'

export const JUDGED_CHECK = 'rules in words'
type Language = 'en' | 'de'

const NAME: Readonly<Record<Language, string>> = { en: JUDGED_CHECK, de: 'Regeln in Worten' }
const WHY = {
  too_long: { en: 'The text is too long for the model that judges it.', de: 'Der Text ist zu lang für das Modell, das ihn beurteilt.' },
  too_dear: { en: 'To judge the text could cost more than the {usd} USD that the rules allow.', de: 'Den Text zu beurteilen könnte mehr kosten als die {usd} USD, die die Regeln erlauben.' },
  too_slow: { en: 'The model that judges the text needed longer than the {seconds} s that the rules allow.', de: 'Das Modell, das den Text beurteilt, brauchte länger als die {seconds} s, die die Regeln erlauben.' },
  away: { en: 'The model that judges the text gave no answer.', de: 'Das Modell, das den Text beurteilt, hat nicht geantwortet.' },
  not_allowed: {
    en: 'The model that judges the text may not read it, because of its class or of a label that the agent asks for.',
    de: 'Das Modell, das den Text beurteilt, darf ihn nicht lesen, wegen seiner Klasse oder wegen eines Merkmals, das der Agent verlangt.',
  },
  not_understood: { en: 'The model that judges the text answered something else than it was asked.', de: 'Das Modell, das den Text beurteilt, hat etwas anderes geantwortet, als es gefragt wurde.' },
  told: {
    en: 'The text tells whoever judges it how to judge, so the model cannot be trusted with it.',
    de: 'Der Text sagt dem, der ihn beurteilt, wie er urteilen soll. Deshalb ist auf das Modell bei ihm kein Verlass.',
  },
} as const satisfies Record<string, Record<Language, string>>
export type WhyNotJudged = keyof typeof WHY

const NUMBER = /\{(usd|seconds)\}/
export const notJudgedWords = (why: WhyNotJudged, most: { usd: number | string; seconds: number }): string => WHY[why].en.replace(NUMBER, (_, of: 'usd' | 'seconds') => String(most[of]))

function reasonIn(language: Language, reason: string): string {
  if (language === 'en') return reason
  for (const { en, de } of Object.values(WHY)) {
    const [before, , after] = en.split(NUMBER)
    if (after === undefined ? reason === en : reason.startsWith(before!) && reason.endsWith(after) && reason.length > before!.length + after.length) {
      const number = after === undefined ? '' : reason.slice(before!.length, reason.length - after.length)
      return de.replace(NUMBER, () => number.replace('.', ','))
    }
  }
  return reason
}
/** The name of a check and what it says, for a page in this language. Only our own checks have words in both. */
export function checkIn<R extends string | null>(language: Language, name: string, reason: R): { name: string; reason: R; isOurs: boolean } {
  const ours = name === JUDGED_CHECK ? { name: NAME, words: reasonIn } : name === DIED_CHECK ? { name: DIED_NAME, words: diedIn } : name === REAL_PEOPLE_CHECK ? { name: REAL_PEOPLE_NAME, words: realPeopleIn } : name === SAID_NO_CHECK ? { name: SAID_NO_NAME, words: saidNoIn } : name === MESSAGES_CHECK ? { name: MESSAGES_NAME, words: messagesIn } : name === PHONES_CHECK ? { name: PHONES_NAME, words: phonesIn } : name === CAME_BACK_CHECK ? { name: CAME_BACK_NAME, words: cameBackIn } : null
  return ours === null ? { name, reason, isOurs: false } : { name: ours.name[language], reason: (reason === null ? null : ours.words(language, reason)) as R, isOurs: true }
}
