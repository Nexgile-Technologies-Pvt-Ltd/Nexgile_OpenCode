#!/usr/bin/env bun
/**
 * RUL-6.1: how alike several runs of **Reverse engineering** over the same code are: which rules all of them wrote, which
 * only some, and where two say something else. It prints the table of docs/specs/reverse-engineering.md ("How alike two
 * runs are") in Markdown, and then every rule that not all runs have or agree on.
 *
 *   NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MODEL_API_KEY="$DEEPSEEK_API_KEY" \
 *     bun scripts/rule-runs.ts run [--runs 3] [--repository <folder of a Git checkout>] [--out <folder>]
 *   bun scripts/rule-runs.ts compare <run.json> <run.json> [<run.json> …]
 *
 * `run` starts the nightly test with a real model that many times, one after the other (it needs the local stack with
 * runner containers, docs/cloud/local-stack.md, and costs what the runs cost): on the brownfield fixtures, or on the
 * repository named with `--repository`. Each run leaves its proposed rules as a file in the folder
 * (`NEXGILE_E2E_RULES_DIR`, `apps/web/e2e/specs/support/rules-file.ts`). A run that misses its rubric still counts; one
 * without any rule ends the script. `compare` reads such files alone and asks no model.
 *
 * The rules are paired as the product's **Second look** pairs them (`rule-comparison.ts` of spec-model): by the lines of
 * code they were read from, then by their words. Someone who reads the list may see it differently now and then.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { COMPARED_RULES_MAX, compareRuns, runNumbers, type RuleOfRuns } from '../packages/spec-model/src/rule-comparison.ts'
import { percentOf } from '../packages/spec-model/src/skills/proposed-rules.ts'
import { readRulesFile, type RulesFile } from '../apps/web/e2e/specs/support/rules-file.ts'

const TESTS = { fixture: 'reverse-engineering on', repository: 'autonomous, on the folder' } as const
const VERDICTS = [
  ['different', 'Two runs say something else'],
  ['some', 'Only in some runs'],
] as const

const inLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const numbered = (runs: readonly number[]) => (runs.length === 1 ? `Run ${runs[0]}` : `Runs ${runs.slice(0, -1).join(', ')} and ${runs.at(-1)}`)

/** The comparison of the runs as Markdown. */
export function runsReport(files: readonly RulesFile[]): string {
  const runs = files.map((f) => f.rules)
  const found = compareRuns(runs)
  const numbers = runNumbers(found)
  const row = (name: string, n: number) => `| ${name} | ${n} | ${percentOf(n, numbers.rules)} |`
  const rulesOf = (one: RuleOfRuns) => one.rules.flatMap((places, run) => places.map((at) => ({ run: run + 1, rule: runs[run]![at]! })))
  const cut = runs.flatMap((r, i) => (r.length > COMPARED_RULES_MAX ? [`Run ${i + 1} has more rules than are compared (${COMPARED_RULES_MAX}): those after them count as rules of that run alone.`] : []))
  const models = [...new Set(files.map((f) => f.model))].join(', ')
  return [
    `${files.length} runs over the same code with ${models}: ${runs.map((r) => r.length).join(', ')} rules.`,
    '',
    '| Rules | Number | Share |',
    '| --- | ---: | ---: |',
    row('Every run has it, and they say the same', numbers.all),
    row('Only some runs have it', numbers.some),
    row('Two runs say something else', numbers.different),
    row('Together', numbers.rules),
    ...cut.flatMap((line) => ['', line]),
    ...VERDICTS.flatMap(([verdict, title]) => {
      const own = found.filter((f) => f.verdict === verdict)
      if (own.length === 0) return []
      return [
        '',
        `## ${title}`,
        '',
        ...own.flatMap((one) => {
          const rules = rulesOf(one)
          const has = [...new Set(rules.map((r) => r.run))]
          return [`- ${numbered(has)}${one.difference ? `, another ${one.difference}` : ''}:`, ...rules.map(({ run, rule }) => `  - run ${run}: ${inLine(rule.text)}${rule.code[0] ? ` (${rule.code[0].path}:${rule.code[0].from})` : ''}`)]
        }),
      ]
    }),
    '',
  ].join('\n')
}

