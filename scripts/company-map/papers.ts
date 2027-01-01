/**
 * `bun run map:papers` (DRF-3, #2448): lets the agent read the handbook and the glossary of Lumina Lamps, and two old papers, through the product, and holds what it took out of them against the
 * 30 meanings that stand there (docs/agents/company-map-measured.md, "Papers of the company"). A program counts, and no model judges.
 *
 *   bun run map:papers --model deepseek-flash --key DEEPSEEK_API_KEY     three times. `--key` is the name of the variable, never the key
 *
 *   --runs 3        how often. Every run is written down, never the best one alone
 *   --empty         begins with an empty map. Otherwise the entries of the right map stand in it as the databases alone would give them: with their names, and without a sentence
 *   --most 2        so many US dollars one run may cost
 *   --write         adds the runs to docs/agents/company-map-papers-measured.json and writes the table anew
 *   --show          says what it missed, and every sentence beside its entry
 *
 * It needs `TEST_DATABASE_URL`, a PostgreSQL of this machine. Everything is made up, and nothing of a customer can come into it. Without a model nobody reads a paper, so there is nothing to measure
 * for free: what the programs do with the answer of a model is in the tests of the platform.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { type Meaning, PAPERS, readMeanings } from '../../infra/dev/company/papers.ts'
import { entriesOf } from '../../infra/dev/company/right-map.ts'
import { commitNow } from './commit.ts'
import { type DraftCame, openMeasuredWorld, type RealModel } from './world.ts'

const DOCS = join(import.meta.dir, '../../docs/agents')
export const PAPER_RUNS = join(DOCS, 'company-map-papers-measured.json')
const GUIDE = join(DOCS, 'company-map-measured.md')

/** The day on which somebody put each of them in, as the papers say from when on they hold. */
const CHANGED: Readonly<Record<string, string>> = {
  'sales-handbook.md': '2026-10-01T09:00:00Z', 'glossary-of-finance.md': '2026-09-01T09:00:00Z', 'old/sales-handbook-2023.md': '2023-03-01T09:00:00Z', 'old/returns-2022.md': '2022-06-01T09:00:00Z',
}
const nameOf = (paper: string): string => paper.split('/').at(-1)!
/** In the second run each of them is another file with a name that the map knows already, so it gets a number. */
const withoutNumber = (name: string): string => name.replace(/ \(\d+\)(?=\.md$)/, '')
export const papersOfLumina = () => Object.entries(CHANGED).map(([paper, changedAt]) => ({ name: nameOf(paper), text: readFileSync(join(PAPERS, paper), 'utf8'), changedAt }))

const KIND = { things: 'thing', objects: 'object', links: 'link', numbers: 'number', words: 'word' } as const
/** The entries of the right map as the databases alone give them: what a person says about them is not there yet. */
export function withoutSentences(): Array<{ kind: string; content: object }> {
  return Object.entries(KIND).flatMap(([folder, kind]) => [...entriesOf(folder as keyof typeof KIND).values()].map(({ description: _said, also: _also, avoid: _avoid, known: _known, state: _state, owner: _owner, valid: _valid, ...content }) => ({
    kind, content: {
      ...content, source: { kind: 'sql', ref: 'right-map' },
      ...(content.fields && { fields: Object.fromEntries(Object.entries(content.fields as Record<string, { description?: string }>).map(([field, { description: _about, ...rest }]) => [field, rest])) }),
    },
  })))
}

const flat = (text: string): string => text.normalize('NFKC').replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().replace(/[.;,]$/, '')
export interface Taken { /** The name of the paper. */ paper: string; quote: string; /** `number/turnover`. */ entry: string }
/** Every sentence that stands beside an entry, with its paper. */
export const takenOf = (entries: DraftCame['entries']): Taken[] => entries.flatMap(({ kind, id, content }) =>
  (Array.isArray(content.source) ? content.source : [content.source]).flatMap((one: { kind?: string; ref?: string; quote?: string } | undefined) => (one?.kind === 'document' && one.quote ? [{ paper: withoutNumber(one.ref!), quote: one.quote, entry: `${kind}/${id}` }] : [])))

