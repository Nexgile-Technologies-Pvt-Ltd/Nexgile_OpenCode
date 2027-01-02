/**
 * ACR-6 (docs/cloud/data-questions.md, "No number of the agent's own"): in a chat of the mode Data with a company map, a sentence of the agent is shown only when each number in it was given to the chat:
 * by a source, by the person or by the platform. What an agent made up, added up in its head or took from a row that tells it what to say is left out, and the person reads that something was.
 *
 * It stands in front of everything that keeps or sends the words of an agent (`process-event.ts`), so a number that was left out is on no screen, in no file of the chat and in no answer that goes to
 * another place. What was given is read from what the app itself wrote down: the messages of the chat and the kept questions that it signed (`own-answers.ts`), so a chat goes on after a restart and in
 * a branch. What a command or a script of the agent prints was given by nobody: an agent can let it print any number.
 */
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { AgentEvent, Message } from '@nexgile/core/types'
import { parseMcpToolName } from '@nexgile/shared/agent/tool-categories'
import { ANSWER_BLOCK, type AnswerCard, type AnswerSource, isNumberText, shortId } from '@nexgile/shared/databases'
import { GivenNumbers } from '@nexgile/shared/databases/given-numbers'
import { isTextWrittenDown, isWrittenDown } from '@nexgile/shared/databases/model-words'
import { leftOutInEnglish } from '@nexgile/shared/databases/left-out-words'
import { isCompanyMapOffered } from '@nexgile/shared/databases/offered'
import { type BlockIs, type LeftOut, OnlyGiven, onlyGiven } from '@nexgile/shared/databases/only-given'
import { i18n } from '@nexgile/shared/i18n/instance'
import { getPersistedUiLanguage } from '@nexgile/shared/config'
import { isSourceTool } from '@nexgile/shared/message-rules'
import { DATA_MODE_SLUG, normalizeSessionModeSlug } from '@nexgile/shared/modes'
import { getSessionAttachmentsPath, getSessionDataPath } from '@nexgile/shared/sessions'
import { whoWrote } from '../own-answers'
import type { ManagedSession } from './managed-session'

/** A question of this chat as it is kept beside it. `file`: what its file with all rows holds. `said`: what the platform said about them. `work`: how long it took, and how much was read. */
export interface GivenQuestion extends AnswerSource {
  file?: string | null
  said?: readonly string[]
  work?: string
  isTooMuch?: boolean
}
interface Watch {
  given: GivenNumbers
  /** Messages and questions whose numbers are in it. */
  fed: Set<string>
  /** Statements that ran, without comments and room. */
  ran: Set<string>
  /** The words that still come, by the message that they belong to. */
  words: Map<string, OnlyGiven>
  /** Since the agent was told the last time. */
  left: LeftOut
}
const watching = new WeakMap<ManagedSession, Watch>()
function watchOf(managed: ManagedSession): Watch {
  let watch = watching.get(managed)
  if (!watch) watching.set(managed, watch = { given: new GivenNumbers(), fed: new Set(), ran: new Set(), words: new Map(), left: { count: 0, numbers: [] } })
  return watch
}
/** Whether only what was given is shown here. */
export const isWatched = ({ modeSlug }: Pick<ManagedSession, 'modeSlug'>): boolean => isCompanyMapOffered() && normalizeSessionModeSlug(modeSlug) === DATA_MODE_SLUG

// ── what was given ──────────────────────────────────────────────────────────

