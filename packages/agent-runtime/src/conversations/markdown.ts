/** A conversation as a file that a person takes along. */
import { SHOW_SHEET, signOf } from '../agent-step/index.ts'
import { leftOutIn, unsourcedIn, type UnsourcedWords, withWords } from '../claims/index.ts'
import type { ApprovalRowState, QuestionRowState } from '../store/index.ts'
import { sheetAsMarkdown } from './sheet-as-markdown.ts'
import type { MessagePart, MessageView, WholeConversation } from './types.ts'
import { inLine, inLink, quoted } from './words-of-others.ts'

export const EXPORT_LANGUAGES = ['en', 'de'] as const
export type ExportLanguage = (typeof EXPORT_LANGUAGES)[number]

interface Words {
  you: string
  with: (agent: string, release: string) => string
  begun: (at: string) => string
  sources: string
  file: string
  /** Of a file that is a picture of a model. */
  picture: string
  version: string
  done: string
  approval: string
  decided: Record<ApprovalRowState, string>
  question: string
  answered: Record<QuestionRowState, string>
  /** Behind the state: who it was. */
  by: (people: string) => string
  /** Above what came when the person had gone on talking. */
  goesOn: (message: number) => string
  noText: string
  noSource: UnsourcedWords
  /** Below an answer: what was asked and is not in it. */
  leftOut: (what: string) => string
  noTitle: string
  newer: (version: string) => string
  deleted: (count: number) => string
  summary: (upTo: number) => string
  before: Record<'thread' | 'elsewhere', string>
  /** What came there since the last message. */
  heard: string
  /** Of an answer that has put something beside the conversation, and above all of it at the end. */
  beside: string
  state: Record<'in_line' | 'works' | 'waits' | 'held' | 'stopped' | 'failed', string>
}

const WORDS: Record<ExportLanguage, Words> = {
  en: {
    you: 'You', with: (agent, release) => `Conversation with ${agent}, version ${release}.`, begun: (at) => `Begun on ${at}.`, sources: 'Sources', file: 'File', picture: 'Picture made by a model', version: 'version', done: 'Done', approval: 'Approval',
    decided: { open: 'nobody has decided yet', given: 'agreed', used: 'agreed', refused: 'refused', over: 'nobody decided in time', withdrawn: 'not needed any more' }, question: 'Question',
    answered: { open: 'nobody has answered yet', answered: 'answered', over: 'nobody answered in time', withdrawn: 'not needed any more' }, by: (people) => `by ${people}`, goesOn: (message) => `(This goes on from message ${message}, for which somebody had to decide something first.)`,
    beside: 'Beside the conversation',
    noText: '(This text cannot be read any more.)', noSource: { said: '(No source says this.)', did: '(Nothing shows that this was done.)', will: '(Nothing shows that this is going to happen.)' }, leftOut: (what) => `(This answer says nothing about: ${what})`, noTitle: 'Conversation', newer: (version) => `(From here on, version ${version} answers.)`, deleted: (count) => (count === 1 ? '(The first message is deleted, because it is not kept for longer.)' : `(The first ${count} messages are deleted, because they are not kept for longer.)`),
    summary: (upTo) => `What the agent hears of the messages up to number ${upTo}`, before: { thread: 'Others had written there before, and the agent has read it', elsewhere: 'This came to the conversation in another place, and the agent has read it' }, heard: 'This came to the conversation in another place since then',
    state: { in_line: '(No answer yet.)', works: '(The answer is being made.)', waits: '(A person has to decide something first.)', held: '(The agent is stopped at the moment.)', stopped: '(This answer was stopped.)', failed: '(There is no answer.)' },
  },
  de: {
    you: 'Sie', with: (agent, release) => `Gespräch mit ${agent}, Version ${release}.`, begun: (at) => `Begonnen am ${at}.`, sources: 'Quellen', file: 'Datei', picture: 'Von einem Modell erstelltes Bild', version: 'Version', done: 'Erledigt', approval: 'Freigabe',
    decided: { open: 'noch nicht entschieden', given: 'zugestimmt', used: 'zugestimmt', refused: 'abgelehnt', over: 'niemand hat rechtzeitig entschieden', withdrawn: 'nicht mehr nötig' }, question: 'Frage',
    answered: { open: 'noch nicht beantwortet', answered: 'beantwortet', over: 'niemand hat rechtzeitig geantwortet', withdrawn: 'nicht mehr nötig' }, by: (people) => `von ${people}`, goesOn: (message) => `(Das gehört zur Nachricht ${message}, für die zuerst jemand etwas entscheiden musste.)`,
    beside: 'Neben dem Gespräch',
    noText: '(Dieser Text kann nicht mehr gelesen werden.)', noSource: { said: '(Das sagt keine Quelle.)', did: '(Nichts zeigt, dass das geschehen ist.)', will: '(Nichts zeigt, dass das geschehen wird.)' }, leftOut: (what) => `(Diese Antwort sagt nichts zu: ${what})`, noTitle: 'Gespräch', newer: (version) => `(Ab hier antwortet Version ${version}.)`, deleted: (count) => (count === 1 ? '(Die erste Nachricht ist gelöscht, weil sie nicht länger aufbewahrt wird.)' : `(Die ersten ${count} Nachrichten sind gelöscht, weil sie nicht länger aufbewahrt werden.)`),
    summary: (upTo) => `Was der Agent von den Nachrichten bis Nummer ${upTo} erfährt`, before: { thread: 'Andere hatten dort vorher geschrieben, und der Agent hat es gelesen', elsewhere: 'Das kam an einem anderen Ort zum Gespräch dazu, und der Agent hat es gelesen' }, heard: 'Das kam seither an einem anderen Ort zum Gespräch dazu',
    state: { in_line: '(Noch keine Antwort.)', works: '(Die Antwort entsteht gerade.)', waits: '(Zuerst muss ein Mensch etwas entscheiden.)', held: '(Der Agent ist gerade angehalten.)', stopped: '(Diese Antwort wurde angehalten.)', failed: '(Es gibt keine Antwort.)' },
  },
}

