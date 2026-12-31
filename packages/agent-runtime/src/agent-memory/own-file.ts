/** What is kept about somebody, as a file to read that they take along. */
import type { ExportLanguage } from '../conversations/index.ts'
import { inLine, quoted as quotedText } from '../conversations/words-of-others.ts'

export interface OwnFileEntry {
  /** Empty, as `agent`: programs have sent it. */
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
  program: { source: string } | null
  isHeld: boolean
  older: ReadonlyArray<{ text: string; at: Date; case: string | null; by: { id: string; name: string | null } | null; program: { source: string } | null }>
}

/** What was found about somebody in a case, and nobody has answered yet. */
export interface OwnFileProposal {
  agent: string
  package: string
  text: string
  /** Null: a program has sent it. */
  sentence: string | null
  case: string | null
  program: { source: string } | null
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
  programs: string
  byProgram: (source: string) => string
  until: (at: string) => string
  held: string
  before: string
  objected: (at: string) => string
  waiting: string
  found: (at: string, from: string) => string
  says: string
}

const WORDS: Record<ExportLanguage, Words> = {
  en: {
    title: 'What is kept about me', count: (entries) => (entries === 1 ? '1 entry.' : `${entries} entries.`), none: 'Nothing is kept.', agent: (agent, pack) => `${agent} (${pack})`, about: (field, value) => `Kept for ${field} ${value}.`, hidden: '(hidden)',
    written: (at, from) => `Written on ${at} ${from}.`, fromCase: (key) => `from case ${key}`, byPerson: (name) => `by ${name}`, byAgent: 'by the agent', programs: 'From programs', byProgram: (source) => `by a program, from ${source}`, until: (at) => `Is deleted on ${at}.`, held: 'Has to stay for a legal case.', before: 'Before that it said', objected: (at) => `I objected on ${at}. Nothing new is remembered about me since then.`,
    waiting: 'Found, and not kept as long as nobody says yes', found: (at, from) => `Found on ${at} ${from}.`, says: 'The case says',
  },
  de: {
    title: 'Was über mich behalten wird', count: (entries) => (entries === 1 ? '1 Eintrag.' : `${entries} Einträge.`), none: 'Nichts wird behalten.', agent: (agent, pack) => `${agent} (${pack})`, about: (field, value) => `Behalten zu ${field} ${value}.`, hidden: '(verborgen)',
    written: (at, from) => `Geschrieben am ${at} ${from}.`, fromCase: (key) => `aus dem Fall ${key}`, byPerson: (name) => `von ${name}`, byAgent: 'vom Agenten', programs: 'Von Programmen', byProgram: (source) => `von einem Programm, aus ${source}`, until: (at) => `Wird am ${at} gelöscht.`, held: 'Muss für einen Rechtsfall bleiben.', before: 'Davor stand da', objected: (at) => `Ich habe am ${at} widersprochen. Seitdem wird nichts Neues über mich behalten.`,
    waiting: 'Gefunden, und nicht behalten, solange niemand Ja sagt', found: (at, from) => `Gefunden am ${at} ${from}.`, says: 'Im Fall steht',
  },
}

/** `entries` in the order in which they shall stand below the heading of their agent. `timeZone`: of the area. */
export function ownAsMarkdown(entries: readonly OwnFileEntry[], proposals: readonly OwnFileProposal[], { language, timeZone, objectedAt = null }: { language: ExportLanguage; timeZone: string; /** Since when they want nothing more remembered. */ objectedAt?: Date | null }): string {
  const words = WORDS[language]
  const format = new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-GB', { timeZone, dateStyle: 'long', timeStyle: 'short' })
  const from = ({ case: key, program }: Pick<OwnFileEntry, 'case' | 'program'>): string => (program ? words.byProgram(inLine(program.source)) : key === null ? words.byAgent : words.fromCase(inLine(key)))
  const origin = ({ at, by, ...rest }: Pick<OwnFileEntry, 'at' | 'case' | 'by' | 'program'>): string => words.written(format.format(at), by ? words.byPerson(inLine(by.name ?? by.id)) : from(rest))
  const agentOf = ({ agent, package: pack }: Pick<OwnFileEntry, 'agent' | 'package'>): string => (agent === '' ? words.programs : words.agent(inLine(agent), pack))
  const blocks = [`# ${words.title}`, entries.length === 0 ? words.none : words.count(entries.length), ...(objectedAt ? [words.objected(format.format(objectedAt))] : [])]
  for (const [heading, group] of Map.groupBy(entries, (entry) => `${agentOf(entry)}\n${words.about(entry.about.field, entry.about.value === null ? words.hidden : inLine(entry.about.value))}`)) {
    const [agent = '', about = ''] = heading.split('\n')
    blocks.push(`## ${agent}`, about)
    for (const { text, until, isHeld, older, ...of } of group) {
      blocks.push(quoted(text), [origin(of), isHeld ? words.held : words.until(format.format(until))].join(' '))
      for (const before of older) blocks.push(`${words.before}:`, quoted(before.text), origin(before))
    }
  }
  if (proposals.length > 0) {
    blocks.push(`## ${words.waiting}`)
    for (const { text, sentence, at, expiresAt, ...of } of proposals)
      blocks.push(quoted(text), [words.found(format.format(at), from(of)), ...(of.program ? [] : [`${agentOf(of)}.`]), words.until(format.format(expiresAt))].join(' '), ...(sentence === null ? [] : [`${words.says}:`, quoted(sentence)]))
  }
  return `${blocks.join('\n\n')}\n`
}

const quoted = (text: string): string => quotedText(text, { isTyped: true })
