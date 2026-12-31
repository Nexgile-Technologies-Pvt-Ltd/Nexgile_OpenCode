/**
 * The commands of `bun run specs:depth` for what is measured night by night (MSR-4): `night`, `report`, `compare`,
 * `gate` and `fetch`. Guide: docs/test-scenarios/depth/nights.md.
 */
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { ANSWERS, JUDGE_BUDGET_USD, judgeOf, UsageError, type Arguments } from './command.ts'
import { compareNights, type Comparison, type Written } from './compare.ts'
import { judgeRelease, nightOf, type Verdict } from './gate.ts'
import { changesOf, nightBefore, type Change } from './nights/change.ts'
import { fetchNights } from './nights/fetch.ts'
import { commitsBetween, KEPT, keepNight, NIGHTS_DIR, parseNight, readNights, readResults, RESULTS_FILE, withoutSentences, type Nights } from './nights/keep.ts'
import { makeNight, STANDS_FOR } from './nights/night.ts'
import { brokenParts, COUNTED, PRODUCT_TITLES, type Night } from './nights/shape.ts'
import { comparisonPage, nightsPage } from './page.ts'
import { runsDirOf, runsOf, type RunState } from './run/state.ts'
import { sayEven, sayValue } from './say.ts'
import { readExport, readSheet, RUN_PARTS, type RunExport, type RunPart } from './shape.ts'
import { NUMBERS } from './targets.ts'

export const NIGHTS_HELP = `  night [<run>]       counts a run of \`all\` (without a name the newest one), keeps its numbers with every sentence in
                      infra/.data/specs-depth/nights, and writes the page of numbers there. It ends with 1 when a part of
                      the run failed, and says which one.
      --summary=<file>    adds the numbers, and no words of a page, to this file
      --by=night          the clock started it, and no person
      --no-judge, --judge=<model>, --budget=<dollars>    as with count
      --write             puts the numbers into docs/test-scenarios/depth/results.json too
  report              writes the page of numbers again, from the runs that are kept (at most ${KEPT})
      --out=<file>        there, and not to index.html beside them
  compare <a> <b>     what got better and worse between two runs, and a page with those texts side by side that changed most.
                      A run is its name, or the folder that it wrote.
  gate                may a release go out? It reads the last run and starts none. 0: yes. 1: a person has to look, and to
                      say in one sentence why it is all right.
      --because="..."     that sentence
      --since=<tag>       the last release (without it: the newest tag vX.Y.Z on another commit; a candidate is none)
      --not-measured      no key for a model is set where the runs are made
      --summary=<file>    adds the answer to this file
  fetch               brings the runs here that GitHub keeps of the nights of \`main\` (needs GH_TOKEN)
      --repo=<owner/name> another repository than that of GITHUB_REPOSITORY
  night, report, compare, gate and fetch take --nights=<folder>.`

const nightsDirOf = (options: Arguments['options']): string => (options.nights ? resolve(options.nights) : NIGHTS_DIR)

/** The runs that are kept, and those that are written down in the repository. */
function allNights(dir: string): Nights {
  const { nights, broken } = readNights(dir)
  const known = new Set(nights.map((n) => n.id))
  const written = readResults().filter((n) => !known.has(n.id))
  return { nights: [...written, ...nights].toSorted((a, b) => (a.at < b.at ? -1 : 1)), broken }
}

/** The folder of a run, by its name or as a path. */
function folderOf(word: string): string {
  const folder = existsSync(word) ? resolve(word) : join(runsDirOf(), word)
  if (!existsSync(join(folder, 'run.json'))) throw new UsageError(`${word} is no run of this machine`)
  return folder
}

function exportsIn(folder: string): Partial<Record<RunPart, RunExport>> {
  return Object.fromEntries(RUN_PARTS.flatMap((part) => (existsSync(join(folder, part, 'export.json')) ? [[part, readExport(join(folder, part))] as const] : [])))
}

// ── words for a terminal and for the summary of a workflow ─────────────────