/** The folders of files that the app kept for this chat: its own, and that of the chat from which it branched off. */
const foldersOf = (managed: ManagedSession): string[] => [getSessionDataPath(managed.workspace.rootPath, managed.id), ...(managed.branchFromSessionPath ? [join(managed.branchFromSessionPath, 'data')] : [])]
const bareStatement = (sql: string): string => sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ').replace(/[\s;]+$/, '').trim().toLowerCase()
const commentsOf = (sql: string): string => (sql.match(/--[^\n]*|\/\*[\s\S]*?\*\//g) ?? []).join('\n')
export const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex')

/** Which values of a column the statement wrote down itself instead of reading or counting them. */
function madeBy(statement: string, column: string): (value: string) => boolean {
  const all = isWrittenDown(statement, null, column)
  const numbers = new Set((statement.replace(/(?<=\d)_(?=\d)/g, '').match(/\d+(?:\.\d+)?/g) ?? []).map(Number))
  const known = new Map<string, boolean>()
  return (value) => {
    if (all) return true
    let isMade = known.get(value)
    if (isMade === undefined) known.set(value, isMade = isNumberText(value) ? numbers.has(Math.abs(Number(value))) && isWrittenDown(statement, value, column) : /\d/.test(value) && isTextWrittenDown(statement, value))
    return isMade
  }
}
function addQuestion({ given, ran }: Watch, { id, statement, at: askedAt, rows, said, work }: GivenQuestion, all: AnswerSource['rows']['rows'] = rows.rows): void {
  ran.add(bareStatement(statement))
  // when it was asked is a time, and what it is called is a name
  given.statement(statement).name(`${askedAt} ${id} ${shortId(id)}`).workSaid(work ?? '')
  const made = rows.columns.map(({ name }) => madeBy(statement, name))
  given.number(all.length)
  for (const [at, { name }] of rows.columns.entries()) {
    given.name(name)
    given.rows(all.map((row) => [row[at] ?? null]), made[at])
  }
  const own = new GivenNumbers().text(statement)
  for (const text of said ?? [...(rows.notes ?? []), ...(rows.differs ?? [])]) given.text(text, own)
}

/** An answer came: for this chat, and for each that waits for what this one finds out. */
export function rowsCame(managed: ManagedSession, question: GivenQuestion, all: AnswerSource['rows']['rows'], of: (sessionId: string) => ManagedSession | undefined): void {
  if (!isCompanyMapOffered()) return
  const seen = new Set<ManagedSession>()
  for (let chat: ManagedSession | undefined = managed; chat && !seen.has(chat); chat = chat.parentSessionId ? of(chat.parentSessionId) : undefined) {
    seen.add(chat)
    const watch = watchOf(chat)
    const id = `asked ${shortId(question.id)}`
    if (!watch.fed.has(id)) { watch.fed.add(id); addQuestion(watch, question, all) }
  }
}
/** What a card says out of its rows: also how much it changed, which the app worked out. */
export function cardCame(managed: ManagedSession, card: AnswerCard): void {
  if (!isCompanyMapOffered()) return
  const { given } = watchOf(managed)
  given.number(card.value).number(card.change?.percent).number(card.change?.value).number(card.check.value)
  for (const { values } of card.points?.series ?? []) for (const value of values) given.number(value)
}

/** Files that say which numbers a message of a tool stands for. Nobody but the app can write one that counts. */
async function keptIn(managed: ManagedSession, name: string, kind: 'asked' | 'card'): Promise<unknown> {
  for (const folder of foldersOf(managed)) {
    const what = await readFile(join(folder, name), 'utf8').then((text) => JSON.parse(text) as unknown).catch(() => null)
    if (what !== null && whoWrote(kind, what, () => managed.createdAt) !== 'unknown') return what
  }
  return null
}
/** All rows of a question, out of the file that a table shows: only as the app wrote it. */
function rowsIn(managed: ManagedSession, id: string, hash: string | null | undefined): Array<Array<string | null>> | null {
  for (const folder of hash ? foldersOf(managed) : []) {
    try {
      const text = readFileSync(join(folder, `database-${shortId(id)}.json`), 'utf8')
      if (hashOf(text) === hash) return (JSON.parse(text) as { rows: Array<Record<string, unknown>> }).rows.map((row) => Object.values(row).map((value) => (value === null ? null : String(value))))
    } catch {
      // not in this folder
    }
  }
  return null
}

/** The name of a tool without the server in front of it. */
const nameOf = (tool: string): string => (parseMcpToolName(tool)?.tool ?? tool).replace(/^session__/, '').toLowerCase()
const READS_FILE = new Set(['read', 'notebookread'])
const OF_OTHERS = new Set(['webfetch', 'websearch', 'web_fetch', 'web_search', 'readmcpresourcetool', 'source_read_resource', 'computer_read', 'database_estimate'])
/** What these say stands in tags, and the rest is how to work with it. */
const IN_TAGS = new Set(['database_list', 'database_describe', 'database_notes', 'company_map_search', 'company_map_read'])
const TAGGED = /<untrusted_[a-z_]+(?:\s[^>]*)?>([\s\S]*?)<\/untrusted_[a-z_]+>/g
const ANSWERED = /answered question ([0-9a-f]{12})\b/
const textsIn = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'object' && value !== null ? Object.values(value).map(textsIn).join('\n') : typeof value === 'number' ? String(value) : '')

/** A file that was there before this chat, or that the person gave to it. */
function isOfSomebodyElse(managed: ManagedSession, path: string): boolean {
  const full = isAbsolute(path) ? path : resolve(managed.workingDirectory ?? managed.workspace.rootPath, path)
  const isIn = (folder: string): boolean => { const way = relative(folder, full); return way !== '' && !way.startsWith('..') && !isAbsolute(way) }
  if (foldersOf(managed).some(isIn)) return false
  if (isIn(getSessionAttachmentsPath(managed.workspace.rootPath, managed.id))) return true
  try {
    return managed.createdAt !== undefined && statSync(full).mtimeMs < managed.createdAt
  } catch {
    return false
  }
}

async function addTool(managed: ManagedSession, watch: Watch, { toolName = '', toolInput, toolResult = '' }: Message): Promise<void> {
  const tool = nameOf(toolName)
  const { given } = watch
  // what the agent wrote into its call comes back in some answers
  const own = (): GivenNumbers => new GivenNumbers().text(textsIn(toolInput))
  if (tool === 'database_ask' || tool === 'data_ask') {
    const id = ANSWERED.exec(toolResult.slice(0, 2_000))?.[1]
    if (id === undefined) { given.text(toolResult, own()); return }
    if (watch.fed.has(`asked ${id}`)) return
    const kept = (await keptIn(managed, `asked-${id}.json`, 'asked')) as GivenQuestion | null
    if (kept) { watch.fed.add(`asked ${id}`); addQuestion(watch, kept, (kept.isTooMuch ? rowsIn(managed, kept.id, kept.file) : null) ?? kept.rows.rows) }
  } else if (tool === 'database_answer') {
    const name = /answer-[0-9a-f]{12}\.json/.exec(toolResult)?.[0]
    const card = name === undefined ? null : ((await keptIn(managed, name, 'card')) as AnswerCard | null)
    if (card) cardCame(managed, card)
  } else if (IN_TAGS.has(tool)) for (const [, inside] of toolResult.matchAll(TAGGED)) given.text(inside, own())
  else if (READS_FILE.has(tool)) { const path = toolInput?.file_path ?? toolInput?.path ?? toolInput?.notebook_path; if (typeof path === 'string' && isOfSomebodyElse(managed, path)) given.text(toolResult) }
  else if (tool === 'ask_followup_question') for (const [, said] of toolResult.matchAll(/<user_message>\n([\s\S]*?)\n<\/user_message>/g)) given.text(said)
  else if (tool === 'ask_questions' || tool === 'askuserquestion') {
    for (const [, said] of toolResult.matchAll(/"(?:[^"\\]|\\.)*"="((?:[^"\\]|\\.)*)"/g)) given.text(said)
    for (const [, said] of toolResult.matchAll(/<user_message>\n([\s\S]*?)\n<\/user_message>/g)) given.text(said)
  } else if (OF_OTHERS.has(tool) || isSourceTool(toolName)) given.text(toolResult, own())
}
/** What came into the chat since the last time. */
async function catchUp(managed: ManagedSession, watch: Watch): Promise<void> {
  watch.given.today(Date.now())
  for (const message of managed.messages) {
    if (watch.fed.has(message.id)) continue
    if (message.role === 'user') {
      watch.fed.add(message.id)
      // one that the app or another agent wrote is not what the person said
      if (!message.hidden && message.sender === undefined) watch.given.text(message.content)
      else if (message.shownAs) watch.given.text(message.shownAs)
    } else if (message.role === 'tool' && message.toolResult !== undefined && message.toolStatus !== 'executing') {
      watch.fed.add(message.id)
      await addTool(managed, watch, message)
    }
  }
}

// ── what is shown ───────────────────────────────────────────────────────────

const SQL = new Set(['sql', 'postgresql', 'postgres', 'mysql', 'tsql', 'bigquery', 'snowflake'])
/** Every file that a block shows, and the block without them. */
function withoutSources(value: unknown, sources: string[]): unknown {
  if (Array.isArray(value)) return value.map((one) => withoutSources(one, sources))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).flatMap(([key, one]) => (key === 'src' && typeof one === 'string' ? (sources.push(one), []) : [[key, withoutSources(one, sources)]])))
}
function isFileOfAnswer(managed: ManagedSession, path: string): boolean {
  const id = /^database-([0-9a-f]{12})\.json$/.exec(basename(path))?.[1]
  if (id === undefined || !foldersOf(managed).includes(dirname(path))) return isOfSomebodyElse(managed, path)
  try {
    const kept = JSON.parse(readFileSync(join(dirname(path), `asked-${id}.json`), 'utf8')) as GivenQuestion
    return whoWrote('asked', kept, () => managed.createdAt) === 'ours' && typeof kept.file === 'string' && hashOf(readFileSync(path, 'utf8')) === kept.file
  } catch {
    return false
  }
}
function isCardOfApp(managed: ManagedSession, path: unknown): boolean {
  if (typeof path !== 'string' || !/^answer-[0-9a-f]{12}\.json$/.test(basename(path)) || !foldersOf(managed).includes(dirname(path))) return false
  try {
    return whoWrote('card', JSON.parse(readFileSync(path, 'utf8')), () => managed.createdAt) !== 'unknown'
  } catch {
    return false
  }
}
function blockIs(managed: ManagedSession, { ran }: Watch, language: string, body: string): BlockIs {
  if (SQL.has(language)) return ran.has(bareStatement(body)) ? { check: commentsOf(body) } : 'checked'
  let what: unknown
  try {
    what = JSON.parse(body)
  } catch {
    return language === ANSWER_BLOCK ? 'left-out' : 'checked'
  }
  // the card is read from its file, and what else stands in the block is the agent's
  if (language === ANSWER_BLOCK) return typeof what === 'object' && what !== null && Object.keys(what).join() === 'src' && isCardOfApp(managed, (what as { src: unknown }).src) ? 'shown' : 'left-out'
  const sources: string[] = []
  const rest = withoutSources(what, sources)
  return sources.length === 0 ? 'checked' : sources.every((path) => isFileOfAnswer(managed, path)) ? { check: JSON.stringify(rest) } : 'left-out'
}

