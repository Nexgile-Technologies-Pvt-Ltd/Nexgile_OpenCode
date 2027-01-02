/** The rule about messages of agents to one person in words, without the library that reads the rules: the pages of the Console load this at their start (docs/agents/messages-to-one.md). */

/** `ask`: a person decides about what is above it. `refuse`: it does not go out. From the one that lets more through on. */
export const MESSAGES_OVER = ['ask', 'refuse'] as const
export type MessagesOver = (typeof MESSAGES_OVER)[number]
export interface MessagesRule {
  /** So many go out to one person within 24 hours without anybody being asked. */
  most: number
  over: MessagesOver
  /** Whose messages are not counted: domains, addresses and telephone numbers, such as those of the company itself. In small letters. */
  except: readonly string[]
}

// --- In words ---------------------------------------------------------------------------------------------------------------

export const MESSAGES_CHECK = 'many messages'
type Language = 'en' | 'de'
export const MESSAGES_NAME: Readonly<Record<Language, string>> = { en: MESSAGES_CHECK, de: 'Viele Nachrichten' }

/** What somebody has got already: how many, and from which packages how many of them. */
export interface MessagesBefore { count: number; from: ReadonlyArray<{ package: string; count: number }> }

const WORDS = {
  ask: {
    en: 'Somebody who gets this has had {had} from agents within 24 hours ({from}). From no. {next} on, a person decides.',
    de: 'Eine Person, die das hier bekommt, hat in 24 Stunden schon {had} von Agenten bekommen ({from}). Ab Nr. {next} entscheidet ein Mensch.',
  },
  refuse: {
    en: 'Somebody who would get this has had {had} from agents within 24 hours ({from}). No. {next} does not go out.',
    de: 'Eine Person, die das hier bekäme, hat in 24 Stunden schon {had} von Agenten bekommen ({from}). Nr. {next} geht nicht hinaus.',
  },
} as const satisfies Record<MessagesOver, Record<Language, string>>
const HAD: Readonly<Record<Language, { one: string; more: string }>> = { en: { one: 'one message', more: '{count} messages' }, de: { one: 'eine Nachricht', more: '{count} Nachrichten' } }
/** So many packages are named. */
const MOST_NAMED = 5
const OTHERS: Readonly<Record<Language, string>> = { en: 'others', de: 'andere' }

const filled = (text: string, values: Readonly<Record<string, string>>): string => text.replace(/\{(\w+)\}/g, (_, name: string) => values[name]!)
const hadIn = (language: Language, count: number): string => filled(count === 1 ? HAD[language].one : HAD[language].more, { count: String(count) })
function namesOf({ from }: MessagesBefore): string {
  const sorted = [...from].sort((a, b) => b.count - a.count || (a.package < b.package ? -1 : 1))
  const others = sorted.slice(MOST_NAMED).reduce((sum, { count }) => sum + count, 0)
  return [...sorted.slice(0, MOST_NAMED).map((one) => `${one.package}: ${one.count}`), ...(others > 0 ? [`${OTHERS.en}: ${others}`] : [])].join(', ')
}
/** For whoever is asked, or for the agent whose message does not go out. */
export const messagesWords = (rule: Pick<MessagesRule, 'most' | 'over'>, before: MessagesBefore): string => filled(WORDS[rule.over].en, { had: hadIn('en', before.count), from: namesOf(before), next: String(rule.most + 1) })

const inPattern = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
const READS = MESSAGES_OVER.map((over) => ({ over, is: new RegExp(`^${inPattern(WORDS[over].en).replace(String.raw`\{had\}`, String.raw`(?:one message|(\d+) messages)`).replace(String.raw`\{from\}`, '([^()]*)').replace(String.raw`\{next\}`, String.raw`(\d+)`)}$`) }))
/** The same in the language of whoever reads it. What is none of these sentences stays as it is. */
export function messagesIn(language: Language, reason: string): string {
  for (const { over, is } of READS) {
    const found = is.exec(reason)
    if (found) return filled(WORDS[over][language], { had: hadIn(language, found[1] === undefined ? 1 : Number(found[1])), from: found[2]!.replace(new RegExp(`(^|, )${OTHERS.en}(?=: \\d+$)`), `$1${OTHERS[language]}`), next: found[3]! })
  }
  return reason
}