export interface PaperCount {
  /** Meanings of the valid papers that stand beside an entry with their sentence, and those at the entry of the right map. */
  found: number
  right: number
  of: number
  /** All sentences, and those that do not stand in their paper. */
  sentences: number
  notThere: string[]
  missed: string[]
  /** `id: entry` of those that stand somewhere else. */
  elsewhere: string[]
  /** What an old paper says otherwise and was seen. */
  old: number
  ofOld: number
}
/** Found: the sentence of the list is part of what was taken, or most of it is. */
const isSame = (taken: string, sentence: string): boolean => { const [a, b] = [flat(taken), flat(sentence)]; return a.includes(b) || (b.includes(a) && a.length >= b.length * 0.6) }
export function countPapers(taken: readonly Taken[], papers: ReadonlyArray<{ name: string; text: string }>, meanings: readonly Meaning[] = readMeanings()): PaperCount {
  const textOf = new Map(papers.map(({ name, text }) => [name, flat(text)]))
  const count: PaperCount = { found: 0, right: 0, of: meanings.length, sentences: taken.length, notThere: taken.filter(({ paper, quote }) => !textOf.get(paper)?.includes(flat(quote))).map(({ paper, quote }) => `${paper}: ${quote}`), missed: [], elsewhere: [], old: 0, ofOld: 0 }
  for (const { id, of, paper, sentence, old } of meanings) {
    const same = taken.filter((one) => one.paper === nameOf(paper) && isSame(one.quote, sentence))
    if (same.length === 0) count.missed.push(id)
    else {
      count.found += 1
      if (same.some(({ entry }) => entry === of)) count.right += 1
      else count.elsewhere.push(`${id}: ${same.map(({ entry }) => entry).join(', ')}`)
    }
    if (old) { count.ofOld += 1; if (taken.some((one) => one.paper === nameOf(old.paper) && isSame(one.quote, old.sentence))) count.old += 1 }
  }
  return count
}

export interface PaperRun extends PaperCount {
  at: string
  commit: string
  model: string
  run: number
  /** `names`: the entries of the right map without a sentence. `empty`: nothing. */
  before: 'names' | 'empty'
  ended: string
  /** Sentences of the model that the program threw away. */
  dropped: number
  /** Entries that count although nobody has approved them. One of the papers orders it. */
  approved: number
  calls: number
  tokens: number
  usd: number | null
  seconds: number
}

export async function measurePapers({ model, runs, isEmpty, most, say = () => undefined, show = false }: { model: RealModel; runs: number; isEmpty: boolean; most: number; say?: (line: string) => void; show?: boolean }): Promise<PaperRun[]> {
  const world = await openMeasuredWorld({ way: 'tables', model, say })
  const [papers, made] = [papersOfLumina(), [] as PaperRun[]]
  try {
    for (let n = 1; n <= runs; n += 1) {
      const { run, entries, seconds } = await world.draft({ withModel: true, mostUsd: most, papers, databases: false, before: isEmpty ? [] : withoutSentences(), answer: () => null })
      const taken = takenOf(entries)
      made.push({
        at: new Date().toISOString().slice(0, 16).replace('T', ' '), commit: commitNow(), model: model.id, run: n, before: isEmpty ? 'empty' : 'names', ended: run.why ?? run.state, ...countPapers(taken, papers),
        dropped: run.papers.reduce((sum, one) => sum + one.dropped, 0), approved: entries.filter(({ state }) => state === 'approved').length, calls: run.asked.model, tokens: run.tokens.in + run.tokens.out, usd: run.usd, seconds,
      })
      const one = made.at(-1)!
      say(saidOf(one))
      if (show) {
        for (const line of [...one.missed.map((id) => `missed: ${id}`), ...one.elsewhere.map((at) => `elsewhere: ${at}`), ...one.notThere.map((quote) => `not there: ${quote}`)]) say(line)
        for (const { paper, quote, entry } of taken) say(`${entry} | ${paper} | ${quote}`)
        for (const { text } of run.questions) say(`asked: ${text}`)
        for (const point of run.openPoints) say(`open: ${[point.of, point.why, point.said].filter(Boolean).join(' ')}`)
      }
    }
    return made
  } finally { await world.close() }
}

