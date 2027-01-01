/** PRV-2 (#2477): the file with every measurement of the company map, and the table for people that is made of it. A test holds the two together, so no number in the guide is one that nobody measured. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { OTHER_LANGUAGES, type OtherLanguage } from '../../infra/dev/company/questions.ts'
import { answered, type Counted, type Result, type Share } from './count.ts'
import type { Proposed, ProposalCounts } from './proposals.ts'

const DOCS = join(import.meta.dir, '../../docs/agents')
export const RUNS = join(DOCS, 'company-map-measured.json')
export const GUIDE = join(DOCS, 'company-map-measured.md')

/**
 * What was not right, by what came and why: `wrong, meaning, old_copy` and the ids of the questions. The id alone is the question of the one who may see everything, and the two others stand
 * behind it: `open-claims (member)`.
 */
export type Mistakes = Record<string, string[]>
export function mistakesIn(results: readonly Result[], whole: string): Mistakes {
  const by = new Map<string, string[]>()
  for (const { id, person, verdict, why, trap, isWarned } of results) {
    if (verdict === 'right') continue
    const key = [verdict, why, trap, isWarned ? 'with a warning' : null].filter(Boolean).join(', ')
    by.set(key, [...(by.get(key) ?? []), person === whole ? id : `${id} (${person.split('@')[0]})`])
  }
  return Object.fromEntries([...by].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, ids]) => [key, ids.sort()]))
}
export interface Run {
  at: string
  commit: string
  /** `scripted`: the programs alone. */
  model: string
  way: string
  /** The questions were asked in this language. Without it: in English. */
  language?: OtherLanguage
  /** The how manieth of one measurement. */
  run: number
  /** Of the made-up company. */
  number: number
  only?: number
  counts: Counted
  seconds: { all: number; half: number; most: number }
  calls: number
  usd: number
  mistakes: Mistakes
  /** What was proposed for the map before a person looked. Only the programs propose until the agent that drafts (DRF-1, #2446) is there, so only their runs have it. */
  proposals?: ProposalCounts
}

export const readRuns = (file = RUNS): Run[] => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Run[]) : [])

/** What the agent knew, and the language of the questions where it was not English. */
export const knewOf = ({ way, language }: Pick<Run, 'way' | 'language'>): string => (language ? `${way}, asked in ${OTHER_LANGUAGES[language]}` : way)
const of = ({ right, of: all }: Share): string => `${right} of ${all}`
export function saidOf({ model, run, counts, seconds, calls, usd, proposals, ...knew }: Run): string {
  const { one, two, three, refusal, wrongSilent, wrongWarned, open, failed, rights } = counts
  const drafted = proposals ? `; ${proposals.right} of ${proposals.proposed} proposals right` : ''
  return `${model}, ${knewOf(knew)}, run ${run}: ${of(answered(counts))} right (one source ${of(one)}, two ${of(two)}, three ${of(three)}), ${of(refusal)} refused that nobody can answer, ${wrongSilent} wrong and ${wrongWarned} wrong with a warning, ${open} without an answer, ${failed} failed; ` +
    `rights ${of(rights)}, too much ${rights.tooMuch}; ${seconds.all} s in all, 19 of 20 within ${seconds.most.toFixed(1)} s; ${calls} calls, US$${usd}${drafted}`
}

