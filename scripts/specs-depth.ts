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
import { buildShopRepository } from './specs-depth/material/shop-repository.ts'

export const HELP = `Usage: bun run specs:depth <command>

  check               opens every place of the answer sheet and compares the words
  lines               writes the lines of today into the answer sheet, after an edit of the material
  make-files          makes limits.xlsx and sketch.png again, from limits.json and sketch.html
  shop-code <folder>  the shop's repository with its 60 commits, in a new folder

${COUNT_HELP}`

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

async function run([command, ...words]: readonly string[]): Promise<number> {
  const counts = command !== undefined && Object.hasOwn(COUNT_COMMANDS, command) ? COUNT_COMMANDS[command] : undefined
  if (counts) return counts(parseArguments(words))
  switch (command) {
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