/** Each message is a quotation below its heading. The signs of sources become `[2]`, with a list below the answer. `timeZone`: of the area. */
export function conversationAsMarkdown({ conversation, deleted, messages, heard, summary, sheets }: WholeConversation, { language, timeZone }: { language: ExportLanguage; timeZone: string }): string {
  const words = WORDS[language]
  const format = new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-GB', { timeZone, dateStyle: 'long', timeStyle: 'short' })
  const blocks = [`# ${inLine(conversation.title ?? words.noTitle)}`, `${words.with(inLine(conversation.agentTitle), conversation.release.version)} ${words.begun(format.format(conversation.createdAt))}`]
  if (summary) blocks.push(`## ${words.summary(summary.upTo)}`, summary.isReadable ? [...(summary.text === '' ? [] : [quoted(summary.text)]), summary.values.map(({ turn, values }) => `- ${values.map(inLine).join(', ')} (${turn})`).join('\n')].filter((part) => part !== '').join('\n\n') : words.noText)
  if (deleted > 0) blocks.push(words.deleted(deleted))
  const saidByOthers = (what: string, others: WholeConversation['heard']): string => [`${what}:`, ...others.map(({ by, at, text }) => `> ${inLine(by)}, ${format.format(new Date(at))}: ${inLine(text)}`)].join('\n\n')
  const later = Map.groupBy(messages.flatMap((message) => piecesBehind(message, words)), ({ after }) => after)
  for (const message of messages) {
    const sources = partsOf(message, 'source')
    const heading = (at: Date): string => `## ${message.role === 'person' ? words.you : inLine(conversation.agentTitle)}, ${format.format(at)}`
    const textOf = (text: string, among: typeof sources): string => among.reduce((all, { number }) => all.replaceAll(signOf(number), `[${number}]`), text)
    const listOf = (among: typeof sources): string[] => {
      const lines = among.map(({ number, title, document }) => `- [${number}] ${document ? `${link(title, document.address)}, ${words.version} ${inLine(document.version)}` : inLine(title)}`)
      return lines.length === 0 ? [] : [`${words.sources}:\n\n${lines.join('\n')}`]
    }
    const asked = message.role === 'agent' ? [...partsOf(message, 'approval'), ...partsOf(message, 'question')] : []
    const isSplit = message.role === 'agent' && message.later.length > 0
    blocks.push(heading((isSplit && asked[0]?.at) || message.at))
    if (message.role === 'agent') {
      if (message.isNewer) blocks.push(words.newer(message.release.version))
      for (const { title, tool, state } of partsOf(message, 'tool')) if (tool.kind === 'action' && state === 'done') blocks.push(`${words.done}: ${inLine(title)}`)
      for (const one of asked) {
        const [what, title, state, people] =
          one.kind === 'approval' ? [words.approval, one.title ?? one.action, words.decided[one.state], one.decisions.map(({ person }) => person)] : [words.question, one.title, words.answered[one.state], one.answeredBy === null ? [] : [one.answeredBy]]
        blocks.push(`${what}${title === null ? '' : `: ${inLine(title)}`} (${[state, ...(people.length > 0 ? [words.by(people.map(inLine).join(', '))] : [])].join(' ')})`)
      }
      if (message.state !== 'answered') blocks.push(words.state[message.state])
    }
    if (!message.isReadable) blocks.push(words.noText)
    if (partsOf(message, 'text').length > 0) {
      const first = isSplit ? pieceOf(message, words, 0, message.later[0]!.from).trim() : pieceOf(message, words)
      if (first !== '') blocks.push(quoted(textOf(first, sources), { isTyped: message.role === 'person' }))
    }
    for (const { from, messages: others } of partsOf(message, 'before')) blocks.push(saidByOthers(words.before[from], others))
    const files = partsOf(message, 'file')
    if (files.length > 0) blocks.push(files.map(({ name, isDrawn }) => `${isDrawn ? words.picture : words.file}: ${inLine(name)}`).join('\n\n'))
    for (const { title, sheet } of besideIn(message)) blocks.push(`${words.beside}: ${title === null ? '' : `${inLine(title)}, `}${words.version} ${sheet.version}`)
    if (!isSplit) blocks.push(...listOf(sources))
    if (message.role === 'person') continue
    for (const piece of later.get(message.turn) ?? []) {
      const behind = partsOf(piece.message, 'source')
      blocks.push(heading(piece.message.at), words.goesOn(piece.message.turn), quoted(textOf(piece.text, behind)), ...(piece.isLast ? listOf(behind) : []))
    }
  }
  if (heard.length > 0) blocks.push(saidByOthers(words.heard, heard))
  // the newest version of each, whole. All versions are in the export as JSON
  const newest = [...new Map(sheets.map((one) => [one.sheet, one])).values()]
  if (newest.length > 0) blocks.push(`## ${words.beside}`, ...newest.flatMap((one) => sheetAsMarkdown(one, { language, moment: (at) => format.format(at), noText: words.noText })))
  return `${blocks.join('\n\n')}\n`
}