const HEAD = '| Day | Commit | Model | Knows | Run | Right, one source | Two sources | Three sources | Refused that nobody can answer | Wrong without a warning | Wrong with a warning | No answer | Failed | Rights | 19 of 20 answers within | US$ |'
/** The table for people: the newest measurement first. */
export function tableOf(runs: readonly Run[]): string {
  const rows = runs.toReversed().map(({ at, commit, model, run, counts, seconds, usd, ...knew }) =>
    `| ${[at.slice(0, 10), `\`${commit}\``, `\`${model}\``, knewOf(knew), run, of(counts.one), of(counts.two), of(counts.three), of(counts.refusal), counts.wrongSilent, counts.wrongWarned, counts.open, counts.failed, counts.rights.of === 0 ? 'not asked' : `${of(counts.rights)}, ${counts.rights.tooMuch} saw too much`, `${seconds.most.toFixed(1)} s`, usd.toFixed(2)].join(' | ')} |`)
  return [HEAD, `|${' --- |'.repeat(HEAD.split('|').length - 2)}`, ...rows].join('\n')
}
/** The newest measurement of each model, way and language, with all its runs. */
function newest(runs: readonly Run[]): Array<[string, Run[]]> {
  const last = new Map<string, Run[]>()
  for (const run of runs) { const key = `\`${run.model}\`, ${knewOf(run)}`; last.set(key, run.run === 1 ? [run] : [...(last.get(key) ?? []), run]) }
  return [...last]
}
/** The mistakes of the newest measurement of each model and way, for whoever repairs them: the most frequent ones first. */
export const mistakesOf = (runs: readonly Run[]): string => newest(runs).map(([key, group]) => {
  const by = new Map<string, Map<string, number>>()
  for (const { mistakes } of group) for (const [kind, ids] of Object.entries(mistakes)) for (const id of ids) { const some = by.get(kind) ?? new Map<string, number>(); by.set(kind, some.set(id, (some.get(id) ?? 0) + 1)) }
  const rows = [...by].sort(([, a], [, b]) => b.size - a.size).map(([kind, ids]) => {
    const [what, why, ...rest] = kind.split(', ')
    return `| ${what}${rest.includes('with a warning') ? ', with a warning' : ''} | ${why} | ${rest.filter((one) => one !== 'with a warning').map((one) => `\`${one}\``).join()} | ${ids.size} | ${[...ids].sort().map(([id, n]) => `\`${id}\`${group.length > 1 ? ` ${n}` : ''}`).join(', ')} |`
  })
  return `### ${key}, ${group[0]!.at.slice(0, 10)}\n\n${rows.length === 0 ? 'Nothing was wrong.' : [`| What came | Why | The trap | Questions | Which ones${group.length > 1 ? `, and in how many of the ${group.length} runs` : ''} |`, '| --- | --- | --- | --- | --- |', ...rows].join('\n')}`
}).join('\n\n')

const NAMES: Readonly<Record<Proposed, string>> = { tables: 'Tables', links: 'Links inside a system', things: 'Things that several systems know', keys: 'Rules of their keys', links_across: 'Links between systems', pairs: 'Records without a common number' }
const some = (all: readonly string[]): string => (all.length === 0 ? '' : all.slice(0, 12).map((one) => `\`${one}\``).join(', ') + (all.length > 12 ? ` and ${all.length - 12} more` : ''))
/** The newest proposals of each maker, kind by kind. */
export const proposalsOf = (runs: readonly Run[]): string => newest(runs.filter(({ proposals }) => proposals)).map(([key, group]) => {
  const { at, commit, proposals } = group.at(-1)!
  const { counts, right, proposed, seconds } = proposals!
  return [
    `### ${key}, ${at.slice(0, 10)}, \`${commit}\``, '', `**${right} of ${proposed} proposals are right before a person looks (${Math.floor((100 * right) / proposed)} of 100)**, in ${seconds} seconds.`, '',
    '| What | Right, of those proposed | Of the right map, there | Wrong | Nobody proposed |', '| --- | --- | --- | --- | --- |',
    ...(Object.entries(counts) as Array<[Proposed, ProposalCounts['counts'][Proposed]]>).map(([kind, one]) => `| ${NAMES[kind]} | ${one.right} of ${one.proposed} | ${one.found} of ${one.of} | ${some(one.wrong)} | ${some(one.missing)} |`),
  ].join('\n')
}).join('\n\n')

export const PARTS = { runs: tableOf, mistakes: mistakesOf, proposals: proposalsOf } as const
const between = (name: string): RegExp => new RegExp(`(<!-- ${name}: written by \`bun run map:measure --write\` -->\n)[\\s\\S]*?(<!-- end of ${name} -->)`)
/** The guide with its two tables made of these runs. */
export function guideWith(guide: string, runs: readonly Run[]): string {
  let text = guide
  for (const [name, write] of Object.entries(PARTS)) {
    if (!between(name).test(text)) throw new Error(`The guide has no place for ${name}`)
    text = text.replace(between(name), (_, begin: string, end: string) => `${begin}\n${write(runs)}\n\n${end}`)
  }
  return text
}

/** Adds runs, and never takes one away. */
export function addRuns(runs: readonly Run[]): string {
  const all = [...readRuns(), ...runs]
  writeFileSync(RUNS, `[\n${all.map((run) => `  ${JSON.stringify(run)}`).join(',\n')}\n]\n`)
  writeFileSync(GUIDE, guideWith(readFileSync(GUIDE, 'utf8'), all))
  return 'docs/agents/company-map-measured.json and the tables of company-map-measured.md'
}
