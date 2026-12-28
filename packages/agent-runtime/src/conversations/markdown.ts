/** A conversation as a file that a person takes along. */
import { signOf } from '../agent-step/index.ts'
import type { TurnApproval } from '../store/index.ts'
import type { MessagePart, MessageView, WholeConversation } from './types.ts'

export const EXPORT_LANGUAGES = ['en', 'de'] as const
export type ExportLanguage = (typeof EXPORT_LANGUAGES)[number]

interface Words {
  you: string
  with: (agent: string, release: string) => string
  begun: (at: string) => string
  sources: string
  file: string
  version: string
  done: string
  approval: string
  decided: Record<TurnApproval['state'], string>
  noText: string
  noTitle: string
  newer: (version: string) => string
  deleted: (count: number) => string
  summary: (upTo: number) => string
  state: Record<'in_line' | 'works' | 'waits' | 'held' | 'stopped' | 'failed', string>
}

const WORDS: Record<ExportLanguage, Words> = {
  en: {
    you: 'You', with: (agent, release) => `Conversation with ${agent}, version ${release}.`, begun: (at) => `Begun on ${at}.`, sources: 'Sources', file: 'File', version: 'version', done: 'Done', approval: 'Approval',
    decided: { open: 'nobody has decided yet', given: 'agreed', used: 'agreed', refused: 'refused', over: 'nobody decided in time', withdrawn: 'not needed any more' },
    noText: '(This text cannot be read any more.)', noTitle: 'Conversation', newer: (version) => `(From here on, version ${version} answers.)`, deleted: (count) => (count === 1 ? '(The first message is deleted, because it is not kept for longer.)' : `(The first ${count} messages are deleted, because they are not kept for longer.)`),
    summary: (upTo) => `What the agent hears of the messages up to number ${upTo}`,
    state: { in_line: '(No answer yet.)', works: '(The answer is being made.)', waits: '(A person has to decide something first.)', held: '(The agent is stopped at the moment.)', stopped: '(This answer was stopped.)', failed: '(There is no answer.)' },
  },
  de: {
    you: 'Sie', with: (agent, release) => `Gespräch mit ${agent}, Version ${release}.`, begun: (at) => `Begonnen am ${at}.`, sources: 'Quellen', file: 'Datei', version: 'Version', done: 'Erledigt', approval: 'Freigabe',
    decided: { open: 'noch nicht entschieden', given: 'zugestimmt', used: 'zugestimmt', refused: 'abgelehnt', over: 'niemand hat rechtzeitig entschieden', withdrawn: 'nicht mehr nötig' },
    noText: '(Dieser Text kann nicht mehr gelesen werden.)', noTitle: 'Gespräch', newer: (version) => `(Ab hier antwortet Version ${version}.)`, deleted: (count) => (count === 1 ? '(Die erste Nachricht ist gelöscht, weil sie nicht länger aufbewahrt wird.)' : `(Die ersten ${count} Nachrichten sind gelöscht, weil sie nicht länger aufbewahrt werden.)`),
    summary: (upTo) => `Was der Agent von den Nachrichten bis Nummer ${upTo} erfährt`,
    state: { in_line: '(Noch keine Antwort.)', works: '(Die Antwort entsteht gerade.)', waits: '(Zuerst muss ein Mensch etwas entscheiden.)', held: '(Der Agent ist gerade angehalten.)', stopped: '(Diese Antwort wurde angehalten.)', failed: '(Es gibt keine Antwort.)' },
  },
}

/** The signs of sources become `[2]`, with a list below the answer. `timeZone`: of the area. */
export function conversationAsMarkdown({ conversation, deleted, messages, summary }: WholeConversation, { language, timeZone }: { language: ExportLanguage; timeZone: string }): string {
  const words = WORDS[language]
  const format = new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-GB', { timeZone, dateStyle: 'long', timeStyle: 'short' })
  const blocks = [`# ${oneLine(conversation.title ?? words.noTitle)}`, `${words.with(oneLine(conversation.agentTitle), conversation.release.version)} ${words.begun(format.format(conversation.createdAt))}`]
  if (summary) blocks.push(`## ${words.summary(summary.upTo)}`, summary.isReadable ? [summary.text, ...summary.values.map(({ turn, values }) => `- ${values.map(oneLine).join(', ')} (${turn})`)].filter((part) => part !== '').join('\n') : words.noText)
  if (deleted > 0) blocks.push(words.deleted(deleted))
  for (const message of messages) {
    blocks.push(`## ${message.role === 'person' ? words.you : oneLine(conversation.agentTitle)}, ${format.format(message.at)}`)
    if (message.role === 'agent') {
      if (message.isNewer) blocks.push(words.newer(message.release.version))
      const [actions, approvals] = [partsOf(message, 'tool').filter(({ tool, state }) => tool.kind === 'action' && state === 'done'), partsOf(message, 'approval')]
      for (const { title } of actions) blocks.push(`${words.done}: ${oneLine(title)}`)
      for (const { title, action, state } of approvals) blocks.push(`${words.approval}: ${oneLine(title ?? action ?? '')} (${words.decided[state]})`)
      if (message.state !== 'answered') blocks.push(words.state[message.state])
    }
    if (!message.isReadable) blocks.push(words.noText)
    const sources = partsOf(message, 'source')
    for (const { text } of partsOf(message, 'text')) blocks.push(sources.reduce((all, { number }) => all.replaceAll(signOf(number), `[${number}]`), text))
    const files = partsOf(message, 'file')
    if (files.length > 0) blocks.push(files.map(({ name }) => `${words.file}: ${oneLine(name)}`).join('\n\n'))
    if (sources.length > 0) {
      const lines = sources.map(({ number, title, document }) => `${number}. ${document ? `${link(title, document.address)}, ${words.version} ${oneLine(document.version)}` : oneLine(title)}`)
      blocks.push(`${words.sources}:\n\n${lines.join('\n')}`)
    }
  }
  return `${blocks.join('\n\n')}\n`
}

const partsOf = <K extends MessagePart['kind']>({ parts }: MessageView, kind: K): Array<Extract<MessagePart, { kind: K }>> => parts.filter((part): part is Extract<MessagePart, { kind: K }> => part.kind === kind)
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
/** Only an address of the web becomes a link. */
const link = (title: string, address: string): string => (/^https?:\/\/[^\s()<>]+$/.test(address) ? `[${oneLine(title).replace(/[[\]\\]/g, '\\$&')}](${address})` : oneLine(title))