const line = (night: Night, c: Change, before: Night): string => {
  const say = (value: number | null) => sayValue({ unit: night.numbers[c.id]!.unit, value })
  const even = sayEven(c, night.numbers[c.id]!.unit)
  return `${NUMBERS[c.id].title}: ${say(c.to)}, it was ${say(c.from)} (${before.at.slice(0, 10)})${even ? `; ${even}` : ''}`
}

/** The numbers of a night in Markdown. It holds names of ours and numbers, and never a word of what a model wrote. */
export function sayNight(night: Night, before: Night | null): string {
  const worse = before ? changesOf(before, night).filter((c) => c.way === 'worse') : []
  const broken = brokenParts(night)
  const rows = Object.entries(night.numbers).map(([id, n]) => `| ${NUMBERS[id as keyof typeof NUMBERS].title} | ${sayValue(n)} | ${n.target?.words ?? ''} | ${n.value === null ? 'no value' : n.target ? (n.target.met ? 'met' : 'not met') : ''} |`)
  return [
    `## Specs in depth, ${night.at.slice(0, 16).replace('T', ' ')} UTC`,
    '',
    ...(broken.length > 0 ? [`**Not complete:** ${broken.join('. ')}.`, ''] : []),
    ...(worse.length > 0 ? ['**Worse than the run before:**', '', ...worse.map((c) => `- ${line(night, c, before!)}`), ''] : [before ? 'No number is worse than in the run before.' : 'There is no run before to compare with.', '']),
    ...(night.since ? [`${night.since.count} commits since then, ${night.since.commits.filter((c) => c.agent).length} of them at what the agent is told and may do.`, ''] : []),
    '| What is counted | This run | Target | |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    '| Part | | Time | Cost |',
    '| --- | --- | --- | --- |',
    ...night.parts.map((p) => `| ${p.title} | ${p.state === 'finished' ? p.made : p.state} | ${p.minutes.toFixed(0)} min | $${p.usd.toFixed(2)} |`),
    '',
    `Commit ${night.commit.slice(0, 7)}, written by ${night.model}${night.judge ? `, judged by ${night.judge} for $${night.judgeUsd.toFixed(2)}` : ', not judged'}.`,
    '',
  ].join('\n')
}

export function sayVerdict({ state, problems, notes }: Verdict, because?: string): string {
  const head = {
    passes: 'No number of Specs fell: the release can go out.',
    accepted: `Something fell, and a person says why it is all right: "${because?.trim()}"`,
    waits: 'The release waits for a person: something fell. Look at the page of numbers, then write one sentence why it is all right.',
    'not measured': 'Not measured: the release can go out.',
  }[state]
  return [head, ...problems.map((p) => `- ${p}`), ...(notes.length > 0 ? ['', 'Also worth knowing:', ...notes.map((n) => `- ${n}`)] : [])].join('\n')
}

export function sayComparison({ before, after, changes, pages, same }: Comparison): string {
  const say = (c: Change, value: number | null) => sayValue({ unit: after.numbers[c.id]!.unit, value })
  const group = (way: Change['way'], title: string) => {
    const those = changes.filter((c) => c.way === way)
    return those.length === 0 ? [] : [title, ...those.map((c) => `  ${NUMBERS[c.id].title}: ${say(c, c.from)} -> ${say(c, c.to)}${c.even ? `; ${sayEven(c, after.numbers[c.id]!.unit)}` : ''}${c.fell ? ', and it met its target before' : ''}`)]
  }
  return [
    `${before.id} (${before.commit.slice(0, 7)}) -> ${after.id} (${after.commit.slice(0, 7)})`,
    ...group('worse', 'Worse:'),
    ...group('better', 'Better:'),
    ...group('same', 'Not further apart than two runs of one program:'),
    ...group('other', 'Changed, for better or worse:'),
    ...(pages === null
      ? ['The pages of one of these runs are not on this machine.']
      : [`Pages that changed most (${pages.length} changed, ${same} the same):`, ...pages.slice(0, 8).map((p) => `  ${PRODUCT_TITLES[p.product]}: ${p.after?.name ?? p.before!.name}${p.before === null ? ' (new)' : p.after === null ? ' (not written any more)' : ''}, criteria ${p.criteria[0]} -> ${p.criteria[1]}, ${p.changed} words differ`)]),
  ].join('\n')
}

