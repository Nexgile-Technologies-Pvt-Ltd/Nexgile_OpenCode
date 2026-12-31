#!/usr/bin/env bun
/**
 * How deep the specifications of the agent are, on two made-up products with planted mistakes:
 * `bun run specs:depth <command>`. Guides: docs/test-scenarios/depth/README.md for the products, numbers.md beside it for
 * what is counted. Helpers live in scripts/specs-depth/.
 */
import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { ANSWERS_FILE, isTrap, problemsOf, readAnswers, withLinesOfToday, writeAnswers } from './specs-depth/answers.ts'
import { COUNT_COMMANDS, COUNT_HELP, parseArguments, UsageError } from './specs-depth/command.ts'
import { makeFiles } from './specs-depth/material/files.ts'
import { PRODUCT_IDS } from './specs-depth/material/places.ts'
import { buildShopRepository } from './specs-depth/material/shop-repository.ts'
import { NIGHTS_COMMANDS, NIGHTS_HELP, NIGHTS_OPTIONS } from './specs-depth/nights-command.ts'
import { parseFrom, STEPS, SWITCHES } from './specs-depth/run/state.ts'
import { RUN_PARTS, type RunPart } from './specs-depth/shape.ts'

/** US dollars that a run may cost, when nobody says otherwise */
const DEFAULT_BUDGET_USD = 15

export const HELP = `Usage: bun run specs:depth <command>

  load <product>      puts it into a project of the local stack: files into Knowledge, the repository into the made-up Git host,
                      tickets into the made-up Jira. Once more adds only what is missing.
      --org=acme-dev  the organisation, by its slug
      --project=INV   the key of the project, which is made when it is not there (INV, SHOP)
      --name=...      its name, when it is made
      --as=owner@acme.test
      --host=github   or bitbucket, which local:dev has too
      --without=meeting-10-december.vtt,...   files that come later
      --features      also the features of the answer sheet, as pages without text
  new | existing | change | page | all
                      a real model writes the products through the application, as a person has it do that: Get started with
                      its questions, a long run over the shop's code, a meeting that changes values, and one deep page. What
                      it wrote is exported into infra/.data/specs-depth/runs. It needs \`bun run oss:harness up\`.
      --budget=${DEFAULT_BUDGET_USD}        the most that the run may cost, in US dollars
      --model=quick   or strong
      --switches=none the application as every customer has it. Without it: ${SWITCHES.join(', ')}
      --from=existing:write   goes on with the newest run from this step. Steps: ${RUN_PARTS.map((p) => `${p}: ${STEPS[p].join(', ')}`).join('; ')}
  check               opens every place of the answer sheet and compares the words
  lines               writes the lines of today into the answer sheet, after an edit of the material
  make-files          makes limits.xlsx and sketch.png again, from limits.json and sketch.html
  shop-code <folder>  the shop's repository with its 60 commits, in a new folder
  long-history <folder>   a made-up repository of 20,000 merged pull requests over twelve years, in a new folder
      --merges=20000
  past-work           the finished items and phases that a project has of the shop's history, beside the sheet shop-history.json
      --org, --project, --as   as above
      --start         has the history read, and waits for it; what is new since the last time, when it was read before
      --again         forgets what was read before, and has all of it read

  <product>  invoice (new, without code) or shop (with code, history, a handbook, an interview and tickets)

${COUNT_HELP}

${NIGHTS_HELP}`

function check(): number {
  const answers = readAnswers()
  const problems = problemsOf(answers)
  for (const { product, mistakes } of answers.products) {
    const traps = mistakes.filter(isTrap).length
    console.log(`${product}: ${mistakes.length - traps} mistakes and ${traps} traps, ${mistakes.flatMap((m) => m.sources).length} places`)
  }
  for (const problem of problems) console.error(problem)
  return problems.length === 0 ? 0 : 1
}

const RUN_OPTIONS = ['budget', 'model', 'from', 'switches'] as const

