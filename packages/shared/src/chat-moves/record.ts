/**
 * CLI-5: the record of a chat on its way to another computer. Paths of the computer it comes from become those of the one it
 * goes to, keys are left out, and what the model said stays as it was signed.
 *
 * Pure, without the file system: paths of Windows, macOS and Linux are only text here, whichever system reads them.
 */
import type { StoredMessage } from '@nexgile/core/types'
import { ARTIFACT_SECRET_RULES, PLACEHOLDER_PASSWORD, URL_USERINFO } from '../artifacts/secret-patterns.ts'
import type { MoveSystem } from './types.ts'

/** What stands where a key was. */
export const KEY_LEFT_OUT = '[key left out]'

/* ----------------------------------------------------------------------------------------------- paths --- */

export interface PathMove {
  /** An absolute folder where the chat comes from, and the one that takes its place. */
  from: string
  to: string
}

export interface PathMoves {
  moves: readonly PathMove[]
  /** The system the chat comes from, and the one it goes to. */
  from: MoveSystem
  to: MoveSystem
  /** The person's home folder there: `~/shop-demo` means a folder in it. */
  home?: string
}

const quoted = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/** One name of a path in every way it is written: as it is, in an address (`My%20Shop`), and with its accents in one sign or two. */
function nameForms(name: string): string {
  const forms = new Set([name, name.normalize('NFC'), name.normalize('NFD')])
  for (const form of [...forms]) forms.add(encodeURI(form))
  const written = [...forms].sort((a, b) => b.length - a.length).map(quoted)
  return written.length === 1 ? written[0]! : `(?:${written.join('|')})`
}

/** Before a path: not in the middle of a longer one (`/backup/Users/ana`), but behind a word or a quote. */
const BEFORE = '(?<![\\p{L}\\p{N}_.~%-])'
/** After a folder: `shop-demo` is not `shop-demo-old`, and `shop-demo.` ends a sentence. */
const AFTER = '(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])'

function patternOf(folder: string, system: MoveSystem, home: string | undefined): { source: string; rest: string } {
  if (system !== 'win32') {
    const names = folder.split('/').filter(Boolean)
    const whole = `\\/${names.map(nameForms).join('\\/')}`
    const at = home?.split('/').filter(Boolean) ?? []
    const inHome = at.length > 0 && names.length > at.length && at.every((name, i) => name === names[i])
    const short = inHome ? `|(?:~|\\$HOME|\\$\\{HOME\\})\\/${names.slice(at.length).map(nameForms).join('\\/')}` : ''
    return { source: `(?:${BEFORE}(?:${whole}${short}))${AFTER}`, rest: '' }
  }
  // Both signs, and a doubled backslash, as code and JSON write it
  const sign = '(?:\\\\{1,2}|\\/)'
  const share = /^[\\/]{2}[^\\/]/.test(folder)
  const names = folder.split(/[\\/]+/).filter(Boolean)
  const drive = !share && /^[a-z]:$/i.test(names[0] ?? '') ? names[0]![0]! : null
  const start = share
    ? '(?:\\\\{2,4}|\\/\\/)'
    : drive === null ? sign : `(?:(?:file:\\/\\/\\/)?${drive}:${sign}|(?:\\/mnt|\\/cygdrive)?\\/${drive}\\/)`
  const tail = (drive === null ? names : names.slice(1)).map(nameForms).join(sign)
  const at = home?.split(/[\\/]+/).filter(Boolean) ?? []
  const inHome = at.length > 0 && names.length > at.length && at.every((name, i) => name.toLowerCase() === names[i]!.toLowerCase())
  const short = inHome ? `|(?:~|%USERPROFILE%|\\$env:USERPROFILE|\\$HOME)${sign}${names.slice(at.length).map(nameForms).join(sign)}` : ''
  // What stands behind the folder is turned too: up to a space, a quote or a sign that no name of Windows holds
  return { source: `(?:${BEFORE}(?:${start}${tail}${short}))${AFTER}`, rest: `((?:${sign}[^\\s\\\\/:*?"<>|'\`(){}\\[\\],;]+)*${sign}?)` }
}

/**
 * Turns every mention of the folders that moved. The longest folder counts first, so a chat's own folder inside of a
 * repository is not taken for the repository.
 */