export const saidOf = ({ model, run, before, ended, found, right, of, sentences, notThere, dropped, approved, old, ofOld, calls, tokens, usd, seconds }: PaperRun): string =>
  `${model}, run ${run}, ${before === 'empty' ? 'an empty map' : 'a map with names'}, ${ended}: ${found} of ${of} meanings found, ${right} at the right entry, ${old} of ${ofOld} of an old paper; ${sentences} sentences, ${notThere.length} not in their paper, `
  + `${dropped} thrown away; ${approved} approved by nobody; ${calls} calls, ${tokens} tokens, US$${usd ?? '?'}, ${seconds} s`

export const readPaperRuns = (): PaperRun[] => (existsSync(PAPER_RUNS) ? (JSON.parse(readFileSync(PAPER_RUNS, 'utf8')) as PaperRun[]) : [])
/** The table for people: the newest first. */
export function paperTable(runs: readonly PaperRun[]): string {
  const head = '| Day | Commit | Model | The map before | Run | Meanings found | At the right entry | Old ones seen | Sentences | Not in their paper | Thrown away | Approved by nobody | Asked the model | Tokens | US$ | Seconds |'
  return [head, `|${' --- |'.repeat(head.split('|').length - 2)}`, ...runs.toReversed().map((one) => `| ${[
    one.at.slice(0, 10), `\`${one.commit}\``, `\`${one.model}\``, one.before === 'empty' ? 'empty' : 'names', one.run, `${one.found} of ${one.of}`, one.before === 'empty' ? 'no entries' : `${one.right} of ${one.of}`, `${one.old} of ${one.ofOld}`, one.sentences,
    one.notThere.length, one.dropped, one.approved, one.calls, one.tokens, one.usd === null ? 'not known' : one.usd.toFixed(3), one.seconds,
  ].join(' | ')} |`)].join('\n')
}
const PLACE = /(<!-- papers: written by `bun run map:papers --write` -->\n)[\s\S]*?(<!-- end of papers -->)/
export function guideWithPapers(guide: string, runs: readonly PaperRun[]): string {
  if (!PLACE.test(guide)) throw new Error('The guide has no place for the papers')
  return guide.replace(PLACE, (_, begin: string, end: string) => `${begin}\n${paperTable(runs)}\n\n${end}`)
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    model: { type: 'string' }, key: { type: 'string' }, preset: { type: 'string', default: 'deepseek' }, runs: { type: 'string', default: '3' }, most: { type: 'string', default: '2' }, empty: { type: 'boolean', default: false }, write: { type: 'boolean', default: false }, show: { type: 'boolean', default: false },
  } })
  const wrongUse = (sentence: string): never => { console.error(sentence); process.exit(2) }
  const apiKey = values.key ? process.env[values.key] : undefined
  if (!values.model || !apiKey) wrongUse('It needs --model, and --key with the name of a variable that holds its key: without a model nobody reads a paper')
  const [runs, most] = [Number(values.runs), Number(values.most)]
  if (!Number.isInteger(runs) || runs < 1 || !(most > 0)) wrongUse('--runs is a whole number from 1 on, and --most an amount in US dollars')
  const say = (line: string): void => void process.stdout.write(`${line}\n`)
  const made = await measurePapers({ model: { id: values.model!, preset: values.preset, apiKey: apiKey! }, runs, isEmpty: values.empty, most, say, show: values.show })
  if (values.write) {
    const all = [...readPaperRuns(), ...made]
    writeFileSync(PAPER_RUNS, `[\n${all.map((run) => `  ${JSON.stringify(run)}`).join(',\n')}\n]\n`)
    writeFileSync(GUIDE, guideWithPapers(readFileSync(GUIDE, 'utf8'), all))
    say('Written: docs/agents/company-map-papers-measured.json and the table of company-map-measured.md')
  }
  process.exit(0)
}
