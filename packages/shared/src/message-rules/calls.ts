/**
 * A call of a tool, under the rules for messages (CTL-13), before it runs.
 *
 * - A file that a rule names is not opened for a model, by whatever tool, unless somebody lets it through.
 * - A model has signs in the place of hidden values. Where it changes a file that has the value already, the value is put there. In a command, a search or a call of
 *   a source a sign would do something else than anybody wants, or nothing: such a call does not run, and the model hears why.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { toolTargetPaths } from '../agent/core/ignore-guard.ts'
import { answersWithFileText } from '../agent/secret-output.ts'
import { getToolCategories } from '../agent/tool-categories.ts'
import { askAboutText, type MessageRulesInForce, messageRulesOf, type RuleThatHolds, sayRules, whomToAsk } from './in-force.ts'
import { isSourceTool, textsOf, type ToolCall } from './results.ts'
import { signsOf } from './signs.ts'

export interface CallHere {
  /** The folder that its paths begin at. */
  cwd: string
  signal?: AbortSignal | undefined
}
type Input = Record<string, unknown>

const CHANGES_FILES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
const SEARCHES = new Set(['Grep', 'Glob', 'Find'])
/** Fields that hold a path, of any tool: `file_path`, `paths`, `attachments`. */
const PATHS = /^(?:(?:file|notebook|image|input|source|document)_?)?(?:paths?|files?|file_?names?|attachments?)$/i
/** What a tool is told beside its work. */
const SAID_BESIDE = new Set(['_intent', '_displayName', 'description'])
/** Of a larger file nothing is put back: the model hears that. */
const LARGEST_FILE = 20 * 1024 * 1024

const NOBODY_LOOKED = 'The rules of this organisation for what goes to a model could not be asked about this call, so it did not run. Try it once more.'

/** Why this call does not run, for the model; null: it may. What a rule only notes is written down, and what it asks about somebody is asked now. */
export async function callUnderRules(sessionId: string | null | undefined, call: ToolCall, here: CallHere): Promise<string | null> {
  const rules = messageRulesOf(sessionId)
  if (!rules || !sessionId) return null
  const input = call.input ?? {}
  try {
    return (call.tool === 'Write' ? null : await filesOf(rules, sessionId, call, here)) ?? (await signsBeforeCall(rules, call.tool, input, here.cwd))
  } catch {
    return NOBODY_LOOKED
  }
}

async function filesOf(rules: MessageRulesInForce, sessionId: string, { tool, id, input = {} }: ToolCall, { cwd, signal }: CallHere): Promise<string | null> {
  const held: { path: string; rule: RuleThatHolds & { asked: string } }[] = []
  for (const path of pathsIn(tool, input, cwd)) {
    const rule = await rules.file(sessionId, path, id)
    if (rule && rule.then !== 'note') held.push({ path, rule })
  }
  if (held.length === 0) return null
  const about = [...new Set(held.map(({ path }) => path))].join(', ').slice(0, 300)
  const no = held.filter(({ rule }) => rule.then !== 'ask').map(({ rule }) => rule)
  if (no.length > 0) return `${sayRules(no)} ${no.every(({ name }) => name === no[0]!.name) ? 'does' : 'do'} not let this file go to a model, so the call did not run: ${about}.${whomToAsk(rules.contact(sessionId))} Go on without it, or ask the person for what you need of it.`
  const asking = held.map(({ rule }) => rule)
  if (await askAboutText(sessionId, { rules: [...new Set(asking.map(({ name }) => name))], place: 'file', about }, signal)) {
    rules.letThrough(sessionId, id, asking.map(({ asked }) => asked))
    return null
  }
  return `${sayRules(asking)} asks a person before this file goes to a model, and nobody said yes, so the call did not run: ${about}. Go on without it.`
}

/** The files that a call opens, as a rule names them: from the folder of the work, and elsewhere whole. A link counts under both of its names. */
function pathsIn(tool: string, input: Input, cwd: string): string[] {
  const paths = new Set<string>()
  const add = (path: string, from: string) => {
    if (path.length > 4_000) return
    const whole = resolve(from, path.startsWith('~') ? path.replace(/^~/, homedir()) : path)
    paths.add(fromFolder(cwd, whole))
    try {
      paths.add(fromFolder(realpathSync(cwd), realpathSync(whole)))
    } catch {
      // there is no such file, or it is no path at all
    }
  }
  const known = toolTargetPaths(tool, input, cwd)
  for (const { path, cwd: from } of known) add(path, from)
  if (known.length === 0 && getToolCategories(tool)[0] !== 'shell') for (const path of pathFields(input)) add(path, cwd)
  return [...paths]
}
function fromFolder(folder: string, path: string): string {
  const inside = relative(folder, path)
  return inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside) ? path : inside
}
function pathFields(value: unknown, isPath = false): string[] {
  if (typeof value === 'string') return isPath && value.trim() !== '' && !value.includes('\n') ? [value] : []
  if (Array.isArray(value)) return value.flatMap((one) => pathFields(one, isPath))
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, one]) => pathFields(one, PATHS.test(key)))
}

