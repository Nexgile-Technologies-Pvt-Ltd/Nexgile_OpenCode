/**
 * USE-1 (#2465): a word of the person's question that means several things in the company map is asked back once, with what each of them is (docs/cloud/data-questions.md, "With the company map").
 *
 * The program asks, and not the agent: which word it is, and what it can mean, comes from the platform, which looks in the map with the rights of the person the turn works for. So nobody is
 * offered something that they may not see, and a small model that takes the first meaning is stopped before it counts.
 *
 * - **When:** with the first `company_map_search` or `data_ask` after each message of the person. Calls beside it wait for the same answer.
 * - **Once:** what the person chose is kept at the platform for them, so the next chat does not ask. Their own words, or a question that nobody answered, are not kept; the same chat does not ask
 *   about that word again.
 * - **Whose:** in a chat of several people anybody may answer. It is kept only when the person answered for whom the turn works.
 * - **Where nobody watches** (an automation, a thread, a sub-task) nobody is asked: the agent reads beside the tables that the word is unclear, and says so.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isThreadSession } from '@nexgile/shared/agent'
import { type AgentMapWord, oneLine } from '@nexgile/shared/databases'
import { getSessionDataPath } from '@nexgile/shared/sessions'
import type { UserQuestion, UserQuestionAnswer } from '@nexgile/session-tools-core'
import { isBackgroundSubtask } from './delegation'
import { isAttendedSession, type ManagedSession } from './managed-session'
import { sessionLog } from './runtime'
import { mustNotLeadOut } from '@nexgile/shared/agent/project-files'

export type AskPerson = (question: Extract<UserQuestion, { kind: 'followup' }>) => Promise<UserQuestionAnswer>
/** `keep`: what the person chose. */
export type MapWordsAsk = { what: 'look'; personId: string; said: string } | { what: 'keep'; personId: string; word: string; means: string }
export interface MapWordsHost {
  /** Never throws. An older platform knows of no word. */
  words(ask: MapWordsAsk): Promise<{ several: readonly AgentMapWord[]; kept: boolean } | 'off' | 'unreachable'>
}

/** What came of it, for the agent. `names`: what is meant, by its name in a question; none when they wrote their own words. */
export interface Settled {
  text: string
  words: Array<{ means: string | null; others: string[] }>
}
/** `isJustNow`: what an agent wrote beside this call was written before the person answered. */
export type SettledFor = Settled & { isJustNow: boolean }
const NOTHING: Settled = { text: '', words: [] }
const SAID_MAX = 2_000

const looked = new WeakMap<ManagedSession, { message: string; came: Promise<Settled>; isOver: boolean }>()
/** The last message that a person sees as their own. */
export const lastSaid = ({ messages }: Pick<ManagedSession, 'messages'>) => messages.findLast(({ role, hidden }) => role === 'user' && !hidden)

const same = (word: string): string => word.normalize('NFKC').toLowerCase().trim()
const askedFile = (managed: ManagedSession): string => join(getSessionDataPath(managed.workspace.rootPath, managed.id), 'map-words.json')
async function askedBefore(managed: ManagedSession): Promise<string[]> {
  const read = await readFile(askedFile(managed), 'utf8').then((text) => JSON.parse(text) as unknown).catch(() => null)
  return Array.isArray(read) ? read.filter((word) => typeof word === 'string') : []
}
async function rememberAsked(managed: ManagedSession, words: readonly string[]): Promise<void> {
  await mkdir(getSessionDataPath(managed.workspace.rootPath, managed.id), { recursive: true }).catch(() => undefined)
  await (async () => { mustNotLeadOut(askedFile(managed)); await writeFile(askedFile(managed), JSON.stringify(words)) })().catch((error) => sessionLog.warn(`[databases] session ${managed.id}: which words were asked about was not kept: ${(error as { code?: string }).code ?? 'error'}`))
}

