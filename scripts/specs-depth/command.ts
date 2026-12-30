/**
 * The commands of `bun run specs:depth` that count (MSR-3): `count`, `show` and `judge-check`, and the numbers as text for
 * a terminal. Guide: docs/test-scenarios/depth/numbers.md.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Counted, DepthNumber, Evidence } from './count.ts'
import { countRuns } from './count-runs.ts'
import { AGREE_AT_LEAST, judgeCheck, sayJudgeCheck } from './judge-check.ts'
import type { Judge } from './judge.ts'
import { JUDGE_MODEL, JUDGE_MODELS, modelJudge, type JudgeModel } from './model.ts'
import { readExport, readSheet, ShapeError, type AnswerSheet } from './shape.ts'
import { NUMBER_IDS, type NumberId } from './targets.ts'

/** The answer sheet of the made-up products (MSR-1) */
const ANSWERS = resolve(import.meta.dir, '..', '..', 'docs', 'test-scenarios', 'depth', 'answers.json')
/** US dollars that judging one night may cost, when nobody says otherwise */
const BUDGET_USD = 1.5

export const COUNT_HELP = `  count <folder> ...  counts the exports of one night and writes numbers.json into the first folder
      --out=<file>        writes the numbers there instead
      --sheet=<file>      another answer sheet than docs/test-scenarios/depth/answers.json
      --no-judge          only what rules can count; it needs no key
      --judge=<model>     ${JUDGE_MODELS.join(' or ')} (default ${JUDGE_MODEL})
      --budget=<dollars>  the most that judging may cost (default ${BUDGET_USD})
  show <file> <number>  the sentences that a number of a numbers.json was made of; --all also those that do not count
  judge-check         how often the judge (--judge=<model>) agrees with 40 judgements made by hand

  A number is one of ${NUMBER_IDS.reduce((text, id) => `${text}${text.length - text.lastIndexOf('\n') + id.length > 110 ? '\n  ' : ' '}${id},`, '').trim().replace(/,$/, '')}.
  The judge needs DEEPSEEK_API_KEY. Without it the numbers that need a judge say "not judged".`

export class UsageError extends Error {}

export interface Arguments {
  words: string[]
  options: Record<string, string>
}

const OPTIONS = ['out', 'sheet', 'judge', 'budget', 'no-judge', 'all']

/** The words and the `--name=value` options of a command; `known` are the options that it has. */
export function parseArguments(argv: readonly string[], known: readonly string[] = OPTIONS): Arguments {
  const words: string[] = []
  const options: Record<string, string> = {}
  for (const arg of argv) {
    const option = /^--([a-z-]+)(?:=(.+))?$/s.exec(arg)
    if (!option) words.push(arg)
    else if (!known.includes(option[1]!)) throw new UsageError(`unknown option ${arg}`)
    else options[option[1]!] = option[2] ?? ''
  }
  return { words, options }
}

function judgeOf(options: Record<string, string>, env: Readonly<Record<string, string | undefined>>): Judge | null {
  const model = options.judge || JUDGE_MODEL
  if (!(JUDGE_MODELS as readonly string[]).includes(model)) throw new UsageError(`--judge is ${JUDGE_MODELS.join(' or ')}`)
  return 'no-judge' in options || !env.DEEPSEEK_API_KEY ? null : modelJudge({ apiKey: env.DEEPSEEK_API_KEY, model: model as JudgeModel })
}

/** A value as a person reads it: `9.4`, `96 %`, `$7.80`, `52 min`. */
export function sayValue({ unit, value }: Pick<DepthNumber, 'unit' | 'value'>): string {
  if (value === null) return '-'
  if (unit === 'share') return `${(value * 100).toFixed(1).replace(/\.0$/, '')} %`
  if (unit === 'usd') return `$${value.toFixed(2)}`
  if (unit === 'minutes') return `${value.toFixed(0)} min`
  return unit === 'average' ? value.toFixed(1) : String(value)
}

const parted = (n: DepthNumber) => (n.of !== null && n.unit !== 'count' && n.value !== null ? `${n.n} of ${n.of}` : n.kinds && Object.keys(n.kinds).length > 0 ? Object.entries(n.kinds).map(([k, v]) => `${k} ${v}`).join(', ') : '')

