/**
 * What can be read in a settings file and is hardly meant: a sign that nobody sees, a space at the end of a name, a variable that is not set,
 * quotation marks that became a part of a key, a role that is one letter away from one of the Runtime. Nothing of it stops the program, because
 * each of them can be right, and a file that worked yesterday has to work after an update. `check` says it, and the log at the start.
 *
 * No message holds a value.
 */
import { statSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { ROLES } from '@nexgile/agent-runtime/store'
import { nameOfSign, strangeIn } from '@nexgile/agent-spec/signs'
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml'
import type { SettingsProblem, SettingsSource } from './settings.ts'
import { nearest } from './settings-names.ts'

const MOST = 50
/** What people or other programs read as it stands. A space at its end can belong to it, as in `before: "Bearer "`. */
const AS_IT_STANDS = new Set(['about', 'before', 'body', 'ca', 'contains', 'description', 'or', 'pattern', 'says', 'value'])
/** Names that another system knows: a blank of another width makes a name of its own there. */
const OF_OTHERS = new Set(['group', 'groups', 'people'])

/** What slipped into a secret when somebody copied it. Null: nothing. */
export function slipIn(text: string): string | null {
  const [strange] = strangeIn(text)
  if (strange) return `has a sign in it that nobody sees (${nameOfSign(strange.sign)})`
  if (/^(["']).*\1$/s.test(text) && text.length > 1) return 'has quotation marks around it, and they are a part of it'
  if (/^<[^<>]*>$/.test(text)) return 'is still what stood in the example'
  // a private key has several lines
  if (!/[\r\n]/.test(text.trim()) && text !== text.trim()) return /[\r\n]$/.test(text) ? 'ends with a line break' : 'begins or ends with a space'
  return null
}

export interface Doubt extends SettingsProblem {
  /** The place of a secret at which there is nothing. */
  isMissing?: true
}

export function doubtsIn(text: string, { folder, env }: Pick<SettingsSource, 'folder' | 'env'>): Doubt[] {
  const lines = new LineCounter()
  const doc = parseDocument(text, { lineCounter: lines, prettyErrors: false })
  if (doc.errors.length > 0) return []
  const found: Doubt[] = []
  const add = (path: string[], node: { range?: readonly number[] | null }, message: string, more: { isMissing?: true } = {}): void =>
    void found.push({ field: path.join('.'), ...(node.range && { line: lines.linePos(node.range[0]!).line }), message, ...more })

  const word = (path: string[], node: { range?: readonly number[] | null }, value: string, isName: boolean): void => {
    // what a letter becomes when the file is in the letters of an old Windows
    if (value.includes('\ufffd')) return add(path, node, 'has a letter that cannot be read: save the file as UTF-8')
    const [strange] = strangeIn(value)
    if (strange) return add(path, node, `has a sign in it that nobody sees (${nameOfSign(strange.sign)}). Take it out: it came along when somebody copied this`)
    const names = path.filter((part) => !/^\d+$/.test(part))
    const isOfOthers = OF_OTHERS.has(names.at(-1)!)
    if (!isOfOthers && !isName && names.some((name) => AS_IT_STANDS.has(name))) return
    if (/[\r\n]/.test(value.trim())) return
    if (value !== value.trim()) return add(path, node, /[\r\n]$/.test(value) ? 'ends with a line break: write it on one line' : 'begins or ends with a space')
    if (/^(["'])(?:(?!\1).)+\1$/.test(value)) return add(path, node, 'has quotation marks inside its quotation marks, and they are a part of it')
    if (isOfOthers && /[^\P{Zs} ]/u.test(value)) add(path, node, 'has a space in it that is not the one of the keyboard')
  }

  /** `{ env: NAME }` or `{ file: path }`: whether something is there, and whether it is what somebody meant. */
  const place = (path: string[], node: { range?: readonly number[] | null }, given: Record<string, unknown>): void => {
    const [[kind, name] = []] = Object.entries(given)
    if (Object.keys(given).length !== 1 || typeof name !== 'string' || name === '') return
    if (kind === 'env' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      const value = env[name]
      const slip = value ? slipIn(value.replace(/\r?\n$/, '')) : null
      if (!value) add(path, node, `the variable ${JSON.stringify(name)} is not set in the environment`, { isMissing: true })
      else if (slip) add(path, node, `the variable ${JSON.stringify(name)} ${slip}`)
    }
    if (kind === 'file' && statSync(isAbsolute(name) ? name : resolve(folder, name), { throwIfNoEntry: false }) === undefined) add(path, node, `the file ${JSON.stringify(name)} is not there`, { isMissing: true })
  }

  const walk = (node: unknown, path: string[]): void => {
    if (isScalar(node)) {
      if (typeof node.value === 'string') word(path, node, node.value, false)
    } else if (isSeq(node)) node.items.forEach((item, at) => walk(item, [...path, String(at)]))
    else if (isMap(node)) {
      place(path, node, Object.fromEntries(node.items.map(({ key, value }) => [String(isScalar(key) ? key.value : key), isScalar(value) ? value.value : value])))
      for (const { key, value } of node.items) {
        if (!isScalar(key)) continue
        const name = String(key.value)
        if (typeof key.value === 'string') word([...path, name], key, name, true)
        if (path.length === 3 && path[0] === 'areas' && path[2] === 'roles' && !(ROLES as readonly string[]).includes(name)) {
          const meant = nearest(name, ROLES)
          if (meant !== null) add([...path, name], key, `is a role of its own, which only a package can ask for. If you mean the role of the Runtime, write ${JSON.stringify(meant)}`)
        }
        walk(value, [...path, name])
      }
    }
  }
  walk(doc.contents, [])
  return found.slice(0, MOST)
}
