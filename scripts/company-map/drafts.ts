/**
 * `bun run map:drafts` (DRF-1, #2446): lets the agent draft the map of Lumina Lamps as one of its people does, through the product, and holds what it wrote against the right map
 * (docs/agents/company-map-measured.md, "Drafts of the agent"). A program counts, and no model judges.
 *
 *   bun run map:drafts                                                   the programs alone. Costs nothing
 *   bun run map:drafts --model deepseek-flash --key DEEPSEEK_API_KEY     with a real model, three times. `--key` is the name of the variable, never the key
 *
 *   --runs 3         how often. Every run is written down, never the best one alone
 *   --most 5         so many US dollars one draft may cost
 *   --language de    the language in which the agent writes
 *   --number 8       another made-up company of the same shape
 *   --write          adds the runs to docs/agents/company-map-drafts-measured.json and writes its tables anew
 *   --show           says each entry that is not right, and what it could not find out
 *
 * It needs `TEST_DATABASE_URL`, a PostgreSQL of this machine. Everything is made up, and nothing of a customer can come into it.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { MINUTES } from '@nexgile/agent-ontology/bench'
import type { KeyReading } from '@nexgile/agent-spec/key-rules'
import type { CompanyMapDraftRun } from '@nexgile/platform-client'
import { SCHEMAS, SYSTEMS, type SystemName, withClient } from '../../infra/dev/company/install.ts'
import { FIXED_NUMBER } from '../../infra/dev/company/numbers.ts'
import { entriesOf } from '../../infra/dev/company/right-map.ts'
import { commitNow } from './commit.ts'
import { countProposals, type Drafted, type DraftedLink, type KeysOf, type Place, type ProposalCount, type Proposed } from './proposals.ts'
import { type DraftCame, NAMES, openMeasuredWorld, type RealModel } from './world.ts'

const DOCS = join(import.meta.dir, '../../docs/agents')
export const DRAFT_RUNS = join(DOCS, 'company-map-drafts-measured.json')
const GUIDE = join(DOCS, 'company-map-measured.md')

type Entry = Record<string, any>
const list = <T>(one: T | readonly T[] | undefined): T[] => (one === undefined ? [] : Array.isArray(one) ? [...one] : [one as T])
const short = (table: string): string => table.replaceAll('"', '').split('.').at(-1)!

/** The entries that the agent wrote, as places in the systems. */
export function draftedOf(entries: DraftCame['entries']): Drafted {
  const all = (kind: string): Entry[] => entries.filter((one) => one.kind === kind).map(({ content }) => content)
  const objects = new Map(all('object').map((one) => [one.id as string, one]))
  const things = new Map(all('thing').map((one) => [one.id as string, one]))
  const systemOf = (object: Entry): SystemName => list<Entry>(object.source).map(({ ref }) => ref as SystemName).find((ref) => SYSTEMS.includes(ref)) ?? object.questions?.connection
  const placeIn = (id: string, fields: string | readonly string[]): Place => {
    const object = objects.get(id)!
    return { system: systemOf(object), table: short(object.table), columns: list<string>(fields).map((field) => object.fields[field]?.column ?? field) }
  }
  const partsOf = (thing: Entry): Array<Place & { reading: KeyReading }> => Object.values(thing.in as Record<string, Entry>).map(({ object, key, ...reading }) => {
    const place = placeIn(object, key)
    // the fields of a rule are those of the object, and here they stand with the names of the columns
    return { ...place, reading: reading as KeyReading }
  })
  const links = all('link').map(({ from, to }): DraftedLink => {
    const begin = placeIn(from.object, from.fields)
    if (!to.thing) return { from: begin, to: placeIn(to.object, to.fields) }
    const parts = partsOf(things.get(to.thing)!)
    const { reading: _reading, ...end } = parts.find(({ system }) => system === begin.system) ?? parts[0]!
    return { from: begin, to: end }
  })
  return {
    tables: [...objects.values()].map((object) => ({ system: systemOf(object), table: short(object.table) })),
    links: links.filter(({ from, to }) => from.system === to.system), across: links.filter(({ from, to }) => from.system !== to.system),
    // one that only one system knows says no more than its object does
    things: [...things.values()].map((thing) => ({ parts: partsOf(thing) })).filter(({ parts }) => parts.length > 1), pairs: {},
  }
}

