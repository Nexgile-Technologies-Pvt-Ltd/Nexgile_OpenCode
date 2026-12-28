/**
 * The page Connect (BTN-3) without React, so the tests read it directly: the lines and the text for an agent as this page copies them, the
 * settings that wait to be saved, what was heard from an application, the addresses that a person types, and the sentence of a refused call.
 */
import { attributesOf, elementLine, newestOf, scriptLine, type LineSettings } from '@nexgile/feedback-button/lines'
import { agentPrompt } from '@nexgile/feedback-button/prompt'
import released from '@nexgile/feedback-button/versions.json'
import { FEEDBACK_SENDER_LIMITS, isDevelopmentAddress, PLAIN_LOOK, senderAddress, type FeedbackSender, type FeedbackTest, type SenderAddressProblem, type SenderLook } from '@nexgile/platform-client'
import { relativeTime } from '../../../cloud/agents/relative-time'
import { formatDateTime, formatNumber } from '../../../format'
import { codeOf } from '../../../shell/errors'
import { feedbackProblem, refusedPath, type FeedbackProblem } from '../model'

export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** What is open on the page: a part of its address, so that a reload, a copied link and a second tab show the same. */
export const PARTS = ['settings', 'alarms', 'api', 'form', 'email'] as const
export type Part = (typeof PARTS)[number]

