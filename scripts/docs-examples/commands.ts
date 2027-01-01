/** Whether the commands of the guides can be typed as they stand there: the program, its command, its options, and the files of this repository that they name. */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { COMMANDS } from '../../packages/adk/src/cli/commands/index.ts'
import { ROOT, type Example } from './pages.ts'

const RUNTIME = join(ROOT, 'apps/agent-runtime/src/main.ts')
/** Folders of this repository. What stands below `.data` is made by a command. */
const OURS = /^(?:\.\/)?(?:apps|packages|infra|docs|scripts|sdks|tests)\/[\w./@-]+$/

const scriptsIn = (folder: string): Record<string, string> => {
  const file = join(ROOT, folder, 'package.json')
  return existsSync(file) ? ((JSON.parse(readFileSync(file, 'utf8')) as { scripts?: Record<string, string> }).scripts ?? {}) : {}
}

const texts = new Map<string, string>()
/** The source of a program with what it imports from beside it, three steps deep: where its options are read. */
function sourceOf(entry: string, depth = 3, seen = new Set<string>()): string {
  if (seen.has(entry) || !existsSync(entry)) return ''
  seen.add(entry)
  const text = texts.get(entry) ?? readFileSync(entry, 'utf8')
  texts.set(entry, text)
  return depth === 0 ? text : [text, ...[...text.matchAll(/(?:from|import\()\s*'(\.[^']+\.ts)'/g)].map(([, path]) => sourceOf(resolve(dirname(entry), path!), depth - 1, seen))].join('\n')
}

/** What stands behind "--" alone is for another program. */
const optionsOf = (words: readonly string[]): string[] => words.slice(0, words.includes('--') ? words.indexOf('--') : undefined).flatMap((word) => /^--([a-z][a-z0-9-]*)/.exec(word)?.[1] ?? [])
const wrongOptions = (entry: string, words: readonly string[]): string[] => {
  const text = sourceOf(entry)
  return optionsOf(words).filter((name) => !new RegExp(`--${name}\\b|['"]${name}['"]|\\b${name}: `).test(text)).map((name) => `there is no option --${name} in ${entry.slice(ROOT.length + 1)}`)
}

/** A command of `nexgile-agents`. */
function ofTheKit(words: readonly string[]): string[] {
  const [first = ''] = words
  if (first === '' || first.startsWith('-')) return []
  const command = COMMANDS.find(({ name }) => name === words.slice(0, 2).join(' ')) ?? COMMANDS.find(({ name }) => name === first)
  if (!command) return [`there is no command "${first}" of nexgile-agents`]
  return optionsOf(words).filter((name) => !['help', 'json'].includes(name) && !Object.hasOwn(command.options ?? {}, name)).map((name) => `there is no option --${name} of "${command.name}"`)
}

/** A command of the Runtime, such as `check`. */
function ofTheRuntime(words: readonly string[]): string[] {
  const name = words.find((word) => !word.startsWith('-'))
  const isThere = name === undefined || !/^[a-z]/.test(name) || new RegExp(`'${name}'|\\b${name}:`).test(sourceOf(RUNTIME, 0))
  // it takes each option of "map check" too, and hands them on
  const handedOn = name === 'check-map' ? Object.keys(COMMANDS.find((one) => one.name === 'map check')!.options ?? {}).map((option) => `--${option}`) : []
  return isThere ? wrongOptions(RUNTIME, words.filter((word) => !handedOn.includes(word))) : [`there is no command "${name}" of the Runtime`]
}

function ofBun(words: readonly string[], here: string): string[] {
  const isRun = words[0] === 'run'
  let [rest, folder] = [words.slice(isRun ? 1 : 0), here]
  if (rest[0] === '--cwd') [folder, rest] = [rest[1]!, rest.slice(2)]
  const [name, ...given] = rest
  if (name === undefined || (!isRun && name === 'install')) return []
  if (!isRun && name === 'test') return given.filter((path) => /\.ts$/.test(path) && ![folder, '.'].some((one) => existsSync(join(ROOT, one, path)))).map((path) => `there is no test ${path}`)
  if (/\.(?:ts|mjs|js)$/.test(name)) {
    const entry = [folder, '.'].map((one) => join(ROOT, one, name)).find(existsSync)
    // a program that whoever reads the guide has written, such as build.ts of their own project
    if (!entry) return OURS.test(name) ? [`there is no program ${name}`] : []
    return entry === RUNTIME ? ofTheRuntime(given) : entry.endsWith('adk/src/cli/main.ts') ? ofTheKit(given) : wrongOptions(entry, given)
  }
  const script = [folder, '.'].map((one) => ({ one, command: scriptsIn(one)[name] })).find(({ command }) => command !== undefined)
  if (!script) return [`there is no script "${name}" in ${folder}/package.json`]
  const entry = /(?:^|\s)((?:\.\.\/)*[\w./-]+\.ts)/.exec(script.command!)?.[1]
  return entry && !script.command!.includes('playwright') ? wrongOptions(join(ROOT, script.one, entry), given) : []
}

const wordsOf = (line: string): string[] => [...line.matchAll(/"(?:[^"\\]|\\.)*"|'[^']*'|[^\s"']+(?:"[^"]*")?/g)].map(([word]) => word)

/** What is wrong with the commands of a block. `cd` counts for those below it. */
export function wrongCommands({ text }: Pick<Example, 'text'>): string[] {
  let here = '.'
  return text.replaceAll(/\\\n\s*/g, ' ').split('\n').flatMap((line) => line.replace(/(?:^|\s)#\s.*$/, '').split(/\s*(?:&&|\|\||;|\|)\s*/)).flatMap((part) => {
    // variables before the command, and "$(" around it
    const bare = part.trim().replace(/^\$?\(/, '')
    const words = wordsOf((bare.includes('(') ? bare : bare.replace(/\)$/, '')).replace(/^(?:[A-Z_][A-Z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)+/, ''))
    const [program, ...rest] = words
    if (program === undefined) return []
    if (program === 'cd') {
      const to = (rest[0] ?? '').replaceAll('"', '')
      here = [join(here, to), to].find((one) => existsSync(join(ROOT, one))) ?? '?'
      return []
    }
    const files = words.map((word) => word.replaceAll(/["']/g, '').replace(/^\$PWD\//, '').split(':')[0]!)
      .filter((path) => OURS.test(path) && !path.includes('.data') && ![here, '.'].some((one) => existsSync(join(ROOT, one, path)))).map((path) => `there is no file ${path}`)
    // in a folder that only whoever reads the guide has, its scripts are theirs
    const own = program === 'nexgile-agents' ? ofTheKit(rest) : (program === 'bun' || program === 'node') && here !== '?' ? ofBun(rest, here) : []
    const at = words.findIndex((word) => /(?:^|\/)nexgile-agent-runtime$/.test(word))
    return [...files, ...own, ...(at < 0 ? [] : ofTheRuntime(words.slice(at + 1)))].map((why) => `${why}: ${part.trim().slice(0, 120)}`)
  })
}