/** Nobody has measured these with a watch: a guess from before the first run, as `MINUTES` is for the parts that an object and a link have in common with the returns desk. A thing is as much work as a rule. */
const OF_A_PERSON: Readonly<Record<'tables' | 'links' | 'links_across' | 'things', (typeof MINUTES)['objects']>> = { tables: MINUTES.objects, links: MINUTES.links, links_across: MINUTES.links, things: MINUTES.rules }
/** To answer one question of the agent, to read one point that it could not find out, and to write a number or a word, which nobody proposes yet (DRF-2 and DRF-3). */
const [A_QUESTION, A_POINT, A_NUMBER] = [1, 0.5, MINUTES.rules.write]
/** `named`: what has a meaning in words of people. The others need one from a person. */
export function minutesOf(counts: Pick<Record<Proposed, ProposalCount>, keyof typeof OF_A_PERSON>, { unnamed, questions, points }: { unnamed: number; questions: number; points: number }): { draft: number; hand: number; rest: number } {
  const kinds = Object.entries(OF_A_PERSON) as Array<[keyof typeof OF_A_PERSON, (typeof MINUTES)['objects']]>
  const draft = kinds.reduce((sum, [kind, { read, remove, write }]) => { const one = counts[kind]; return sum + one.proposed * read + one.wrong.length * remove + one.missing.length * write }, 0)
  return {
    draft: Math.round(draft + unnamed * MINUTES.objects.repair + questions * A_QUESTION + points * A_POINT), hand: Math.round(kinds.reduce((sum, [kind, { write }]) => sum + counts[kind].of * write, 0)),
    rest: (entriesOf('numbers').size + entriesOf('words').size) * A_NUMBER,
  }
}

export interface DraftRun {
  at: string
  commit: string
  /** `programs`: without a model. */
  model: string
  language: string
  run: number
  number: number
  ended: string
  right: number
  proposed: number
  counts: Omit<Record<Proposed, ProposalCount>, 'pairs'>
  /** Objects that have a name of their own and a sentence that says what they are. */
  named: number
  questions: number
  points: number
  asked: { model: number; sources: number; refused: Record<string, number> }
  tokens: number
  usd: number | null
  seconds: number
  minutes: { draft: number; hand: number; rest: number }
}

/** As somebody who knows the company: the table that stands in the right map. What is asked in words of the agent is not answered, because only a person understands it. */
function whoKnows(question: CompanyMapDraftRun['questions'][number]): string | null {
  const right = new Set([...entriesOf('objects').values()].map(({ table }) => short(table)))
  return question.asks === 'which_table' ? question.options.find(({ text }) => right.has(short(text)))?.id ?? null : null
}

export async function measureDrafts({ model, runs, language, most, seed = FIXED_NUMBER, say = () => undefined, show = false }: { model: RealModel | null; runs: number; language: string; most: number; seed?: number; say?: (line: string) => void; show?: boolean }): Promise<DraftRun[]> {
  const world = await openMeasuredWorld({ way: 'tables', model, seed, say })
  const keysOf: KeysOf = ({ system, table, columns }) => withClient(world.readerUrls[system], async (client) => {
    const names = columns.map((column) => `"${column.replaceAll('"', '""')}"::text as "${column.replaceAll('"', '""')}"`).join(', ')
    const { rows } = await client.query(`select ${names} from "${SCHEMAS[system]}"."${table.replaceAll('"', '""')}" order by 1`)
    return (rows as Array<Record<string, string | null>>).map((row) => columns.map((column) => row[column] ?? null))
  })
  const made: DraftRun[] = []
  try {
    for (let n = 1; n <= runs; n += 1) {
      const { run, entries, seconds, asked } = await world.draft({ withModel: model !== null, mostUsd: most, language, answer: whoKnows })
      const { counts: { pairs: _pairs, ...counts }, right, proposed } = await countProposals(draftedOf(entries), world.company, keysOf)
      const objects = entries.filter(({ kind }) => kind === 'object').map(({ content }) => content)
      const named = objects.filter(({ title, description, table }) => description && String(title).replace(/[^\p{L}\p{N}]/gu, '').toLowerCase() !== short(table).replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()).length
      const { ok: _ok, ...refused } = asked
      made.push({
        at: new Date().toISOString().slice(0, 16).replace('T', ' '), commit: commitNow(), model: model?.id ?? 'programs', language, run: n, number: seed, ended: run.why ?? run.state, right, proposed, counts, named,
        questions: run.questions.length, points: run.openPoints.length, asked: { model: run.asked.model, sources: run.asked.sources, refused }, tokens: run.tokens.in + run.tokens.out, usd: run.usd, seconds,
        minutes: minutesOf(counts, { unnamed: model ? objects.length - named : 0, questions: run.questions.length, points: run.openPoints.length }),
      })
      say(saidOf(made.at(-1)!))
      if (show) {
        for (const [kind, { wrong, missing }] of Object.entries(counts)) for (const line of [...wrong.map((one) => `wrong, ${kind}: ${one}`), ...missing.map((one) => `missing, ${kind}: ${one}`)]) say(line)
        for (const { text, answer } of run.questions) say(`asked: ${text} ${answer}`)
        for (const point of run.openPoints) say(`open: ${[point.source && NAMES[point.source as SystemName], point.of, point.why, point.said].filter(Boolean).join(' ')}`)
        for (const { source, table, why, said } of run.leftOut) say(`left out: ${source} ${table} ${why} ${said ?? ''}`)
        for (const { title, description, table } of objects) say(`object: ${table} = ${title}: ${description ?? ''}`)
      }
    }
    return made
  } finally { await world.close() }
}