export interface RunOptions {
  runs: number
  repository: string | null
  out: string
}

/** Starts the nightly test once; the files it left are read afterwards. */
export type StartRun = (args: readonly string[], env: Readonly<Record<string, string>>) => void

const startNightly: StartRun = (args, env) => void spawnSync('bun', args, { cwd: join(import.meta.dir, '..'), stdio: 'inherit', env: { ...process.env, ...env } })

const filesIn = (folder: string) => readdirSync(folder).filter((f) => f.endsWith('.json')).sort()

/** The runs, one after the other; answers the files they left, in their order. */
export function runAll({ runs, repository, out }: RunOptions, start: StartRun = startNightly): string[] {
  mkdirSync(out, { recursive: true })
  const made: string[] = []
  for (let run = 1; run <= runs; run++) {
    const before = new Set(filesIn(out))
    console.error(`Run ${run} of ${runs} …`)
    start(['run', 'test:e2e:web', '--', 'specs-skills-real.nightly', '--project=chromium', '-g', repository ? TESTS.repository : TESTS.fixture], { NEXGILE_E2E_RULES_DIR: out, ...(repository ? { NEXGILE_E2E_REAL_REPOSITORY: repository } : {}) })
    const left = filesIn(out).filter((f) => !before.has(f))
    // one run of the test is one run of the skill: a second file would be another test's
    if (left.length !== 1) throw new Error(left.length === 0 ? `Run ${run} proposed no rule. Look at its output above.` : `Run ${run} left ${left.length} files in ${out}. Use a folder of its own.`)
    made.push(join(out, left[0]!))
  }
  return made
}

const USAGE = 'Usage: bun scripts/rule-runs.ts run [--runs 3] [--repository <folder>] [--out <folder>] | compare <run.json> <run.json> …'

/** What the command line asks for; throws the usage. */
export function readArgs(argv: readonly string[]): { compare: string[] } | { run: RunOptions } {
  const [command, ...rest] = argv
  if (command === 'compare') {
    if (rest.length < 2 || rest.some((r) => r.startsWith('--'))) throw new Error(USAGE)
    return { compare: rest.map((r) => resolve(r)) }
  }
  if (command !== 'run' || rest.length % 2 !== 0) throw new Error(USAGE)
  const given = new Map<string, string>()
  for (let i = 0; i < rest.length; i += 2) {
    if (!['--runs', '--repository', '--out'].includes(rest[i]!)) throw new Error(USAGE)
    given.set(rest[i]!, rest[i + 1]!)
  }
  const runs = Number(given.get('--runs') ?? 3)
  if (!Number.isInteger(runs) || runs < 2 || runs > 10) throw new Error('--runs takes a number from 2 to 10.')
  const folder = given.get('--repository')
  return { run: { runs, repository: folder === undefined ? null : resolve(folder), out: given.has('--out') ? resolve(given.get('--out')!) : mkdtempSync(join(tmpdir(), 'rule-runs-')) } }
}

if (import.meta.main) {
  try {
    const asked = readArgs(process.argv.slice(2))
    if ('run' in asked && (process.env.NEXGILE_DEV_RUNNERS !== 'provider' || !process.env.NEXGILE_E2E_MODEL_API_KEY)) throw new Error('A run needs the local stack with NEXGILE_DEV_RUNNERS=provider and a model key in NEXGILE_E2E_MODEL_API_KEY. `compare` needs neither.')
    const files = 'run' in asked ? runAll(asked.run) : asked.compare
    if ('run' in asked) console.error(`The runs' rules: ${files.join(' ')}`)
    console.log(runsReport(files.map((f) => readRulesFile(readFileSync(f, 'utf8'), f))))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