// ── the commands ───────────────────────────────────────────────────────────

async function writePage(dir: string, out: string, verdict: Verdict): Promise<void> {
  const { nights, broken } = allNights(dir)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, await nightsPage({ nights: nights.slice(-KEPT), broken }, verdict))
}

async function night({ words, options }: Arguments): Promise<number> {
  if (words.length > 1) throw new UsageError('night counts one run')
  const newest = runsOf(runsDirOf())[0]
  if (!words[0] && !newest) throw new UsageError('there is no run on this machine: bun run specs:depth all')
  const folder = folderOf(words[0] ?? newest!.id)
  const run = JSON.parse(readFileSync(join(folder, 'run.json'), 'utf8')) as RunState
  const dir = nightsDirOf(options)
  const made = await makeNight(run, exportsIn(folder), {
    judge: judgeOf(options, process.env),
    sheet: (product) => readSheet(ANSWERS, product),
    by: options.by === 'night' ? 'night' : 'hand',
    budgetUsd: options.budget ? Number(options.budget) : JUDGE_BUDGET_USD,
  })
  const before = nightBefore(allNights(dir).nights, made)
  const between = before && commitsBetween(before.commit, made.commit)
  if (between) made.since = { run: before.id, commit: before.commit, ...between }
  keepNight(made, dir)
  if ('write' in options) writeResults(made)
  const page = join(dir, 'index.html')
  await writePage(dir, page, releaseOf(dir, options))
  const text = sayNight(made, before)
  if (options.summary) appendFileSync(options.summary, `${text}\n`)
  console.log(`${text}\nEvery number with its sentences: ${page}`)
  const broken = brokenParts(made)
  for (const b of broken) console.error(`${process.env.GITHUB_ACTIONS ? '::error title=Specs in depth::' : 'specs:depth: '}${b}`)
  return broken.length === 0 ? 0 : 1
}

/** Puts a night into the results of the repository, without the sentences. */
function writeResults(made: Night): void {
  const all = [...readResults().filter((n) => n.id !== made.id), withoutSentences(made)].toSorted((a, b) => (a.at < b.at ? -1 : 1))
  const short = (_key: string, value: unknown) => (typeof value === 'number' ? Math.round(value * 1e4) / 1e4 : value)
  // the commits are in the history of this very repository
  writeFileSync(RESULTS_FILE, `${JSON.stringify({ format: 1, nights: all.map((n) => ({ ...n, since: null })) }, short, 1)}\n`)
}

/** When the last release was made: that of `--since`, else the newest tag of a stable one on another commit than the one that is released now. */
function releasedAt(since: string | undefined): string | null {
  const git = (...args: string[]) => {
    const done = spawnSync('git', args, { cwd: import.meta.dir, encoding: 'utf8' })
    return done.status === 0 ? done.stdout.trim() : ''
  }
  const dateOf = (ref: string) => git('log', '-1', '--format=%cI', ref)
  if (since) {
    const at = dateOf(since) || (Number.isNaN(Date.parse(since)) ? '' : since)
    if (!at) throw new UsageError(`git does not know ${since}`)
    return at
  }
  const own = new Set(git('tag', '--points-at', 'HEAD').split('\n'))
  // customers have the last stable one: what a candidate lost since then is a loss for them
  const tag = git('tag', '--list', 'v*', '--sort=-creatordate').split('\n').find((t) => /^v\d+\.\d+\.\d+$/.test(t) && !own.has(t))
  return tag ? dateOf(tag) : null
}

function releaseOf(dir: string, options: Arguments['options']): Verdict {
  const { nights } = allNights(dir)
  const real = nights.filter((n) => n.note === undefined)
  const at = releasedAt(options.since)
  return judgeRelease({ last: real.at(-1) ?? null, before: at === null ? null : nightOf(nights, at), isMeasured: !('not-measured' in options), ...(options.because ? { because: options.because } : {}), now: Date.now() })
}

