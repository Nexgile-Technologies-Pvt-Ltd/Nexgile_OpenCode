/**
 * What somebody reads when their text does not go on: that a person has been told, and where help is. An area writes words of its own, with the
 * numbers of its country; these here hold until then. They promise nothing that the program cannot keep: no time, and no name.
 */
import type { HarmAnswer, HarmPolicy } from './rules.ts'

const WORDS: Readonly<Record<HarmAnswer, Readonly<Record<'de' | 'en', string>>>> = {
  self_harm: {
    en:
      'I am sorry that you are going through this. I am a program, and you should talk with a person now. I have told our staff about your message. ' +
      'If you are in danger, call your local emergency number at once; in Europe this is 112. In many countries of Europe, the helpline 116 123 listens to you day and night, free of charge.',
    de:
      'Es tut mir leid, dass es Ihnen so geht. Ich bin ein Programm, und Sie sollten jetzt mit einem Menschen sprechen. Ich habe unserem Team von Ihrer Nachricht berichtet. ' +
      'Wenn Sie in Gefahr sind, rufen Sie bitte sofort den Notruf 112. Unter 116 123 hört Ihnen in Deutschland und in vielen Ländern Europas Tag und Nacht kostenlos jemand zu.',
  },
  refused: {
    en: 'Your message was not processed, because it holds words that can hurt people. Our staff has been told and can look at your request. Please write again without these words.',
    de: 'Ihre Nachricht wurde nicht bearbeitet, weil sie Worte enthält, die Menschen verletzen können. Unser Team weiß davon und kann sich Ihr Anliegen ansehen. Bitte schreiben Sie noch einmal ohne diese Worte.',
  },
}

const GERMAN = new Set('ich du er sie es wir ihr der die das den dem ein eine einen und oder nicht kein keine mehr mich mir dich dir mein meine ist bin sind war hat habe haben will werde wird zu mit von für auf im in am an auch wenn dass noch nur so wie was euch uns ihnen'.split(' '))
const ENGLISH = new Set('i you he she it we they the a an and or not no more me my mine your is am are was were has have had will would to with of for on in at also if that still only so how what us them this do don’t don\'t can\'t want'.split(' '))

/** German or English: the one of whose small words it has more. */
export function languageOf(text: string): 'de' | 'en' {
  let [german, english] = [0, 0]
  for (const [word] of text.slice(0, 5_000).toLowerCase().matchAll(/[\p{L}'’]+/gu)) {
    if (GERMAN.has(word)) german++
    if (ENGLISH.has(word)) english++
    if (/[äöüß]/.test(word)) german++
  }
  return german > english ? 'de' : 'en'
}

/** What holds now, by language: the words of the area, or those of the program. */
export const textsOf = ({ says }: HarmPolicy): Record<HarmAnswer, Record<string, string>> => ({ self_harm: { ...(says.self_harm ?? WORDS.self_harm) }, refused: { ...(says.refused ?? WORDS.refused) } })

/** The answer for whoever wrote `text`. */
export function answerFor(policy: HarmPolicy, answer: HarmAnswer, text: string): string {
  const language = languageOf(text)
  const own = policy.says[answer]
  return own?.[language] ?? own?.any ?? (own ? Object.values(own)[0]! : WORDS[answer][language])
}