export interface ConnectPlace {
  /** The sender that is shown; null: the first one. */
  sender: string | null
  open: Part | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function placeOfSearch(search: string): ConnectPlace {
  const params = new URLSearchParams(search)
  const [sender, open] = [params.get('sender'), params.get('open')]
  return { sender: sender && UUID.test(sender) ? sender.toLowerCase() : null, open: (PARTS as readonly (string | null)[]).includes(open) ? (open as Part) : null }
}

export function searchOfPlace({ sender, open }: ConnectPlace): string {
  const params = new URLSearchParams()
  if (sender) params.set('sender', sender)
  if (open) params.set('open', open)
  const said = params.toString()
  return said ? `?${said}` : ''
}

/** A page that asks again this often is right within 10 seconds, also when an answer takes three. */
export const HEARD_REFRESH_MS = 5_000

// ── the lines and the text for an agent ────────────────────────────────────

export const RELEASE = newestOf(released)
/** What stands in the place of the key while there is none, or for somebody who may not see it. */
export const NO_KEY = 'nfb_…'

/** The two lines, each for itself: on the page the second one is what the settings change. */
export function linesFor(origin: string, key: string | null, look: SenderLook): readonly [script: string, element: string] {
  return [scriptLine({ origin, release: RELEASE }), elementLine({ form: key ?? NO_KEY, settings: look satisfies LineSettings })]
}

export const promptFor = (origin: string, projectName: string, sender: Pick<FeedbackSender, 'key' | 'name' | 'addresses' | 'look'>): string =>
  agentPrompt({ origin, release: RELEASE, form: sender.key ?? NO_KEY, settings: sender.look satisfies LineSettings, project: projectName, name: sender.name, addresses: sender.addresses })

/** What the live example's element is given besides the key: the settings as they stand in the line. */
export const exampleAttributes = (look: SenderLook): Array<[name: string, value: string]> => Object.entries(look).flatMap(([name, value]): Array<[string, string]> => (value ? [[name, value]] : []))
/** Two looks that make the same line. */
export const sameLook = (one: SenderLook, other: SenderLook): boolean => JSON.stringify(attributesOf(one)) === JSON.stringify(attributesOf(other))

// ── what was changed and is not saved yet ──────────────────────────────────

export interface Draft {
  name?: string
  addresses?: string[]
  look?: Partial<SenderLook>
  enabled?: boolean
}

export const isNothing = (draft: Draft): boolean => draft.name === undefined && draft.addresses === undefined && draft.enabled === undefined && Object.keys(draft.look ?? {}).length === 0

export function withDraft(draft: Draft, change: Draft): Draft {
  return { ...draft, ...change, ...(draft.look || change.look ? { look: { ...draft.look, ...change.look } } : {}) }
}

/** The sender as this person has it: what the server said, and over it what they changed since. */
export function senderWith(sender: FeedbackSender, draft: Draft | undefined): FeedbackSender {
  if (!draft) return sender
  const { look, ...rest } = draft
  return { ...sender, ...rest, look: { ...sender.look, ...look } }
}

/** What is left of `draft` after `sent` was saved: what was changed again meanwhile. */
export function draftAfter(draft: Draft, sent: Draft): Draft {
  const left: Draft = {}
  if (draft.name !== undefined && draft.name !== sent.name) left.name = draft.name
  if (draft.enabled !== undefined && draft.enabled !== sent.enabled) left.enabled = draft.enabled
  if (draft.addresses !== undefined && JSON.stringify(draft.addresses) !== JSON.stringify(sent.addresses)) left.addresses = draft.addresses
  const look = Object.fromEntries(Object.entries(draft.look ?? {}).filter(([name, value]) => sent.look?.[name as keyof SenderLook] !== value)) as Partial<SenderLook>
  if (Object.keys(look).length > 0) left.look = look
  return left
}

/** What can be sent of a draft now: a name that is empty waits until something stands there again. */
export function toSend(draft: Draft): Draft {
  const { name, ...rest } = draft
  return name !== undefined && name.trim() ? { ...rest, name: name.trim() } : rest
}

/** One line of words for the button, or null for its own. */
export const wordsOrNone = (typed: string): string | null => typed.replace(/[\s\u0000-\u001F\u007F]+/g, ' ').trim() || null

// ── the addresses ──────────────────────────────────────────────────────────

const ADDRESS_KEYS: Readonly<Record<SenderAddressProblem, string>> = {
  empty: 'specs.feedback.connect.address.empty',
  not_an_address: 'specs.feedback.connect.address.notAnAddress',
  not_https: 'specs.feedback.connect.address.notHttps',
  wildcard: 'specs.feedback.connect.address.wildcard',
  credentials: 'specs.feedback.connect.address.credentials',
  too_long: 'specs.feedback.connect.address.tooLong',
}

/** `typed` beside the addresses that are there: the new list, or why not. Somebody may paste several at once. */
export function withAddress(addresses: readonly string[], typed: string): { addresses: string[] } | { problem: Words } {
  const next = [...addresses]
  const parts = typed.split(/[\s,;]+/).filter(Boolean)
  for (const part of parts.length > 0 ? parts : ['']) {
    const read = senderAddress(part)
    if (!read.ok) return { problem: { key: ADDRESS_KEYS[read.problem], values: { address: part.slice(0, 200) } } }
    if (!next.includes(read.address)) next.push(read.address)
  }
  if (next.length > FEEDBACK_SENDER_LIMITS.addresses) return { problem: { key: 'specs.feedback.connect.address.tooMany', values: { max: FEEDBACK_SENDER_LIMITS.addresses } } }
  return { addresses: next }
}

/** `shop.example` of `https://shop.example`, as people say it. */
export const hostOf = (address: string): string => address.replace(/^https?:\/\//, '')
export { isDevelopmentAddress }

/** Whether a browser can find something with it; one that it cannot read would stop every picture. */
export function isSelector(list: string): boolean {
  try {
    document.createDocumentFragment().querySelector(list)
    return true
  } catch {
    return false
  }
}

const COLOR = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i
/** `#0F62FE`, `0f62fe` or `#06f` as the setting has it; null for anything else. */
export function colorOf(typed: string): string | null {
  const said = COLOR.exec(typed.trim())?.[1]?.toLowerCase()
  if (!said) return null
  return `#${said.length === 3 ? [...said].map((c) => c + c).join('') : said}`
}

// ── heard from ─────────────────────────────────────────────────────────────

export interface Heard {
  words: Words
  /** It came from somebody's own machine. */
  isDevelopment: boolean
}

/** `justNow`, "2 minutes ago", and for a day long ago the day itself. */
export function agoOf(iso: string, now: number, locale: string, justNow: string): string {
  return now - Date.parse(iso) < 45_000 ? justNow : (relativeTime(iso, now, locale) ?? formatDateTime(iso))
}

/** "First message 2 minutes ago, from shop.example", and from the second one on "Last message …". Null: nothing yet. */
export function heardFrom(sender: Pick<FeedbackSender, 'firstHeardAt' | 'lastHeardAt' | 'lastHeardFrom'>, now: number, locale: string, justNow: string): Heard | null {
  const { firstHeardAt, lastHeardAt, lastHeardFrom } = sender
  if (!lastHeardAt) return null
  const values = { when: agoOf(lastHeardAt, now, locale, justNow), from: lastHeardFrom ? hostOf(lastHeardFrom) : '' }
  const isFirst = firstHeardAt === lastHeardAt
  const key =
    lastHeardFrom === 'signed' ? (isFirst ? 'specs.feedback.connect.heard.firstSigned' : 'specs.feedback.connect.heard.lastSigned')
    : lastHeardFrom ? (isFirst ? 'specs.feedback.connect.heard.first' : 'specs.feedback.connect.heard.last')
    : isFirst ? 'specs.feedback.connect.heard.firstPlain'
    : 'specs.feedback.connect.heard.lastPlain'
  return { words: { key, values }, isDevelopment: lastHeardFrom !== null && isDevelopmentAddress(lastHeardFrom) }
}

/** "in 23 hours": when a test is nowhere any more. */
export function hoursLeft(test: Pick<FeedbackTest, 'goesAt'>, now: number): Words {
  const hours = Math.max(1, Math.round((Date.parse(test.goesAt) - now) / 3_600_000))
  return { key: 'specs.feedback.connect.test.goes', values: { count: hours, n: formatNumber(hours) } }
}

/** What a test said besides its words, in one line: where, on which device, which version and how many errors. */
export function aboutTest(test: Pick<FeedbackTest, 'metadata' | 'errors'>, t: (key: string, values?: Record<string, unknown>) => string): string[] {
  const says = (name: string): string | null => (test.metadata[name] === undefined ? null : String(test.metadata[name]))
  const [page, device, version] = [says('page'), says('device'), says('version')]
  return [
    ...(page ? [t('specs.feedback.desk.said.page', { page: page.replace(/^https?:\/\/[^/]+(?=\/)/, '') })] : []),
    ...(device ? [device] : []),
    ...(version ? [t('specs.feedback.desk.said.version', { version })] : []),
    ...(test.errors.length > 0 ? [t('specs.feedback.connect.test.errors', { count: test.errors.length, n: formatNumber(test.errors.length) })] : []),
  ]
}

// ── a refused call ─────────────────────────────────────────────────────────

const SENDER_FIELDS: Readonly<Record<string, string>> = {
  'body.name': 'specs.feedback.connect.problem.name',
  'body.addresses': 'specs.feedback.connect.problem.addresses',
  'body.look': 'specs.feedback.connect.problem.look',
}

/** The sentence of a refused change of a sender. */
export function senderProblem(error: unknown): FeedbackProblem {
  const code = codeOf(error)
  if (code === 'name_taken') return { key: 'specs.feedback.connect.problem.nameTaken' }
  if (code === 'limit_reached') return { key: 'specs.feedback.connect.problem.tooMany', values: { max: FEEDBACK_SENDER_LIMITS.perProject } }
  if (code === 'stale') return { key: 'specs.feedback.connect.problem.stale' }
  const field = code === 'validation_failed' ? Object.entries(SENDER_FIELDS).find(([path]) => refusedPath(error)?.startsWith(path)) : undefined
  if (field) return { key: field[1] }
  if (code === 'not_found') return { key: 'specs.feedback.connect.problem.gone', gone: true }
  return feedbackProblem(error)
}

/** A test that was not taken: the page's own call of the address that applications use. */
export function testProblem(error: unknown): FeedbackProblem {
  const code = codeOf(error)
  if (code === 'not_found') return { key: 'specs.feedback.connect.test.off' }
  if (code === 'rate_limited') return { key: 'specs.feedback.connect.test.tooMany' }
  return feedbackProblem(error)
}

export { PLAIN_LOOK }
