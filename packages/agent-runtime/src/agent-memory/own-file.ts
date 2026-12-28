/** What is kept about somebody, as a file to read that they take along. */
import type { ExportLanguage } from '../conversations/index.ts'

export interface OwnFileEntry {
  package: string
  agent: string
  /** The value itself, or null where the area hides it. */
  about: { field: string; value: string | null }
  number: number
  text: string
  at: Date
  until: Date
  case: string | null
  by: { id: string; name: string | null } | null
  isHeld: boolean
  older: ReadonlyArray<{ text: string; at: Date; case: string | null; by: { id: string; name: string | null } | null }>
}

/** What was found about somebody in a case, and nobody has answered yet. */
export interface OwnFileProposal {
  agent: string
  package: string
  text: string
  sentence: string
  case: string | null
  at: Date
  expiresAt: Date
}

interface Words {
  title: string
  count: (entries: number) => string
  none: string
  agent: (agent: string, pack: string) => string
  about: (field: string, value: string) => string
  hidden: string
  written: (at: string, from: string) => string
  fromCase: (key: string) => string
  byPerson: (name: string) => string
  byAgent: string
  until: (at: string) => string
  held: string
  before: string
  waiting: string
  found: (at: string, from: string) => string
  says: string
}

const WORDS: Record<ExportLanguage, Words> = {
  en: {
    title: 'What is kept about me', count: (entries) => (entries === 1 ? '1 entry.' : `${entries} entries.`), none: 'Nothing is kept.', agent: (agent, pack) => `${agent} (${pack})`, about: (field, value) => `Kept for ${field} ${value}.`, hidden: '(hidden)',
    written: (at, from) => `Written on ${at} ${from}.`, fromCase: (key) => `from case ${key}`, byPerson: (name) => `by ${name}`, byAgent: 'by the agent', until: (at) => `Is deleted on ${at}.`, held: 'Has to stay for a legal case.', before: 'Before that it said',
    waiting: 'Found, and not kept as long as nobody says yes', found: (at, from) => `Found on ${at} ${from}.`, says: 'The case says',
  },
  de: {
    title: 'Was über mich behalten wird', count: (entries) => (entries === 1 ? '1 Eintrag.' : `${entries} Einträge.`), none: 'Nichts wird behalten.', agent: (agent, pack) => `${agent} (${pack})`, about: (field, value) => `Behalten zu ${field} ${value}.`, hidden: '(verborgen)',
    written: (at, from) => `Geschrieben am ${at} ${from}.`, fromCase: (key) => `aus dem Fall ${key}`, byPerson: (name) => `von ${name}`, byAgent: 'vom Agenten', until: (at) => `Wird am ${at} gelöscht.`, held: 'Muss für einen Rechtsfall bleiben.', before: 'Davor stand da',
    waiting: 'Gefunden, und nicht behalten, solange niemand Ja sagt', found: (at, from) => `Gefunden am ${at} ${from}.`, says: 'Im Fall steht',
  },
}

/** `entries` in the order in which they shall stand below the heading of their agent. `timeZone`: of the area. */
export function ownAsMarkdown(entries: readonly OwnFileEntry[], proposals: readonly OwnFileProposal[], { language, timeZone }: { language: ExportLanguage; timeZone: string }): string {
  const words = WORDS[language]
  const format = new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-GB', { timeZone, dateStyle: 'long', timeStyle: 'short' })
  const origin = ({ at, case: key, by }: Pick<OwnFileEntry, 'at' | 'case' | 'by'>): string => words.written(format.format(at), by ? words.byPerson(oneLine(by.name ?? by.id)) : key === null ? words.byAgent : words.fromCase(oneLine(key)))
  const blocks = [`# ${words.title}`, entries.length === 0 ? words.none : words.count(entries.length)]
  for (const [heading, group] of Map.groupBy(entries, (entry) => `${words.agent(entry.agent, entry.package)}\n${words.about(entry.about.field, entry.about.value === null ? words.hidden : oneLine(entry.about.value))}`)) {
    const [agent = '', about = ''] = heading.split('\n')
    blocks.push(`## ${agent}`, about)
    for (const { text, until, isHeld, older, ...of } of group) {
      blocks.push(quoted(text), [origin(of), isHeld ? words.held : words.until(format.format(until))].join(' '))
      for (const before of older) blocks.push(`${words.before}:`, quoted(before.text), origin(before))
    }
  }
  if (proposals.length > 0) {
    blocks.push(`## ${words.waiting}`)
    for (const { text, sentence, agent, package: pack, case: key, at, expiresAt } of proposals)
      blocks.push(quoted(text), [words.found(format.format(at), key === null ? words.byAgent : words.fromCase(oneLine(key))), `${words.agent(agent, pack)}.`, words.until(format.format(expiresAt))].join(' '), `${words.says}:`, quoted(sentence))
  }
  return `${blocks.join('\n\n')}\n`
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
const quoted = (text: string): string => text.split(/\r\n|\r|\n/).map((line) => `> ${line}`.trimEnd()).join('\n')
