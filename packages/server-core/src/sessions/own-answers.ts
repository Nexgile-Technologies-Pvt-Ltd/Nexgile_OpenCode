/**
 * USE-1 (docs/cloud/data-questions.md, "A card that somebody else wrote"): which cards of an answer the app made. A card lies as a file in the folder of its chat, where a command of an agent can write
 * too. So that no card says "Checked number" of a number that a model made up, the app signs what it writes, with a key in its own settings folder that no command and no file tool of an agent in the
 * cloud can read (`cloud-path-guard.ts`, the sandbox of the commands). Whoever reads a card through the app gets what was signed as it is, and everything else without what only the app can know.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { resolveConfigDir } from '@nexgile/shared/config/paths'

interface Key {
  secret: string
  /** Since when the app signs here: its first start that could (`handlers/rpc/files.ts`). Chats of before have cards without a signature. */
  since: number
}
export const KEY_FILE = 'answer-key.json'
/** Where the folder cannot be written: signed until the next start. */
const unkept = new Map<string, Key>()

function readKey(file: string): Key | null {
  try {
    const { secret, since } = JSON.parse(readFileSync(file, 'utf8')) as Partial<Key>
    return typeof secret === 'string' && secret.length >= 32 && typeof since === 'number' ? { secret, since } : null
  } catch {
    return null
  }
}
/** The key of this workspace, read each time: a machine of a thread gets the one of the workspace when it starts (`threads/far/kit.ts`). */
export function keyIn(configDir: string = resolveConfigDir()): Key {
  const file = join(configDir, KEY_FILE)
  const known = readKey(file) ?? unkept.get(file)
  if (known) return known
  const made: Key = { secret: randomBytes(32).toString('base64url'), since: Date.now() }
  const half = `${file}.${randomBytes(6).toString('hex')}.part`
  try {
    mkdirSync(configDir, { recursive: true })
    writeFileSync(half, JSON.stringify(made), { mode: 0o600 })
    // two processes that begin at once end with the same key: a file that is there stays, unless it is no key
    if (existsSync(file)) renameSync(half, file)
    else {
      try {
        linkSync(half, file)
      } catch {
        // somebody else was first, or this disk has no links
        if (!existsSync(file)) renameSync(half, file)
      }
    }
  } catch {
    // no room, or a folder that cannot be written
  } finally {
    rmSync(half, { force: true })
  }
  const kept = readKey(file)
  if (!kept) unkept.set(file, made)
  return kept ?? made
}

/** What is signed: a card is no kept question, and the other way round. */
type Kind = 'card' | 'asked'
const signatureOf = (kind: Kind, what: object, configDir?: string): string => createHmac('sha256', keyIn(configDir).secret).update(`${kind}\n${JSON.stringify(what)}`).digest('base64url')

export const signed = <What extends object>(kind: Kind, what: What, configDir?: string): What & { signature: string } => ({ ...what, signature: signatureOf(kind, JSON.parse(JSON.stringify(what)) as object, configDir) })

/** `ours`: as the app wrote it. `older`: without a signature, in a chat that began before the app signed here. `unknown`: written by somebody else, changed, or from another workspace. */
export function whoWrote(kind: Kind, what: unknown, chatSince: () => number | undefined): 'ours' | 'older' | 'unknown' {
  if (typeof what === 'object' && what !== null) {
    const { signature, ...rest } = what as Record<string, unknown>
    if (typeof signature === 'string') {
      const [theirs, mine] = [Buffer.from(signature), Buffer.from(signatureOf(kind, rest))]
      // one that does not fit is no card of before, which had none
      return theirs.length === mine.length && timingSafeEqual(theirs, mine) ? 'ours' : 'unknown'
    }
  }
  const began = chatSince()
  return began !== undefined && began < keyIn().since ? 'older' : 'unknown'
}

const CARD = /^answer-[0-9a-f]{12}\.json$/
/** The chat in whose folder a card lies. Null: this path is no card. */
export const chatOfCard = (path: string): string | null => (CARD.test(basename(path)) && basename(dirname(path)) === 'data' ? basename(dirname(dirname(path))) : null)

/** What a card says and only the app can know: what of the company map counted, and that its number is an approved one. */
const ONLY_OURS = ['checkedNumber', 'counted', 'mapAt', 'older', 'signature', 'notOurs']
/** The text of a card for whoever shows it. */
export function cardAsRead(text: string, chatSince: () => number | undefined): string {
  let card: unknown
  try {
    card = JSON.parse(text)
  } catch {
    return text
  }
  const by = whoWrote('card', card, chatSince)
  if (by === 'ours' || typeof card !== 'object' || card === null || Array.isArray(card)) return text
  const rest = Object.fromEntries(Object.entries(card).filter(([key]) => !ONLY_OURS.includes(key)))
  if (by === 'older') return JSON.stringify(rest)
  // not even the question that it names was this one
  const { across: _, ...unchecked } = rest
  return JSON.stringify({ ...unchecked, notOurs: true })
}

// ── a chat that goes on at another place ─────────────────────────────────────

const ON_ITS_WAY = /^data\/(answer|asked)-[0-9a-f]{12}\.json$/
const kindAt = (path: string): Kind | null => { const [, name] = ON_ITS_WAY.exec(path) ?? []; return name === undefined ? null : name === 'answer' ? 'card' : 'asked' }
/**
 * A card or a kept question in the file with which its chat goes to another place (`chat-moves/chat.ts`), where the app signs with another key: without this signature, and only when this app can say that
 * it wrote it. Null: nobody can, and over there it will be one that somebody else wrote. `path`: from the folder of the chat.
 */
export function vouchedFor(path: string, text: string, chatSince: () => number | undefined): string | null {
  const kind = kindAt(path)
  if (kind === null) return null
  let what: unknown
  try {
    what = JSON.parse(text)
  } catch {
    return null
  }
  const by = whoWrote(kind, what, chatSince)
  if (by === 'unknown' || typeof what !== 'object' || what === null) return null
  const isLess = kind === 'card' && by === 'older'
  return JSON.stringify(Object.fromEntries(Object.entries(what).filter(([key]) => key !== 'signature' && !(isLess && ONLY_OURS.includes(key)))))
}
/** Where it arrives, the app there signs it as its own. */
export const takenOver = (path: string, text: string): string => JSON.stringify(signed(kindAt(path)!, JSON.parse(text) as object))
export const isCardOnItsWay = (path: string): boolean => kindAt(path) !== null