const MOST_NUMBERS = 12
function leftOut(watch: Watch, left: LeftOut): void {
  watch.left.count += left.count
  for (const number of left.numbers) if (watch.left.numbers.length < MOST_NUMBERS && !watch.left.numbers.includes(number)) watch.left.numbers.push(number)
}
/** What the person reads where something is missing. A workspace on a server says it in English, and the page in the language of whoever reads it (`withLeftOutIn`). */
function sentenceFor(count: number): string {
  const english = leftOutInEnglish(count)
  if (!i18n.isInitialized) return english
  const said = i18n.t('dataAnswer.leftOut', { count, lng: getPersistedUiLanguage() ?? 'en', defaultValue: english })
  return typeof said === 'string' && said ? said : english
}
const optionsOf = (managed: ManagedSession, watch: Watch) => ({ given: () => watch.given, block: (language: string, body: string) => blockIs(managed, watch, language, body) })

/** A whole text of the agent as it may be shown. */
export async function onlyGivenText(managed: ManagedSession, text: string): Promise<string> {
  if (!isWatched(managed)) return text
  const watch = watchOf(managed)
  await catchUp(managed, watch)
  const shown = onlyGiven(text, optionsOf(managed, watch))
  if (shown.left.count === 0) return text
  leftOut(watch, shown.left)
  return `${shown.text.trimEnd()}\n\n_${sentenceFor(shown.left.count)}_`.trimStart()
}
/** An event of the agent without what nobody gave, before anything keeps it or hears of it. */
export async function onlyGivenEvent(managed: ManagedSession, event: AgentEvent): Promise<AgentEvent> {
  if (event.type !== 'text_delta' && event.type !== 'text_complete' && event.type !== 'text_discard' && event.type !== 'tool_start') return event
  if (!isWatched(managed)) return event
  const watch = watchOf(managed)
  if (event.type === 'tool_start') {
    // what the agent says it does now stands in the chat too
    if (!event.intent) return event
    await catchUp(managed, watch)
    return watch.given.notGiven(event.intent).length === 0 ? event : { ...event, intent: undefined }
  }
  const of = event.turnId ?? ''
  if (event.type === 'text_discard') { watch.words.delete(of); return event }
  if (event.type === 'text_complete') {
    watch.words.delete(of)
    return { ...event, text: await onlyGivenText(managed, event.text) }
  }
  let words = watch.words.get(of)
  if (!words) {
    await catchUp(managed, watch)
    watch.words.set(of, words = new OnlyGiven(optionsOf(managed, watch)))
  }
  return { ...event, text: words.push(event.text) }
}

/** Everything that was given to this chat until now. */
export async function givenTo(managed: ManagedSession): Promise<GivenNumbers> {
  const watch = watchOf(managed)
  await catchUp(managed, watch)
  return watch.given
}
/** The numbers in a text of the model for a card that nobody gave. */
export const notGivenIn = async (managed: ManagedSession, text: string): Promise<string[]> => (isCompanyMapOffered() ? (await givenTo(managed)).notGiven(text) : [])

/** For the agent, with its next message: what of its last one nobody saw. Null: nothing. */
export function leftOutNote(managed: ManagedSession): string | null {
  const watch = watching.get(managed)
  if (!watch || watch.left.count === 0) return null
  const { count, numbers } = watch.left
  watch.left = { count: 0, numbers: [] }
  return `<system-reminder>${count === 1 ? 'One sentence' : `${count} sentences`} of your last message ${count === 1 ? 'was' : 'were'} not shown to the person, because no answer of this chat gave ${numbers.length === 0 ? 'what stood there' : `these numbers: ${numbers.join(', ')}`}. Do not repeat them from memory. Where the person needs them, ask for them with data_ask and let the question work them out.</system-reminder>`
}
