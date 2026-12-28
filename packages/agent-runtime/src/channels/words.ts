/** What the bot itself says, in the language of the person who wrote. An answer of an agent has its own language. */
import type { Language } from './channel.ts'

const EN = {
  sign_in: 'First we have to know who you are. Sign in once with your company account, within the next 10 minutes. Until then you get no answers here.',
  sign_in_button: 'Sign in',
  wrote_privately: '{name}, I have written to you alone: first I have to know who you are.',
  write_privately: '{name}, write to me in a chat with me alone first. I have to know who you are before I answer.',
  linked: 'You are linked with the account of {person}. Now ask your question.',
  wrong_code: 'This is not the number that the page shows. Look at it again.',
  too_many_codes: 'That was wrong too often, so this link is over. Write anything to get a new one.',
  no_role: 'You have no role in this area any more, so nobody answers you here.',
  no_agent: 'There is no agent here that you may talk to.',
  which_agent: 'Who should answer? Choose one, or write the number.',
  for_you_alone: '{name}, the answer is for you alone, so I have sent it to you in our own chat.',
  for_you_alone_here: '{name}, the answer is for you alone. Write to me in a chat with me alone, and ask there again.',
  gone: 'This conversation does not exist any more. Ask once more, and a new one begins.',
  open: 'Open in the Console',
  test: 'This is a test message of the area {area}. {person} has sent it from the Console.',
}
export type Words = Record<keyof typeof EN, string>

const DE: Words = {
  sign_in: 'Zuerst müssen wir wissen, wer Sie sind. Melden Sie sich in den nächsten 10 Minuten einmal mit Ihrem Firmenkonto an. Bis dahin bekommen Sie hier keine Antworten.',
  sign_in_button: 'Anmelden',
  wrote_privately: '{name}, ich habe Ihnen allein geschrieben: Zuerst muss ich wissen, wer Sie sind.',
  write_privately: '{name}, schreiben Sie mir zuerst in einem Chat mit mir allein. Bevor ich antworte, muss ich wissen, wer Sie sind.',
  linked: 'Sie sind mit dem Konto von {person} verknüpft. Stellen Sie jetzt Ihre Frage.',
  wrong_code: 'Das ist nicht die Zahl, die auf der Seite steht. Schauen Sie noch einmal nach.',
  too_many_codes: 'Das war zu oft falsch, darum gilt dieser Link nicht mehr. Schreiben Sie irgendetwas, um einen neuen zu bekommen.',
  no_role: 'Sie haben in diesem Bereich keine Rolle mehr, darum antwortet Ihnen hier niemand.',
  no_agent: 'Hier gibt es keinen Agenten, mit dem Sie sprechen dürfen.',
  which_agent: 'Wer soll antworten? Wählen Sie aus, oder schreiben Sie die Nummer.',
  for_you_alone: '{name}, die Antwort ist nur für Sie, darum habe ich sie Ihnen in unserem eigenen Chat geschickt.',
  for_you_alone_here: '{name}, die Antwort ist nur für Sie. Schreiben Sie mir in einem Chat mit mir allein, und fragen Sie dort noch einmal.',
  gone: 'Dieses Gespräch gibt es nicht mehr. Fragen Sie noch einmal, dann beginnt ein neues.',
  open: 'In der Console öffnen',
  test: 'Das ist eine Testnachricht des Bereichs {area}. {person} hat sie aus der Console geschickt.',
}

/** What a person has chosen as a name is not read as Markdown, and calls nobody. */
const plain = (value: string): string => value.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/[\\`*_{}[\]()<>#+\-.!|~@]/g, '\\$&')

export function say(language: Language, word: keyof Words, values: Record<string, string> = {}): string {
  return (language === 'de' ? DE : EN)[word].replace(/\{(\w+)\}/g, (all, name: string) => (Object.hasOwn(values, name) ? plain(values[name]!) : all))
}