async function signsBeforeCall(rules: MessageRulesInForce, tool: string, input: Input, cwd: string): Promise<string | null> {
  if (CHANGES_FILES.has(tool)) return leftInFile((await withValues(rules, tool, input, cwd)).left)
  const isSearch = SEARCHES.has(tool)
  const leaves = isSearch || isSourceTool(tool) || tool === 'run_tool_script' || tool.endsWith('__run_tool_script') || getToolCategories(tool).some((one) => one === 'shell' || one === 'web')
  if (!leaves) return null
  const signs = signsOf(textsOf(Object.fromEntries(Object.entries(input).filter(([key]) => !SAID_BESIDE.has(key) && !(isSearch && key === 'path')))).join('\n'))
  return signs.length === 0 ? null
    : `${standFor(signs)} a rule of this organisation keeps from models, so the call did not run: it would get the sign, not the value. Work with the file or the place that has the value, or tell the person what to run.`
}
const standFor = (signs: readonly string[]): string => `${signs.slice(0, 5).join(', ')} ${signs.length > 1 ? 'stand for values' : 'stands for a value'} that`
const leftInFile = (left: readonly string[]): string | null => (left.length === 0 ? null
  : `${standFor(left)} a rule of this organisation keeps from models, and this file does not have ${left.length > 1 ? 'them' : 'it'}, so nothing was written: the file would get the sign, not the value. Leave that part as it is, copy it with a command that does not name the value, or ask the person to write it.`)

/** The call as its tool gets it, with values in the place of signs where its file has them; or why it does not run after all. Null: nothing to change. */
export async function callWithValues(sessionId: string | null | undefined, tool: string, input: Input, cwd: string): Promise<{ input: Input } | { refusal: string } | null> {
  const rules = messageRulesOf(sessionId)
  if (!rules || !answersWithFileText(tool)) return null
  try {
    const { input: next, left } = await withValues(rules, tool, input, cwd)
    const refusal = CHANGES_FILES.has(tool) ? leftInFile(left) : null
    return refusal !== null ? { refusal } : next === input ? null : { input: next }
  } catch {
    return { refusal: NOBODY_LOOKED }
  }
}

/** `left`: the signs that no file here has a value for, and that do not stand in the file as they are. */
async function withValues(rules: MessageRulesInForce, tool: string, input: Input, cwd: string, above = ''): Promise<{ input: Input; left: string[] }> {
  const next: Input = { ...input }
  const left: string[] = []
  let [isChanged, path] = [false, above]
  for (const key of ['file_path', 'path', 'notebook_path']) {
    const given = input[key]
    if (typeof given !== 'string' || given === '') continue
    path = await pathWithValues(rules, given, cwd)
    if (path !== given) [next[key], isChanged] = [path, true]
    if (CHANGES_FILES.has(tool)) left.push(...signsOf(path))
  }
  if (!CHANGES_FILES.has(tool)) return { input: isChanged ? next : input, left }
  let holder: string | null = null
  const put = async (value: unknown): Promise<unknown> => {
    if (typeof value === 'string') {
      if (signsOf(value).length === 0) return value
      holder ??= textOfFile(path === '' ? '' : resolve(cwd, path))
      const now = await rules.putBack(value, holder)
      left.push(...signsOf(now).filter((sign) => !holder!.includes(sign)))
      return now
    }
    if (Array.isArray(value)) return Promise.all(value.map(put))
    if (value === null || typeof value !== 'object') return value
    // an edit of several files at once
    if (typeof (value as Input).file_path === 'string') {
      const one = await withValues(rules, tool, value as Input, cwd, path)
      left.push(...one.left)
      return one.input
    }
    return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, one]) => [key, await put(one)] as const)))
  }
  for (const [key, value] of Object.entries(input)) {
    if (SAID_BESIDE.has(key) || key === 'file_path' || key === 'path' || key === 'notebook_path' || signsOf(textsOf(value).join('\n')).length === 0) continue
    next[key] = await put(value)
    isChanged = true
  }
  return { input: isChanged ? next : input, left: [...new Set(left)] }
}

/** A path as it is on the disk: `mail/[email 1 kfzqt].eml` came from a list that a rule went through. */
async function pathWithValues(rules: MessageRulesInForce, path: string, cwd: string): Promise<string> {
  if (signsOf(path).length === 0 || existsSync(resolve(cwd, path))) return path
  const { root } = parse(path)
  let [done, isFound] = [root, false]
  for (const part of path.slice(root.length).split(sep === '/' ? '/' : /[\\/]/)) {
    let name = part
    if (signsOf(part).length > 0) {
      try {
        name = await rules.putBack(part, readdirSync(resolve(cwd, done === '' ? '.' : done)).join('\n'))
      } catch {
        // no such folder: the tool says so
      }
    }
    isFound ||= name !== part
    done = done === '' ? name : join(done, name)
  }
  // as it was given: on Windows `join` writes it with other slashes
  return isFound ? done : path
}

function textOfFile(path: string): string {
  try {
    return path !== '' && statSync(path).size <= LARGEST_FILE ? readFileSync(path, 'utf8') : ''
  } catch {
    return ''
  }
}
