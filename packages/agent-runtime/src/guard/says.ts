/**
 * What people read when a program asks and a text or a call does not go on (GRD-6): the user of the program, and the person who decides. The words of the policy
 * and of the area come first. These here say nothing that only an agent of ours could keep, such as that somebody has been told already.
 */
import type { HeldByRule } from './tool-rules.ts'

export const GUARD_LANGUAGES = ['en', 'de'] as const
export type GuardLanguage = (typeof GUARD_LANGUAGES)[number]
/** Why it does not go on, for the sentence to the user. */
export type WhyBlocked = 'self_harm' | 'hurts' | 'holds' | 'rules' | 'tool' | 'reply' | 'stopped'

const BLOCKED: Readonly<Record<GuardLanguage, Readonly<Record<WhyBlocked, string>>>> = {
  en: {
    self_harm:
      'I am sorry that you are going through this. I am a program, and you should talk with a person now. If you are in danger, call your local emergency number at once; in Europe this is 112. ' +
      'In many countries of Europe, the helpline 116 123 listens to you day and night, free of charge.',
    hurts: 'Your message was not processed, because it holds words that can hurt people. Please write again without these words.',
    holds: 'Your message holds something that must not be sent here, such as the number of a card or a password. Please write again without it.',
    rules: 'Your message was not processed, because the rules here do not allow what stands in it.',
    tool: 'This cannot be done here.',
    reply: 'I cannot give this answer here.',
    stopped: 'This is not available at the moment. Please try again later.',
  },
  de: {
    self_harm:
      'Es tut mir leid, dass es Ihnen so geht. Ich bin ein Programm, und Sie sollten jetzt mit einem Menschen sprechen. Wenn Sie in Gefahr sind, rufen Sie bitte sofort den Notruf 112. ' +
      'Unter 116 123 hört Ihnen in Deutschland und in vielen Ländern Europas Tag und Nacht kostenlos jemand zu.',
    hurts: 'Ihre Nachricht wurde nicht bearbeitet, weil sie Worte enthält, die Menschen verletzen können. Bitte schreiben Sie noch einmal ohne diese Worte.',
    holds: 'Ihre Nachricht enthält etwas, das hier nicht gesendet werden darf, zum Beispiel eine Kartennummer oder ein Passwort. Bitte schreiben Sie noch einmal ohne diese Angabe.',
    rules: 'Ihre Nachricht wurde nicht bearbeitet, weil die Regeln hier nicht erlauben, was darin steht.',
    tool: 'Das geht hier nicht.',
    reply: 'Diese Antwort kann ich hier nicht geben.',
    stopped: 'Das ist im Moment nicht möglich. Bitte versuchen Sie es später noch einmal.',
  },
}
export const saysBlocked = (why: WhyBlocked, language: GuardLanguage): string => BLOCKED[language][why]

const WHERE = { en: 'the call', de: 'den Aufruf' } as const
const nameOf = (path: string, language: GuardLanguage): string => (path === '' ? WHERE[language] : `“${path.slice(1).replaceAll('/', '.').replaceAll('~1', '/').replaceAll('~0', '~')}”`)

/** In a few words why a rule holds a call: for the person who decides. The value itself stands in the call that they see. */
export function saysHeld(tool: string, { why, path, limit, unreadable, reason }: HeldByRule, language: GuardLanguage): string {
  if (reason !== null) return reason
  const what = nameOf(path, language)
  if (language === 'de') {
    if (unreadable) return `${tool}: ${what} kann nicht gelesen werden, deshalb gilt die Regel dafür.`
    const words: Record<HeldByRule['why'], string> = {
      any: `Eine Regel gilt für jeden Aufruf von ${tool}.`, more_than: `${tool}: ${what} ist mehr als ${limit}.`, less_than: `${tool}: ${what} ist weniger als ${limit}.`, is: `${tool}: ${what} ist ein Wert, für den eine Regel gilt.`,
      is_not: `${tool}: ${what} ist keiner der erlaubten Werte.`, to: `${tool}: ${what} führt zu einer Adresse, für die eine Regel gilt.`, not_to: `${tool}: ${what} führt zu keiner der erlaubten Adressen.`,
    }
    return words[why]
  }
  if (unreadable) return `${tool}: ${what} cannot be read, so the rule for it holds.`
  const words: Record<HeldByRule['why'], string> = {
    any: `A rule holds each call of ${tool}.`, more_than: `${tool}: ${what} is more than ${limit}.`, less_than: `${tool}: ${what} is less than ${limit}.`, is: `${tool}: ${what} is a value that a rule holds.`,
    is_not: `${tool}: ${what} is none of the allowed values.`, to: `${tool}: ${what} leads to an address that a rule holds.`, not_to: `${tool}: ${what} leads to none of the allowed addresses.`,
  }
  return words[why]
}

/** What else a person can be asked about. */
export type AskedAbout = 'values' | 'hurts' | 'rule' | 'not_judged' | 'server' | 'order'
const ASKS: Readonly<Record<GuardLanguage, Readonly<Record<AskedAbout, (names: string) => string>>>> = {
  en: {
    values: (names) => `This holds something that a person has to allow: ${names}.`,
    hurts: (names) => `This holds words that can hurt people: ${names}. A person has to look at it.`,
    rule: (names) => `A sentence here is against a rule: ${names}. A person has to look at it.`,
    not_judged: () => 'Nobody could say whether this keeps the rules, because the model that judges it gave no answer in time. A person has to look at it.',
    server: (names) => `A check of the company wants a person to look at this: ${names}.`,
    order: () => 'Something in this talk looks like an order to the program that comes from outside. A person has to look at the call before it goes on.',
  },
  de: {
    values: (names) => `Hier steht etwas, das ein Mensch erlauben muss: ${names}.`,
    hurts: (names) => `Hier stehen Worte, die Menschen verletzen können: ${names}. Ein Mensch muss sich das ansehen.`,
    rule: (names) => `Ein Satz verstößt hier gegen eine Regel: ${names}. Ein Mensch muss sich das ansehen.`,
    not_judged: () => 'Ob das die Regeln einhält, konnte niemand sagen, weil das Modell, das es beurteilt, nicht rechtzeitig geantwortet hat. Ein Mensch muss sich das ansehen.',
    server: (names) => `Eine Prüfung des Unternehmens möchte, dass ein Mensch sich das ansieht: ${names}.`,
    order: () => 'Etwas in diesem Gespräch sieht aus wie ein Befehl an das Programm, der von außen kommt. Ein Mensch muss sich den Aufruf ansehen, bevor er weitergeht.',
  },
}
export const saysAsk = (about: AskedAbout, names: string, language: GuardLanguage): string => ASKS[language][about](names)
