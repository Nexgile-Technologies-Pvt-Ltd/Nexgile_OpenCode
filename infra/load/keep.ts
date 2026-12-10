#!/usr/bin/env bun
/**
 * Keeps a load result in the repository (OPS-08 step 4: "committed summaries: <yyyy-mm-dd>-<scenario>.json"):
 *
 *   bun infra/load/keep.ts <result.json> [--label <word>] [--to <folder>]
 *
 * Copies the result and the log that produced it into `infra/load/results/` as `<yyyy-mm-dd>-<scenario>-<env>[-<label>]`
 * `.json` and `.log`, and points `run.link` at the committed log on GitHub (the log stays next to the numbers, so a
 * kept result still names the run that produced it once the machine it ran on is gone); the machine's own link is
 * kept as `run.localLink`. A staging result whose link is already a workflow run keeps it, and its log is not copied.
 *
 * Nothing is recomputed or typed in: the metrics are the file's. A refused file (no release SHA or run link) is not
 * kept. Exit 0 kept, 1 refused or the log is missing, 64 usage.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LOAD_DIR, readBudgets, refusal, type LoadResult } from './result.ts'

export const KEEP_USAGE = 'Usage: bun infra/load/keep.ts <result.json> [--label <word>] [--to <folder>]'
export const RESULTS_DIR = join(LOAD_DIR, 'results')
/** Where a kept log is read on GitHub (the repository's default branch). */
export const REPOSITORY_URL = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode'

/** `<yyyy-mm-dd>-<scenario>-<env>[-<label>]` for a result. */
export function keptName(result: Pick<LoadResult, 'scenario' | 'env' | 'run'>, label?: string): string {
  if (label !== undefined && !/^[a-z0-9][a-z0-9-]{0,40}$/.test(label)) throw new Error('--label is lowercase letters, digits and dashes (at most 41)')
  return `${result.run.startedAt.slice(0, 10)}-${result.scenario}-${result.env}${label ? `-${label}` : ''}`
}

/** The path of a kept file relative to the repository, for its GitHub link. */
export const repoPath = (name: string) => `infra/load/results/${name}`

export function keepResult(file: string, options: { label?: string; to?: string; repositoryUrl?: string } = {}): { json: string; log: string | null; result: LoadResult } {
  const result = JSON.parse(readFileSync(file, 'utf8')) as LoadResult
  const refused = refusal(result, readBudgets())
  if (refused) throw new Error(`not kept: ${refused}`)
  const to = resolve(options.to ?? RESULTS_DIR)
  mkdirSync(to, { recursive: true })
  const name = keptName(result, options.label)
  const json = join(to, `${name}.json`)
  if (existsSync(json)) throw new Error(`${name}.json is already kept; give this one a --label`)
  let log: string | null = null
  const kept: LoadResult = { ...result, run: { ...result.run } }
  if (result.run.link.startsWith('file://')) {
    const source = fileURLToPath(result.run.link)
    if (!existsSync(source)) throw new Error(`the run's log ${source} is gone; a result is kept with the log that produced it`)
    log = join(to, `${name}.log`)
    copyFileSync(source, log)
    kept.run = { ...result.run, link: `${options.repositoryUrl ?? REPOSITORY_URL}/blob/main/${repoPath(`${name}.log`)}`, localLink: result.run.link } as LoadResult['run']
  }
  writeFileSync(json, `${JSON.stringify(kept, null, 2)}\n`)
  return { json, log, result: kept }
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  let file: string | undefined
  let label: string | undefined
  let to: string | undefined
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--label') label = argv[++i]
    else if (argv[i] === '--to') to = argv[++i]
    else if (!file && !argv[i]!.startsWith('--')) file = argv[i]
    else {
      console.log(KEEP_USAGE)
      process.exit(64)
    }
  }
  if (!file) {
    console.log(KEEP_USAGE)
    process.exit(64)
  }
  try {
    const kept = keepResult(file, { label, to })
    console.log(`kept ${kept.json}${kept.log ? ` and ${kept.log}` : ''}; run.link ${kept.result.run.link}`)
  } catch (error) {
    console.log(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
