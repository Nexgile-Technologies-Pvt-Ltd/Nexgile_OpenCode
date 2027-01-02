/** What was written after `nexgile data`: a question, and the form of the answer. */
import { UsageError } from '../args'
import { optionRows, readOptions, type Option } from '../options'

export const FORMS = ['text', 'json', 'csv'] as const
export interface DataArgs {
  /** Empty: it comes through the pipe, or nobody asked anything */
  question: string
  form: (typeof FORMS)[number]
  /** With a semicolon between the cells and a comma in the numbers, as a spreadsheet in German opens it */
  isSemicolon: boolean
  /** Under the answer also what was asked */
  hasStatement: boolean
  org?: string
  isHelp: boolean
}

const formed = (form: 'json' | 'csv') => (args: DataArgs): void => {
  if (args.form !== 'text' && args.form !== form) throw new UsageError('--json and --csv are two forms of one answer: take one of them.')
  args.form = form
}
const OPTIONS: readonly Option<DataArgs>[] = [
  { names: ['--json'], help: 'The answer for a program: every digit, what counted, and the statement', set: formed('json') },
  { names: ['--csv'], help: 'Its lines as a file for a spreadsheet: nexgile data "…" --csv > turnover.csv', set: formed('csv') },
  { names: ['--semicolon'], help: 'With --csv: semicolons, and commas in the numbers, as Excel opens it in German and many other languages', set: (args) => { args.isSemicolon = true } },
  { names: ['--statement'], help: 'Under the answer also how it was asked, in both ways of counting', set: (args) => { args.hasStatement = true } },
  { names: ['--org'], value: 'name', help: 'The organisation, by its short name; NEXGILE_ORG does the same', set: (args, value) => { args.org = value } },
  { names: ['-h', '--help'], help: 'This page', set: (args) => { args.isHelp = true } },
]

export function parseDataArgs(argv: readonly string[]): DataArgs {
  const args: DataArgs = { question: '', form: 'text', isSemicolon: false, hasStatement: false, isHelp: false }
  const { words } = readOptions(argv, OPTIONS, args, 'nexgile data')
  if (args.isHelp) return args
  if (args.isSemicolon && args.form !== 'csv') throw new UsageError('--semicolon goes with --csv.')
  if (args.hasStatement && args.form === 'csv') throw new UsageError('A file of lines has no place for the statement: take --json, which always has it, or --statement alone.')
  return { ...args, question: words.join(' ').trim() }
}

export function dataHelp(): string {
  return [
    'nexgile data: a number out of the sources of your organisation, with the words of its company map.',
    '',
    'nexgile data "turnover of December by country"',
    'nexgile data "turnover of December by country" --csv > turnover.csv',
    '',
    ...optionRows(OPTIONS),
    '',
    'The question goes to Nexgile Cloud, which asks the sources with your rights. Nothing of the answer is written down on this computer, unless you save it.',
    '',
    'What it ends with: 0 answered · 2 wrong call · 3 no answer to this question, and the same one gets none again · 4 you may not ask this ·',
    '5 the source or the cloud does not answer now · 130 stopped',
    '',
    'Sign in once with nexgile login cloud. A build server uses a token instead: NEXGILE_TOKEN with NEXGILE_API, the address of the app. One that may only ask',
    'the numbers that were chosen for it understands the name of a number with a time and a split: nexgile data "turnover of 2026-12 by month".',
    'The guide: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/terminal/data.md',
  ].join('\n')
}
