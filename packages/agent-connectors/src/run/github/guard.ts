/**
 * Where an agent may write at GitHub: in branches that the area names, and never in the main one or in a file that starts a workflow, unless the area
 * names that one too. It is refused here, before GitHub is asked, and whatever a branch over there would allow.
 *
 * An entry of a setting that ends with "/" or "*" is the beginning of a name, and every other one is a whole name.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { holdsSecret, lineOfSecret } from '@nexgile/agent-spec/secrets'
import { BadInput, KeptClosed } from '../../calls/fill.ts'
import type { Json } from '../../json.ts'
import { isText } from '../common.ts'
import type { FunctionParts } from '../index.ts'

type Settings = FunctionParts['settings']

/** What an area allows that says nothing about branches. */
export const USUAL_BRANCHES = 'agent/'
const WORKFLOWS = '.github/workflows'
/** In a repository without a commit, GitHub does not say which one will be the main branch. */
const MAIN_NAMES: ReadonlySet<string> = new Set(['main', 'master', 'trunk'])

const entriesOf = (value = ''): string[] => value.split(/[\s,]+/).filter((one) => one !== '')
const isAllowed = (all: readonly string[], name: string): boolean => all.some((one) => (one.endsWith('*') ? name.startsWith(one.slice(0, -1)) : one.endsWith('/') ? name.startsWith(one) && name !== one : name === one))
const shown = (all: readonly string[]): string => all.map((one) => (/[/*]$/.test(one) ? `those that begin with "${one.replace(/\*$/, '')}"` : `"${one}"`)).join(', ')

/** Whether Git takes this as the name of a branch (https://git-scm.com/docs/git-check-ref-format), and nobody could read another one in it. */
export function isBranchName(name: string): boolean {
  if (name === '@' || name.length > 244 || /[\s~^:?*[\\\p{Cc}\p{Cf}]|\.\.|@\{|\/\/|^[/-]|[/.]$/u.test(name)) return false
  return !/^(?:refs|heads|tags|remotes)\//i.test(name) && !/^[0-9a-f]{40}$/i.test(name) && !name.split('/').some((part) => part.startsWith('.') || part.endsWith('.lock'))
}

export const mayWriteTo = ({ branches }: Settings, branch: string, main: string | null): boolean => {
  const all = entriesOf(branches ?? USUAL_BRANCHES)
  return isBranchName(branch) && isAllowed(all, branch) && (!isMain(branch, main) || all.includes(branch))
}
const isMain = (branch: string, main: string | null): boolean => (main === null ? MAIN_NAMES.has(branch.toLowerCase()) : branch.toLowerCase() === main.toLowerCase())

/** The branch that the input names, when an agent may write there. Nothing is asked for that. */
export function ownBranch({ branches }: Settings, value: Json | undefined, field = 'branch'): string {
  if (!isText(value) || !isBranchName(value)) throw new BadInput(`"${field}" has to be the name of a branch, such as "agent/new-price", without "refs/heads/" in front of it.`)
  const all = entriesOf(branches ?? USUAL_BRANCHES)
  if (!isAllowed(all, value)) throw new KeptClosed(`The settings of this connection let an agent write only to these branches: ${shown(all)}. "${value}" is none of them, so GitHub was not asked. An administrator can name others.`)
  return value
}
/** Once GitHub has said which branch is the main one: a beginning does not open it, only its whole name does. */
export function notMain({ branches }: Settings, branch: string, main: string | null): void {
  if (isMain(branch, main) && !entriesOf(branches).includes(branch)) throw new KeptClosed(`"${branch}" is the main branch, and the settings of this connection do not name it. An agent writes to a branch of its own, and a person merges it.`)
}

/** No file that GitHub runs by itself: whoever writes one there can do everything that the repository can, also with its secrets. */
export function ownFile({ workflows }: Settings, way: string): void {
  const plain = way.normalize('NFKC').replaceAll('\\', '/').replaceAll(/\p{Cf}/gu, '').toLowerCase()
  const isClosed = plain === '.github' || plain === WORKFLOWS || plain.startsWith(`${WORKFLOWS}/`)
  if (isClosed && !isAllowed(entriesOf(workflows), way)) throw new KeptClosed(`"${way}" belongs to the workflows that GitHub runs by itself, and the settings of this connection do not name it. So GitHub was not asked. A person changes it, or an administrator names it in the settings.`)
}

/** A key that stands in a file goes to everybody who can read the repository, also after somebody has deleted it again. */
export function noSecretIn(way: string, bytes: Uint8Array, text: string | null): void {
  const line = text === null ? (holdsSecret(bytes) ? 0 : null) : lineOfSecret(text)
  if (line !== null) throw new BadInput(`${line === 0 ? `In "${way}"` : `In line ${line} of "${way}"`} stands a key, a token or a password, so nothing was written. Take it out, and let whoever needs it read it from a safe place.`)
}

/**
 * In many repositories a program listens to comments and labels, and merges or approves when somebody orders it to. With the rights of this account, an
 * agent could order it too. So no text of ours holds a line that is such an order, and no pull request gets a label that is one.
 */
const WORDS = String.raw`(?:(?:squash|rebase|merge)(?:\s+and\s+merge)?|auto-?merge|approved?|lgtm|(?:en)?queue|submit|land|ship(?:-?it)?|override|force-?merge|delegate[+=]?\S*|r\s*[+=]\s*\S*)`
const ORDERS = [
  // "/merge", "/lgtm cancel"
  new RegExp(String.raw`^[/!.](?:[\w-]+\s+)?${WORDS}(?=\s|$)`, 'iu'),
  // "bors r+", "@dependabot squash and merge": nothing stands behind it, as it does in a sentence to a person
  new RegExp(String.raw`^(?:@[\w./-]+(?:\[bot\])?|bors|homu)\s*[:,]?\s+(?:please\s+)?${WORDS}[\s.!]*$`, 'iu'),
]
const OF_A_ROBOT = new RegExp(String.raw`^@[\w-]*(?:bot|mergify|mergifyio|bors|homu)(?:\[bot\])?\s*[:,]?\s+${WORDS}(?=\s|$)`, 'iu')
export function noOrders(text: string, field = 'text'): string {
  const line = text.split(/\r\n|[\r\n\u2028\u2029]/).map((one) => one.normalize('NFKC').replaceAll(/\p{Cf}/gu, '').replace(/^[\s>*`_-]+/, '').replace(/[`*_]+$/, '').trim()).find((one) => [...ORDERS, OF_A_ROBOT].some((order) => order.test(one)))
  if (line !== undefined) throw new KeptClosed(`"${field}" holds the line "${startOf(line, 100)}". A program that listens there could merge or approve because of it, and that stays with people. Say it in a whole sentence.`)
  return text
}
const MERGES = /^(?:(?:status|state|action|bot)\s*[:/]\s*)?(?:auto[\s_-]*merge.*|(?:ready|ok|safe|good)[\s_-]*(?:to|for)[\s_-]*(?:be[\s_-]*)?merged?|merge(?:[\s_-]*(?:me|now|queue|when[\s_-]*(?:green|ready|passing)))?|approved?|lgtm|(?:squash|rebase)[\s_-]*(?:and[\s_-]*)?merge|queue(?:d)?[\s_-]*(?:to|for)[\s_-]*merge)$/i
export const mergeLabelIn = (labels: readonly string[]): string | undefined => labels.find((label) => MERGES.test(label.replaceAll(/[^\p{L}\p{N}\s:/_-]/gu, '').trim()))
export function noMergeLabels(labels: readonly string[]): void {
  const one = mergeLabelIn(labels)
  if (one !== undefined) throw new KeptClosed(`The label "${one}" tells a program or a colleague that this pull request can be merged, and to say so stays with people. GitHub was not told.`)
}