export function pathTurner({ moves, from, to, home }: PathMoves): (text: string) => string {
  const sorted = [...moves].filter(move => move.from.length > 1).sort((a, b) => b.from.length - a.from.length)
  if (sorted.length === 0) return text => text
  const patterns = sorted.map(move => patternOf(move.from, from, home))
  const all = new RegExp(patterns.map(({ source, rest }) => `(${source})${rest || '()'}`).join('|'), from === 'win32' ? 'giu' : 'gu')
  // A quick no for the many texts that name no path at all
  const last = sorted.map(move => move.from.split(/[\\/]+/).filter(Boolean).at(-1)!)
  const hints = [...new Set(last.flatMap(name => [name, name.normalize('NFC'), name.normalize('NFD'), encodeURI(name)]).map(name => (from === 'win32' ? name.toLowerCase() : name)))]
  return text => {
    const searched = from === 'win32' ? text.toLowerCase() : text
    if (!hints.some(hint => searched.includes(hint))) return text
    // A text that is one path and nothing else: names with spaces are part of it
    const only = from === 'win32' && text.length < 1_000 && !/[\n"'`<>|*?]/.test(text)
    return text.replace(all, (whole: string, ...groups: unknown[]) => {
      const n = sorted.findIndex((_, i) => groups[i * 2] !== undefined)
      const rest = String(groups[n * 2 + 1] ?? '')
      const isAddress = /^file:/i.test(whole)
      const target = isAddress ? `file://${to === 'win32' ? '/' : ''}${encodeURI(sorted[n]!.to.replaceAll('\\', '/'))}` : sorted[n]!.to
      const turned = to === 'win32' && !isAddress ? rest.replace(/[\\/]+/g, '\\') : rest.replace(/\\{1,2}/g, '/')
      const offset = groups[sorted.length * 2] as number
      if (only && offset === 0 && whole.length < text.length) return `\u0000${target}${turned}`
      return target + turned
    }).replace(/^\u0000([\s\S]*)$/, (_, path: string) => (to === 'win32' ? path : path.replace(/\\{1,2}/g, '/')))
  }
}

/* ------------------------------------------------------------------------------------------------ keys --- */

const KEY_RULES = ARTIFACT_SECRET_RULES.filter(rule => rule.id !== 'secret.private-key').map(rule => new RegExp(rule.pattern.source, `${rule.pattern.flags.replace('g', '')}g`))
const PRIVATE_KEY = ARTIFACT_SECRET_RULES.find(rule => rule.id === 'secret.private-key')!.pattern
/** From its first line to its last, or to the end of a text that was cut in between. */
const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g

/** Leaves the keys out of a text. A chat goes on without them; the words around them stay. */
export function withoutKeys(text: string): string {
  let clean = text
  if (clean.includes('PRIVATE KEY') && PRIVATE_KEY.test(clean)) clean = clean.replace(PRIVATE_KEY_BLOCK, KEY_LEFT_OUT)
  for (const rule of KEY_RULES) clean = clean.replace(rule, KEY_LEFT_OUT)
  if (clean.includes('://')) {
    clean = clean.replace(URL_USERINFO, (whole, password: string) => PLACEHOLDER_PASSWORD.test(password) ? whole : whole.replace(`:${password}@`, `:${KEY_LEFT_OUT}@`))
  }
  return clean
}

/* ---------------------------------------------------------------------------------------- the whole record --- */

/** Fields that hold no words: pictures, and what a model service signed or numbered. A changed sign makes them worthless. */
const NOT_WORDS = new Set(['data', 'signature', 'thinkingSignature', 'textSignature', 'thoughtSignature', 'encrypted_content', 'encryptedContent', 'id', 'toolCallId', 'tool_use_id', 'toolUseId', 'uuid', 'parentUuid', 'parentId', 'responseId', 'base64', 'thumbnailBase64'])

/** Applies `turn` to every text of a value, however deep, but not to what is no text for a reader. */
export function turnTexts<T>(value: T, turn: (text: string) => string): T {
  if (typeof value === 'string') return turn(value) as T
  if (Array.isArray(value)) return value.map(item => turnTexts(item, turn)) as T
  if (value === null || typeof value !== 'object') return value
  const next: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) next[key] = NOT_WORDS.has(key) && typeof item === 'string' ? item : turnTexts(item, turn)
  return next as T
}

export interface Turning {
  paths(text: string): string
  keys(text: string): string
}

/**
 * What the model thought is signed by its service: another word in it, and the service refuses the whole chat. So paths stay
 * there as they were, and where a key has to go, the sign goes with it (then it is only text for the model).
 */
