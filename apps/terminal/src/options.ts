/** What is written after `nexgile cloud` and `nexgile data`, which have options of their own. */
import { near, UsageError } from './args'

export interface Option<T> {
  names: string[]
  /** What stands for the value; without it the option is a yes */
  value?: string
  help: string
  set(args: T, value: string): void
}

/** The words, and the options that stood between them, which are written into `args`. `behind`: so many words stood behind `--`. */
export function readOptions<T, F extends Option<T>>(argv: readonly string[], options: readonly F[], args: T, command: string): { words: string[]; used: F[]; behind: number } {
  const words: string[] = []
  const used: F[] = []
  let isWords = false
  let before = 0
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i]!
    if (isWords || !word.startsWith('-') || word === '-') { words.push(word); continue }
    if (word === '--') { isWords = true; before = words.length; continue }
    const [name = '', joined] = word.startsWith('--') && word.includes('=') ? [word.slice(0, word.indexOf('=')), word.slice(word.indexOf('=') + 1)] : [word]
    const option = options.find((one) => one.names.includes(name))
    if (!option) {
      const close = near(name, options.flatMap((one) => one.names))
      throw new UsageError(`${command} has no option ${name}.${close ? ` Did you mean ${close}?` : ''} ${command} --help shows them all.`)
    }
    used.push(option)
    if (!option.value) {
      if (joined !== undefined) throw new UsageError(`${name} takes no value.`)
      option.set(args, '')
      continue
    }
    const value = joined ?? argv[++i]
    if (value === undefined || value === '') throw new UsageError(`${name} needs a value: ${name} <${option.value}>.`)
    option.set(args, value)
  }
  return { words, used, behind: before > 0 ? words.length - before : 0 }
}

const nameOf = ({ names, value }: Pick<Option<never>, 'names' | 'value'>): string => `${names.join(', ')}${value ? ` <${value}>` : ''}`
/** A row for each option, the words under each other. `all`: those that stand on the same page. */
export function optionRows<T>(options: readonly Option<T>[], all: readonly Option<T>[] = options): string[] {
  const left = Math.max(...all.map((one) => nameOf(one).length)) + 2
  return options.map((one) => `  ${nameOf(one).padEnd(left)}${one.help}`)
}