/** What came of an answer when the person had gone on talking: messages of their own, each behind the message `after`. */
function piecesBehind(message: MessageView, words: Behind): Array<{ after: number; message: Extract<MessageView, { role: 'agent' }>; text: string; isLast: boolean }> {
  if (message.role === 'person') return []
  const { later } = message
  return later.map(({ from, after }, index) => ({ after, message, text: pieceOf(message, words, from, later[index + 1]?.from).trim(), isLast: index === later.length - 1 }))
}

type Behind = Pick<Words, 'noSource' | 'leftOut'>
/** Of its text, with `noSource` behind each sentence of which the check has found no source, and at its end what was asked and is not in it. */
function pieceOf(message: MessageView, { noSource, leftOut }: Behind, from = 0, to?: number): string {
  const text = partsOf(message, 'text')[0]?.text ?? ''
  const end = to ?? text.length
  const open = to === undefined && text !== '' ? leftOutIn(partsOf(message, 'held')[0]) : []
  const marked = withWords(text.slice(from, end), unsourcedIn(text, partsOf(message, 'held')[0]).filter(({ at }) => at > from && at <= end).map((one) => ({ ...one, at: one.at - from })), noSource)
  return open.length === 0 ? marked : `${marked.trimEnd()}\n\n${leftOut(open.join('; '))}`
}

const partsOf = <K extends MessagePart['kind']>({ parts }: MessageView, kind: K): Array<Extract<MessagePart, { kind: K }>> => parts.filter((part): part is Extract<MessagePart, { kind: K }> => part.kind === kind)
/** The sheets that this answer has made, each in its last version. */
const besideIn = (message: MessageView): Array<{ title: string | null; sheet: { sheet: number; version: number } }> =>
  [...new Map(partsOf(message, 'tool').flatMap(({ tool, state, title, sheet }) => (tool.id === SHOW_SHEET && state === 'read' && sheet ? [[sheet.sheet, { title: title === SHOW_SHEET ? null : title, sheet }] as const] : []))).values()]
/** Only an address of the web becomes a link. */
const link = (title: string, address: string): string => (/^https?:\/\/[^\s()<>]+$/.test(address) ? `[${inLink(title)}](${address})` : inLine(title))