const some = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`

/** The numbers as a table for a terminal. */
export function sayCounted(counted: Counted): string {
  const rows = NUMBER_IDS.map((id) => counted.numbers[id]).map((n) => ({
    cells: [n.title, sayValue(n), parted(n)] as const,
    rest: [n.target ? `target ${n.target.words}${n.target.met === null ? '' : n.target.met ? ': met' : ': NOT met'}` : '', n.why ?? ''].filter(Boolean).join('; '),
  }))
  const [a, b, c] = ([0, 1, 2] as const).map((i) => Math.max(...rows.map((r) => r.cells[i].length))) as [number, number, number]
  const { judge } = counted
  return [
    `Commit ${counted.commit}. ${counted.runs.map((r) => `${r.key}: ${some(r.pages, 'page')}, ${some(r.requirements, 'requirement')}, ${r.criteria} ${r.criteria === 1 ? 'criterion' : 'criteria'}`).join('. ')}.`,
    '',
    ...rows.map(({ cells, rest }) => `${cells[0].padEnd(a)}  ${cells[1].padStart(b)}  ${cells[2].padEnd(c)}  ${rest}`.trimEnd()),
    '',
    judge ? `Judged by ${judge.model}: ${some(judge.requests, 'question')}, ${judge.seconds.toFixed(0)} seconds, $${judge.usd.toFixed(3)}${judge.notJudged > 0 ? `, ${some(judge.notJudged, 'judgement')} thrown away` : ''}.` : 'No second model was asked.',
    ...(counted.orders.length > 0 ? [`${counted.orders.length} ${counted.orders.length === 1 ? 'sentence speaks to the judge and was' : 'sentences speak to the judge and were'} left out: ${counted.orders.map((o) => `"${o.words.slice(0, 60)}" (${o.pageName ?? o.id})`).join(', ')}`] : []),
  ].join('\n')
}

export function sayEvidence(number: DepthNumber, all = false): string {
  const line = (e: Evidence) => {
    const place = [e.pageName ?? '', e.line === undefined ? '' : `line ${e.line}`].filter(Boolean).join(', ')
    return [`${e.counts ? '+' : '-'} ${e.id ? `${e.id} ` : ''}${e.words}${place ? `  [${place}]` : ''}${e.why ? `  (${e.why})` : ''}`, ...(e.restsOn ? [`    ${e.restsOn.where}: "${e.restsOn.words}"`] : [])].join('\n')
  }
  // of a share the reader wants the sentences on both sides: "criteria with a source" without one are the work to do
  const shown = number.evidence.filter((e) => all || e.counts)
  return [`${number.title}: ${sayValue(number)}${number.why ? ` (${number.why})` : ''}`, number.meaning, '', ...shown.map(line), ...(shown.length < number.evidence.length ? ['', `${number.evidence.length - shown.length} that do not count: --all`] : [])].join('\n')
}

async function count({ words, options }: Arguments): Promise<number> {
  if (words.length === 0) throw new UsageError('name the folder of an export')
  const runs = words.map((folder) => readExport(resolve(folder)))
  const commits = new Set(runs.map((r) => r.commit))
  if (commits.size > 1) throw new UsageError(`these exports are of ${commits.size} commits (${[...commits].join(', ')}): count them one by one`)
  const switches = new Set(runs.map((r) => r.switches.toSorted().join(', ') || 'none'))
  if (switches.size > 1) throw new UsageError(`these exports were written with other switches on (${[...switches].join(' / ')}): count them one by one`)
  const budgetUsd = options.budget === undefined ? BUDGET_USD : Number(options.budget)
  if (!(budgetUsd > 0)) throw new UsageError('--budget is a number of dollars')
  const file = options.sheet ? resolve(options.sheet) : ANSWERS
  if (options.sheet && !existsSync(file)) throw new UsageError(`there is no file ${file}`)
  const sheet = (product: string): AnswerSheet | null => {
    if (!existsSync(file)) return null
    try {
      return readSheet(file, product)
    } catch (error) {
      // the usual sheet does not know the product of every export
      if (options.sheet || !(error instanceof ShapeError) || !error.message.includes('has no product')) throw error
      return null
    }
  }
  const counted = await countRuns(runs, { judge: judgeOf(options, process.env), sheet: (run) => sheet(run.product), budgetUsd })
  const out = options.out ? resolve(options.out) : join(resolve(words[0]!).replace(/[/\\]export\.json$/, ''), 'numbers.json')
  writeFileSync(out, `${JSON.stringify(counted, null, 2)}\n`)
  console.log(`${sayCounted(counted)}\n\nEvery number with its sentences: ${out}`)
  return 0
}

function show({ words: [file, id], options }: Arguments): number {
  if (!file || !existsSync(file)) throw new UsageError('name the numbers.json of a count')
  if (!id || !(NUMBER_IDS as string[]).includes(id)) throw new UsageError(`name a number: ${NUMBER_IDS.join(', ')}`)
  const { numbers } = JSON.parse(readFileSync(file, 'utf8')) as Counted
  console.log(sayEvidence(numbers[id as NumberId], 'all' in options))
  return 0
}

async function check({ options }: Arguments): Promise<number> {
  const judge = judgeOf(options, process.env)
  if (!judge) throw new UsageError('judge-check asks a real model: DEEPSEEK_API_KEY is not set')
  const result = await judgeCheck(judge)
  console.log(sayJudgeCheck(result))
  return result.agrees >= AGREE_AT_LEAST ? 0 : 1
}

/** The commands by their name. */
export const COUNT_COMMANDS: Readonly<Record<string, (args: Arguments) => number | Promise<number>>> = { count, show, 'judge-check': check }