/** What the words of this message mean, asked back where nobody can tell. Never throws. */
export async function settleWords(host: MapWordsHost, managed: ManagedSession, personId: string, ask: AskPerson | undefined): Promise<SettledFor> {
  const message = lastSaid(managed)
  if (!ask || !message || !isAttendedSession(managed) || managed.parentSessionId || isThreadSession(managed.id) || isBackgroundSubtask(managed.id)) return { ...NOTHING, isJustNow: false }
  const before = looked.get(managed)
  if (before?.message === message.id) { const isJustNow = !before.isOver; return { ...(await before.came), isJustNow } }
  const now = { message: message.id, isOver: false, came: settle(host, managed, personId, message.content, ask).catch((error) => {
    sessionLog.warn(`[databases] session ${managed.id}: a word with several meanings was not asked about: ${error instanceof Error ? error.name : 'error'}`)
    return NOTHING
  }) }
  looked.set(managed, now)
  const settled = await now.came
  now.isOver = true
  return { ...settled, isJustNow: true }
}

async function settle(host: MapWordsHost, managed: ManagedSession, personId: string, content: string, ask: AskPerson): Promise<Settled> {
  const said = content.replace(/\s+/g, ' ').trim().slice(0, SAID_MAX)
  if (said === '') return NOTHING
  const found = await host.words({ what: 'look', personId, said })
  if (typeof found === 'string' || found.several.length === 0) return NOTHING
  const asked = await askedBefore(managed)
  const texts: string[] = []
  const words: Settled['words'] = []
  for (const { word, means } of found.several) {
    if (asked.includes(same(word))) continue
    const answers = answersFor(means)
    const answer = await ask({ kind: 'followup', question: `"${oneLine(word)}" means several things in the company map. Which one do you mean?`, word: oneLine(word), suggestions: answers.map(({ answer: text, title, about }) => ({ answer: text, title, ...(about !== null && { about }) })) })
    // the turn was stopped: nothing was asked, and the next message asks again
    if (answer.action === 'cancel') return NOTHING
    asked.push(same(word))
    await rememberAsked(managed, asked)
    if (answer.action !== 'answer' || !answer.text?.trim()) continue
    const chosen = answers.find(({ answer: text }) => text === answer.text)
    const others = answers.filter((one) => one !== chosen).map(({ name }) => name)
    words.push({ means: chosen?.name ?? null, others })
    if (!chosen) { texts.push(`- "${oneLine(word)}" can be ${means.map(({ name }) => oneLine(name)).join(' or ')}. Asked which one they mean, the person wrote: ${JSON.stringify(oneLine(answer.text).slice(0, 1_000))}`); continue }
    // a colleague answered: it holds for this question, and is nobody's choice
    const isKept = answer.by === personId && (await host.words({ what: 'keep', personId, word, means: chosen.key }).then((kept) => typeof kept === 'object' && kept.kept))
    texts.push(`- "${oneLine(word)}" is ${oneLine(chosen.name)} (${oneLine(chosen.title)})${isKept ? ', from now on in each chat of this person' : ''}, and not ${others.map(oneLine).join(' or ')}`)
  }
  return texts.length === 0 ? NOTHING : { text: `The person was asked just now what they mean, so do not ask them again:\n${texts.join('\n')}`, words }
}

/** What each of them is called on the question. Two of the same title are told apart by what the map says about them. */
function answersFor(means: AgentMapWord['means']): Array<AgentMapWord['means'][number] & { answer: string }> {
  const titles = means.map(({ title }) => same(title))
  const taken = new Set<string>()
  return means.map((one) => {
    const title = oneLine(one.title)
    const isAlone = titles.filter((other) => other === same(one.title)).length === 1
    let answer = isAlone ? title : `${title}: ${one.about ? oneLine(one.about) : one.name}`
    if (taken.has(answer)) answer = `${answer} (${one.name})`
    taken.add(answer)
    return { ...one, title, about: one.about === null ? null : oneLine(one.about), answer }
  })
}

/** `order.net_amount` is there when both of its words are. */
const has = (query: string, name: string): boolean => name.split('.').every((part) => new RegExp(`(?<!\\w)${part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'i').test(query))
/**
 * Whether the question of an agent is about something else than what the person said they mean. One that it wrote before they answered has to go by the answer; a later one may be about
 * something else altogether, and only never about another meaning of the word.
 */
export const isBeside = (query: string, { words, isJustNow }: SettledFor): boolean =>
  words.some(({ means, others }) => { const [isIt, isOther] = [means !== null && has(query, means), others.some((other) => has(query, other))]; return isJustNow ? !isIt || isOther : means !== null && !isIt && isOther })