const of100 = (part: number, all: number): number => (all === 0 ? 0 : Math.floor((100 * part) / all))
export const saidOf = ({ model, run, right, proposed, counts, seconds, usd, asked, minutes, questions, points, ended }: DraftRun): string =>
  `${model}, run ${run}, ${ended}: ${right} of ${proposed} right (${of100(right, proposed)} of 100), of the right map ${counts.tables.found} of ${counts.tables.of} tables, ${counts.links.found} of ${counts.links.of} links inside, `
  + `${counts.links_across.found} of ${counts.links_across.of} between systems, ${counts.things.found} of ${counts.things.of} things; ${questions} questions, ${points} open points; `
  + `${asked.model} calls of the model, ${asked.sources} questions to the sources, refused ${JSON.stringify(asked.refused)}; US$${usd ?? '?'}; ${seconds} s; ${minutes.draft} minutes of a person in place of ${minutes.hand}`

export const readDraftRuns = (): DraftRun[] => (existsSync(DRAFT_RUNS) ? (JSON.parse(readFileSync(DRAFT_RUNS, 'utf8')) as DraftRun[]) : [])
/** The table for people: the newest first. */
export function tableOf(runs: readonly DraftRun[]): string {
  const head = '| Day | Commit | Model | Language | Run | Right before a person looks | Tables | Links inside | Links between systems | Things | Keys | Named | Questions | Open points | Asked the model | Asked the sources | Refused | US$ | Seconds | Minutes of a person | By hand |'
  const part = ({ found, of }: ProposalCount): string => `${found} of ${of}`
  return [head, `|${' --- |'.repeat(head.split('|').length - 2)}`, ...runs.toReversed().map((one) => `| ${[
    one.at.slice(0, 10), `\`${one.commit}\``, `\`${one.model}\``, one.language, one.run, `${one.right} of ${one.proposed} (${of100(one.right, one.proposed)} of 100)`, part(one.counts.tables), part(one.counts.links), part(one.counts.links_across), part(one.counts.things),
    part(one.counts.keys), one.model === 'programs' ? 'not asked' : `${one.named} of ${one.counts.tables.proposed}`, one.questions, one.points, one.asked.model, one.asked.sources, Object.values(one.asked.refused).reduce((sum, n) => sum + n, 0), one.usd?.toFixed(3) ?? 'not known', one.seconds,
    one.minutes.draft, one.minutes.hand,
  ].join(' | ')} |`)].join('\n')
}
const PLACE = /(<!-- drafts: written by `bun run map:drafts --write` -->\n)[\s\S]*?(<!-- end of drafts -->)/
export function guideWithDrafts(guide: string, runs: readonly DraftRun[]): string {
  if (!PLACE.test(guide)) throw new Error('The guide has no place for the drafts')
  return guide.replace(PLACE, (_, begin: string, end: string) => `${begin}\n${tableOf(runs)}\n\n${end}`)
}
function addDraftRuns(runs: readonly DraftRun[]): void {
  const all = [...readDraftRuns(), ...runs]
  writeFileSync(DRAFT_RUNS, `[\n${all.map((run) => `  ${JSON.stringify(run)}`).join(',\n')}\n]\n`)
  writeFileSync(GUIDE, guideWithDrafts(readFileSync(GUIDE, 'utf8'), all))
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    model: { type: 'string' }, key: { type: 'string' }, preset: { type: 'string', default: 'deepseek' }, runs: { type: 'string' }, most: { type: 'string', default: '5' }, language: { type: 'string', default: 'en' }, number: { type: 'string' }, write: { type: 'boolean' }, show: { type: 'boolean' },
  } })
  const wrongUse = (sentence: string): never => { console.error(sentence); process.exit(2) }
  const whole = (name: 'runs' | 'number', otherwise: number): number => { const text = values[name]; return text === undefined ? otherwise : /^\d{1,9}$/.test(text) ? Number(text) : wrongUse(`--${name} is a whole number`) }
  if (values.model && !values.key) wrongUse('--model needs --key with the name of the variable that holds its key')
  const apiKey = values.key ? process.env[values.key] : undefined
  if (values.key && !apiKey) wrongUse(`The variable ${values.key} is empty, so only the programs can be measured: leave --model and --key out`)
  const most = Number(values.most)
  if (!(most >= 0)) wrongUse('--most is an amount in US dollars')
  // the lines of the service in this process are for its tests, and not for whoever reads a measurement
  const say = (line: string): void => void process.stdout.write(`${line}\n`)
  const runs = await measureDrafts({ model: values.model ? { id: values.model, preset: values.preset, apiKey: apiKey! } : null, runs: whole('runs', values.model ? 3 : 1), language: values.language, most, seed: whole('number', FIXED_NUMBER), say, show: values.show ?? false })
  if (values.write) { addDraftRuns(runs); say('Written: docs/agents/company-map-drafts-measured.json and the table of company-map-measured.md') }
  process.exit(0)
}