async function depth(which: RunPart | 'all', args: readonly string[]): Promise<number> {
  const { words, options } = parseArguments(args, RUN_OPTIONS)
  if (words.length > 0) throw new UsageError(`${which} takes no "${words[0]}"`)
  const parts = which === 'all' ? RUN_PARTS : [which]
  const budgetUsd = options.budget === undefined ? DEFAULT_BUDGET_USD : Number(options.budget || Number.NaN)
  if (!(budgetUsd > 0)) throw new UsageError('--budget is an amount in US dollars, such as 2.50')
  // both bring Playwright along, which the other commands do not need
  const [{ runDepth, sayResult, exitCodeOf }, { thisMachine, RUN_MODELS }] = await Promise.all([import('./specs-depth/run/run.ts'), import('./specs-depth/run/here.ts')])
  if (options.model !== undefined && !Object.hasOwn(RUN_MODELS, options.model)) throw new UsageError('--model is quick or strong')
  let isInterrupted = false
  const stop = () => {
    if (isInterrupted) process.exit(130)
    isInterrupted = true
    console.log('Stopping: what is written by now is exported. Ctrl+C again ends it at once.')
  }
  process.on('SIGINT', stop).on('SIGTERM', stop)
  const say = (line: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`)
  const switches = options.switches === undefined ? {} : { switches: options.switches === 'none' ? [] : options.switches.split(',').map((s) => s.trim()) }
  const result = await runDepth(
    { parts, budgetUsd, ...switches, ...(options.from === undefined ? {} : { from: parseFrom(options.from, parts) }), ...(options.model ? { model: RUN_MODELS[options.model as keyof typeof RUN_MODELS] } : {}) },
    thisMachine({ say, isInterrupted: () => isInterrupted }),
  )
  console.log(`\n${sayResult(result, parts)}`)
  return exitCodeOf(result, parts)
}

const LOAD_OPTIONS = ['org', 'project', 'name', 'as', 'host', 'without', 'features'] as const

async function load(args: readonly string[]): Promise<number> {
  const { words, options } = parseArguments(args, LOAD_OPTIONS)
  for (const [name, value] of Object.entries(options)) if (!value && name !== 'features') throw new UsageError(`--${name} needs a value`)
  const product = PRODUCT_IDS.find((id) => id === words[0])
  if (!product || words.length > 1) throw new UsageError(`load takes ${PRODUCT_IDS.join(' or ')}`)
  // It brings Playwright along, which the other commands do not need
  const { GIT_HOSTS, loadProduct } = await import('./specs-depth/material/load.ts')
  const host = GIT_HOSTS.find((h) => h === options.host)
  if (options.host && !host) throw new UsageError(`--host is ${GIT_HOSTS.join(' or ')}`)
  const { org, project, name, as, without } = options
  const loaded = await loadProduct({ product, org, project, name, as, host, without: without?.split(',') ?? [], features: 'features' in options, say: (line) => console.log(`+ ${line}`) })
  for (const line of loaded.leftAlone) console.log(`left alone: ${line}`)
  if (loaded.added.length === 0) console.log('everything was there already')
  console.log(`${loaded.orgSlug}/${loaded.projectKey}: ${loaded.files} files, ${loaded.folders} folders, ${loaded.tickets} tickets${loaded.repository ? `, ${loaded.repository}` : ''}, in ${loaded.seconds} seconds`)
  if (typeof loaded.codeRead === 'string') console.log(`the agent has not read the code yet: ${loaded.codeRead}`)
  console.log(loaded.url)
  return 0
}

async function pastWork(args: readonly string[]): Promise<number> {
  const { words, options } = parseArguments(args, ['org', 'project', 'as', 'start', 'again'])
  if (words.length > 0) throw new UsageError('past-work takes options only')
  const { compareHistory, featureNames, pastWorkOfProject, readHistorySheet, sayCompared, sayItems } = await import('./specs-depth/past-work.ts')
  const { org, project, as } = options
  const result = await pastWorkOfProject({ org, project, as, start: 'start' in options, again: 'again' in options })
  console.log(`${sayItems(result)}\n\n${sayCompared(compareHistory(readHistorySheet(), result, featureNames()))}\n\nCost: $${result.now.reading!.spentUsd.toFixed(4)}`)
  return 0
}

async function run([command, ...words]: readonly string[]): Promise<number> {
  const counts = command !== undefined && Object.hasOwn(COUNT_COMMANDS, command) ? COUNT_COMMANDS[command] : undefined
  if (counts) return counts(parseArguments(words))
  const nights = command !== undefined && Object.hasOwn(NIGHTS_COMMANDS, command) ? NIGHTS_COMMANDS[command] : undefined
  if (nights) return nights(parseArguments(words, NIGHTS_OPTIONS))
  const part = command === 'all' ? command : RUN_PARTS.find((p) => p === command)
  if (part) return depth(part, words)
  switch (command) {
    case 'load':
      return load(words)
    case 'check':
      return check()
    case 'lines':
      writeAnswers(withLinesOfToday(readAnswers()))
      console.log(`${ANSWERS_FILE} has the lines of today`)
      return check()
    case 'make-files':
      for (const file of await makeFiles()) console.log(file)
      return 0
    case 'shop-code': {
      if (!words[0]) throw new UsageError('name a new folder')
      const folder = resolve(words[0])
      if (existsSync(folder) && readdirSync(folder).length > 0) throw new UsageError(`${folder} is not empty`)
      console.log(`commit ${buildShopRepository(folder)} in ${folder}`)
      return 0
    }
    case 'long-history': {
      const { words: [folder, ...more], options } = parseArguments(words, ['merges'])
      const merges = Number(options.merges ?? 20_000)
      if (!folder || more.length > 0) throw new UsageError('long-history takes a folder')
      if (!Number.isInteger(merges) || merges < 1 || merges > 100_000) throw new UsageError('--merges is a number from 1 to 100,000')
      const { buildLongHistory } = await import('./specs-depth/material/long-history.ts')
      console.log(`commit ${buildLongHistory(folder, { merges })} in ${folder}`)
      return 0
    }
    case 'past-work':
      return pastWork(words)
    case undefined:
    case 'help':
    case '--help':
      console.log(HELP)
      return 0
    default:
      throw new UsageError(`there is no command "${command}"`)
  }
}

/** Runs one command and gives its exit code: 2 for a command that nobody can run. */
export const main = (argv: readonly string[]): Promise<number> =>
  run(argv).catch((error: unknown) => {
    console.error(`specs:depth: ${error instanceof Error ? error.message : String(error)}`)
    if (error instanceof UsageError) console.error(`\n${HELP}`)
    return error instanceof UsageError ? 2 : 1
  })

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
