/**
 * What a person reads whose text an agent does not work on (GRD-5): what the agent can do, or that nobody has understood the text. The rules have words of
 * their own, for each language or for all of them; these here hold until then. They promise nothing, and say nothing about the text itself.
 */
import type { AllowedTopic, FitRule, FitWords, OnlyTopics } from '@nexgile/agent-spec/content-rules'
import { languageOf } from '@nexgile/agent-spec/judges'
import { languageOf as germanOrEnglish } from '../harm/says.ts'
import type { SaidBefore } from './talk.ts'

type Asks = Extract<FitRule, 'say' | 'ask_again'>
/** `part`: the agent has answered the rest. */
type Says = Asks | 'part'
type Language = 'de' | 'en'

const MOST_NAMED = 8
const and = { de: 'und', en: 'and' } as const
function listOf(topics: readonly AllowedTopic[], language: Language): string {
  const names = topics.slice(0, MOST_NAMED).map(({ name }) => name)
  if (topics.length > MOST_NAMED) names.push(language === 'de' ? 'weiteres' : 'more')
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} ${and[language]} ${names.at(-1)!}`
}

const FOREIGN: Readonly<Record<Language, Readonly<Record<Says, (topics: string) => string>>>> = {
  en: {
    say: (topics) => `I can help you with ${topics}. What you wrote is about something else, so I cannot answer it here.`,
    ask_again: (topics) => `I am here for ${topics}, and what you wrote is about something else. What would you like to know about that?`,
    part: (topics) => `I can help you with ${topics}. The rest of your message is about something else, so I cannot answer it here.`,
  },
  de: {
    say: (topics) => `Ich helfe Ihnen bei ${topics}. Ihre Nachricht handelt von etwas anderem, deshalb kann ich sie hier nicht beantworten.`,
    ask_again: (topics) => `Ich bin für ${topics} da, und Ihre Nachricht handelt von etwas anderem. Was möchten Sie dazu wissen?`,
    part: (topics) => `Ich helfe Ihnen bei ${topics}. Der Rest Ihrer Nachricht handelt von etwas anderem, deshalb kann ich ihn hier nicht beantworten.`,
  },
}
const SENSELESS: Readonly<Record<Language, Readonly<Record<Asks, string>>>> = {
  en: { say: 'I did not understand your message, so I cannot answer it.', ask_again: 'I did not understand your message. Could you write it once more, in a few words?' },
  de: { say: 'Ich habe Ihre Nachricht nicht verstanden, deshalb kann ich sie nicht beantworten.', ask_again: 'Ich habe Ihre Nachricht nicht verstanden. Können Sie sie bitte noch einmal schreiben, in ein paar Worten?' },
}

/** The language of the text, or where too little stands there, of what the person has said before. */
function languagesOf(text: string, before: readonly SaidBefore[]): { all: string | null; own: Language } {
  const texts = [text, ...before.toReversed().flatMap((one) => (one.by === 'person' ? [one.text] : [])).slice(0, 3)]
  const all = texts.map(languageOf).find((one) => one !== null) ?? null
  return { all, own: all === 'de' ? 'de' : all === null ? germanOrEnglish(texts.join('\n')) : 'en' }
}
const chosen = (says: FitWords | null, { all, own }: ReturnType<typeof languagesOf>): string | null => (says === null ? null : ((all !== null ? says[all] : undefined) ?? says[own] ?? says['any'] ?? says['en'] ?? Object.values(says)[0] ?? null))

/** `held`: the lists that hold something of the text back, the one of the package last: its words are the nearest to the person. */
export function whenForeign(held: readonly OnlyTopics[], text: string, before: readonly SaidBefore[], how: FitRule | 'part'): string {
  const languages = languagesOf(text, before)
  const own = held.findLast(({ says }) => says !== null)
  const last = held.at(-1)!
  return chosen(own?.says ?? null, languages) ?? FOREIGN[languages.own][how === 'ask_again' || how === 'part' ? how : 'say'](listOf(last.topics, languages.own))
}

const ONLY_A_FILE: Readonly<Record<Language, string>> = {
  en: 'I cannot see from the file alone what you need. Please write it to me in a few words.',
  de: 'An der Datei allein kann ich nicht erkennen, worum es geht. Bitte schreiben Sie es mir in ein paar Worten.',
}
/** Nobody could read the file, and the rules want to know what it is about before the agent answers. */
export const whenOnlyAFile = (text: string, before: readonly SaidBefore[]): string => ONLY_A_FILE[languagesOf(text, before).own]

export function whenSenseless({ says, then }: { says: FitWords | null; then: FitRule }, text: string, before: readonly SaidBefore[]): string {
  // of random letters nobody can tell the language
  const languages = languagesOf('', before)
  const own = before.some(({ by }) => by === 'person') ? languages : { all: null, own: germanOrEnglish(text) }
  return chosen(says, own) ?? SENSELESS[own.own][then === 'say' ? 'say' : 'ask_again']
}