function turnThinking(block: Record<string, unknown>, { keys }: Turning): Record<string, unknown> {
  const thinking = typeof block.thinking === 'string' ? block.thinking : ''
  const clean = keys(thinking)
  if (clean === thinking) return block
  const { thinkingSignature: _, signature: __, ...rest } = block
  return { ...rest, thinking: clean }
}

function turnEntry(value: unknown, turning: Turning): unknown {
  if (Array.isArray(value)) return value.map(item => turnEntry(item, turning))
  if (value === null || typeof value !== 'object') return typeof value === 'string' ? turning.paths(turning.keys(value)) : value
  const object = value as Record<string, unknown>
  if (object.type === 'thinking') return turnThinking(object, turning)
  if (object.type === 'redacted_thinking') return object
  const next: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(object)) next[key] = NOT_WORDS.has(key) && typeof item === 'string' ? item : turnEntry(item, turning)
  return next
}

/** The engine's own record of a chat, line by line. A line that is no JSON is the end of one that was cut off: it goes. */
export function turnEngineRecord(text: string, turning: Turning, change: (entry: Record<string, unknown>) => Record<string, unknown> = entry => entry): string {
  const lines: string[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let entry: unknown
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
    lines.push(JSON.stringify(change(turnEntry(entry, turning) as Record<string, unknown>)))
  }
  return lines.length ? `${lines.join('\n')}\n` : ''
}

/** The messages as the app shows them. */
export function turnMessages(messages: readonly StoredMessage[], turn: (text: string) => string): StoredMessage[] {
  return messages.map(message => turnTexts(message, turn))
}

/* ------------------------------------------------------------------------------ for an engine that has no record --- */

const NO_USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }

/**
 * The messages of a chat as the record that the Pi engine reads, for a chat that another engine led: with every step and
 * its result, so that the agent knows what it did. Empty when nobody said anything yet.
 */
export function engineRecordOf(messages: readonly StoredMessage[], { id, cwd, now }: { id: string; cwd: string; now: number }): string {
  const entries: Array<Record<string, unknown>> = []
  let parent: string | null = null
  const add = (message: Record<string, unknown>, at: number) => {
    const entry = (entries.length + 1).toString(16).padStart(8, '0')
    entries.push({ type: 'message', id: entry, parentId: parent, timestamp: new Date(at).toISOString(), message: { ...message, timestamp: at } })
    parent = entry
  }
  let said: Array<Record<string, unknown>> = []
  let results: Array<Record<string, unknown>> = []
  let at = messages[0]?.timestamp ?? now
  // One answer holds its words and its steps; then come the results of these steps, and only then the next answer
  const close = () => {
    if (said.length) {
      const calls = said.some(part => part.type === 'toolCall')
      add({ role: 'assistant', content: said, api: 'anthropic-messages', provider: 'moved', model: 'moved', usage: NO_USAGE, stopReason: calls ? 'toolUse' : 'stop' }, at)
    }
    for (const result of results) add(result, at)
    said = []
    results = []
  }
  for (const message of messages) {
    at = message.timestamp ?? at
    if (message.type === 'user' && !message.isQueued) {
      close()
      const files = (message.attachments ?? []).map(file => `[Attached: ${file.name}${file.storedPath ? ` at ${file.originalPath ?? file.storedPath}` : ''}]`)
      const text = [message.content, ...files].filter(Boolean).join('\n')
      if (text) add({ role: 'user', content: [{ type: 'text', text }] }, at)
    } else if (message.type === 'assistant' || message.type === 'plan') {
      if (!message.content.trim()) continue
      if (results.length) close()
      said.push({ type: 'text', text: message.content })
    } else if (message.type === 'tool' && message.toolName && !message.parentToolUseId) {
      if (results.length && said.every(part => part.type !== 'toolCall')) close()
      const call = `move${(entries.length + said.length + results.length).toString(36)}_${results.length}`
      said.push({ type: 'toolCall', id: call, name: message.toolName, arguments: message.toolInput ?? {} })
      results.push({ role: 'toolResult', toolCallId: call, toolName: message.toolName, content: [{ type: 'text', text: message.toolResult || '(no result)' }], isError: message.isError === true })
    }
  }
  close()
  if (entries.length === 0) return ''
  const header = { type: 'session', version: 3, id, timestamp: new Date(now).toISOString(), cwd }
  return `${[header, ...entries].map(entry => JSON.stringify(entry)).join('\n')}\n`
}
