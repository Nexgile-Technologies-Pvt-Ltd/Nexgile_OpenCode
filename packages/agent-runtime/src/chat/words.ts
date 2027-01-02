/** What the files of the chat programs say themselves, in the language of the person who wrote, and how a sentence takes a name. */
import type { Language } from './channel.ts'

const EN = {
  command_taken: 'I answer you in our own chat.',
  home_ask: 'Ask me something: write to me under "Messages", or name me in a channel. In a channel I use only what everybody there may see, and my answer stays in the thread of the question.',
  home_who: 'First we have to know who you are. Press the button, and I send you a link to sign in.',
  home_no_role: 'You have no role in this area any more, so nobody answers you here.',
  home_waiting: 'Waits for you',
  home_nothing_waits: 'Nothing waits for you.',
  home_until: 'until {at}',
  home_more: 'and {count} more',
  home_inbox: 'Open the inbox',
  home_agents: 'Who answers here',
}
type ChannelWords = Record<keyof typeof EN, string>

const DE: ChannelWords = {
  command_taken: 'Ich antworte Ihnen in unserem eigenen Chat.',
  home_ask: 'Fragen Sie mich etwas: Schreiben Sie mir unter „Nachrichten“, oder nennen Sie mich in einem Kanal. In einem Kanal verwende ich nur, was dort alle sehen dürfen, und meine Antwort bleibt im Thread der Frage.',
  home_who: 'Zuerst müssen wir wissen, wer Sie sind. Drücken Sie den Knopf, dann schicke ich Ihnen einen Link zum Anmelden.',
  home_no_role: 'Sie haben in diesem Bereich keine Rolle mehr, darum antwortet Ihnen hier niemand.',
  home_waiting: 'Wartet auf Sie',
  home_nothing_waits: 'Nichts wartet auf Sie.',
  home_until: 'bis {at}',
  home_more: 'und {count} weitere',
  home_inbox: 'Posteingang öffnen',
  home_agents: 'Wer hier antwortet',
}

/** Sentences of whoever uses the package that stand beside its own. */
export const CHANNEL_WORDS: { en: ChannelWords; de: ChannelWords } = { en: EN, de: DE }

/**
 * What a person has chosen as a name is not read as Markdown, and calls nobody. Round brackets mean something only behind a square one, and that has a stroke already. With
 * strokes of their own they are a formula of LaTeX for whoever reads a text as a model meant it: "\\(empty\\)" became "empty".
 * An address becomes no link, because the strokes in it would stand in that.
 */
export const plain = (value: string): string => value.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/[\\`*_{}[\]<>#+\-.!|~@]/g, '\\$&').replace(/:(?=\/\/)/g, '\\:')

/** A message that says nothing but this ends the answer that is on its way. In some chat programs people write such a word as `/stop`. */
const STOP_WORDS: ReadonlySet<string> = new Set(['stop', 'cancel', 'stopp', 'stoppen', 'halt', 'abbrechen', 'abbruch'])
const bare = (text: string): string => text.trim().toLowerCase().replace(/(?<![.!])[.!]+$/, '').replace(/\s+/g, ' ')
export const isStop = (text: string): boolean => STOP_WORDS.has(bare(text).replace(/^\//, ''))

/** The same for whoever wants to talk about something else. `new` alone can be an answer, such as to "Is it a new one or a used one?", so it goes to the agent. */
const NEW_WORDS: ReadonlySet<string> = new Set(['/new', '/neu', 'new conversation', 'new chat', 'neues gespräch', 'neue unterhaltung', 'neuer chat'])
export const isNew = (text: string): boolean => NEW_WORDS.has(bare(text))

/** A sentence with what stands in its places. */
export const withValues = (sentence: string, values: Record<string, string> = {}): string => sentence.replace(/\{(\w+)\}/g, (all, name: string) => (Object.hasOwn(values, name) ? plain(values[name]!) : all))

export const say = (language: Language, word: keyof ChannelWords, values: Record<string, string> = {}): string => withValues(CHANNEL_WORDS[language === 'de' ? 'de' : 'en'][word], values)