async function report({ words, options }: Arguments): Promise<number> {
  if (words.length > 0) throw new UsageError(`report takes no "${words[0]}"`)
  const dir = nightsDirOf(options)
  const out = options.out ? resolve(options.out) : join(dir, 'index.html')
  await writePage(dir, out, releaseOf(dir, options))
  const { nights, broken } = allNights(dir)
  for (const b of broken) console.error(`left out: ${b.file}, ${b.why}`)
  console.log(`${nights.length} runs: ${out}`)
  return 0
}

/** A run with its numbers: as it was kept, else counted by rules now, which costs nothing. */
async function runBy(word: string, dir: string): Promise<{ night: Night; written: Written | null }> {
  const name = basename(resolve(word))
  const kept = allNights(dir).nights.find((n) => n.id === name)
  const isThere = existsSync(join(word, 'run.json')) || existsSync(join(runsDirOf(), name, 'run.json'))
  if (!isThere) {
    if (kept) return { night: kept, written: null }
    if (existsSync(word) && word.endsWith('.json')) return { night: parseNight(JSON.parse(readFileSync(word, 'utf8'))), written: null }
    throw new UsageError(`${word} is no run that this machine knows`)
  }
  const folder = folderOf(word)
  const exports = exportsIn(folder)
  const written = Object.fromEntries(COUNTED.flatMap((product) => {
    const part = STANDS_FOR[product].find((p) => exports[p])
    return part ? [[product, exports[part]!] as const] : []
  })) as Written
  return { night: kept ?? (await makeNight(JSON.parse(readFileSync(join(folder, 'run.json'), 'utf8')) as RunState, exports, { sheet: () => null })), written }
}

async function compare({ words, options }: Arguments): Promise<number> {
  if (words.length !== 2) throw new UsageError('compare takes two runs')
  const dir = nightsDirOf(options)
  const [a, b] = [await runBy(words[0]!, dir), await runBy(words[1]!, dir)]
  const comparison = compareNights(a.night, b.night, a.written && b.written ? [a.written, b.written] : null)
  const out = options.out ? resolve(options.out) : join(dir, `compare-${a.night.id}-${b.night.id}.html`)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, comparisonPage(comparison))
  console.log(`${sayComparison(comparison)}\n\nSide by side: ${out}`)
  return 0
}

function gate({ words, options }: Arguments): number {
  if (words.length > 0) throw new UsageError(`gate takes no "${words[0]}"`)
  const verdict = releaseOf(nightsDirOf(options), options)
  const text = sayVerdict(verdict, options.because)
  if (options.summary) appendFileSync(options.summary, `## Specs in depth\n\n${text}\n\n`)
  console.log(text)
  return verdict.state === 'waits' ? 1 : 0
}

async function fetchKept({ words, options }: Arguments): Promise<number> {
  if (words.length > 0) throw new UsageError(`fetch takes no "${words[0]}"`)
  const repo = options.repo ?? process.env.GITHUB_REPOSITORY
  const token = process.env.GH_TOKEN
  if (!repo) throw new UsageError('fetch needs --repo=<owner/name>')
  if (!token) throw new UsageError('fetch needs GH_TOKEN in the environment: a token that may read the workflow runs of the repository')
  const dir = nightsDirOf(options)
  const at = await fetchNights({ repo, token, dir })
  console.log(at ? `${readNights(dir).nights.length} runs in ${dir}, kept on ${at.slice(0, 10)}` : 'GitHub keeps no runs yet')
  return 0
}

export const NIGHTS_OPTIONS = ['nights', 'summary', 'by', 'judge', 'no-judge', 'budget', 'write', 'out', 'because', 'since', 'not-measured', 'repo'] as const
export const NIGHTS_COMMANDS: Readonly<Record<string, (args: Arguments) => number | Promise<number>>> = { night, report, compare, gate, fetch: fetchKept }
