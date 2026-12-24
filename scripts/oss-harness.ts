#!/usr/bin/env bun
/**
 * Tests the whole product with a large open-source system, on one machine: `bun run oss:harness <command>`.
 * Docs: docs/test-scenarios/open-source/README.md. Helpers live in scripts/oss-harness/.
 */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { stackPaths } from './cloud-dev/paths.ts'
import { cloneUpstream, HOSTS, loadIntoGitHub, loadIntoHost, type Host } from './oss-harness/code.ts'
import { readJson, troubleIn } from './oss-harness/coverage.ts'
import { FEATURE_GROUPS, type GroupId } from './oss-harness/features.ts'
import { budgetUsd, down, machineLines, up } from './oss-harness/machine.ts'
import { MODELS, readState, record } from './oss-harness/recorder.ts'
import { assignmentOf, DEVS } from './oss-harness/repositories.ts'
import { groupsOf, readResults, recordPage, recordUnreachable, remaining, report, resultsFile, saveResults, withCoverage, type Results } from './oss-harness/results.ts'
import { placeFile, startPlace, type Place } from './oss-harness/start.ts'

export const HELP = `Usage: bun run oss:harness <command>

  up                                 Docker, the runner image, the local stack with runner containers, DeepSeek and the recorder
  start <dev>                        clones the two systems of <dev> and makes an organisation with a project for each
  load <dev> main|old --host=<host>  puts a system into another made-up host: ${HOSTS.join(', ')}
  status <dev>                       what runs, what was spent, and what is not tested yet
  missing <dev> [group]              each page, route and channel that is not tested yet
  check <dev> <page> pass|fixed|blocked "<what was done and seen>" [--issue=<n>] [--commit=<sha>]
  unreachable <dev> <route or channel> "<why it cannot answer on this stack>"
  report <dev>                       writes the report beside the results, for the commit
  down                               stops the stack and the recorder; the data stays

  <dev>    ${DEVS.join(', ')}
  <page>   specs/<name>, cloud/<name> or desktop/<name>: docs/specs, docs/cloud and docs/test-scenarios
  group    ${FEATURE_GROUPS.map(g => g.id).join(', ')}

DEEPSEEK_API_KEY has to be in the environment. NEXGILE_OSS_BUDGET_USD is the most it may spend (default 60).`

class UsageError extends Error {}

interface Arguments {
  words: string[]
  options: Record<string, string>
}

export function parseArguments(argv: readonly string[]): Arguments {
  const words: string[] = []
  const options: Record<string, string> = {}
  for (const arg of argv) {
    const option = /^--(host|issue|commit)=(.+)$/s.exec(arg)
    if (option) options[option[1]!] = option[2]!
    else if (arg.startsWith('--')) throw new UsageError(`unknown option ${arg}`)
    else words.push(arg)
  }
  return { words, options }
}

const { repoRoot: ROOT, dataDir: DATA_DIR } = stackPaths()

function devOf(word: string | undefined): string {
  if (!word) throw new UsageError('name the dev')
  return assignmentOf(word).dev
}

function need(word: string | undefined, what: string): string {
  if (!word) throw new UsageError(`${what} is missing`)
  return word
}

async function load(dev: string, side: string, host: string | undefined): Promise<string> {
  if (side !== 'main' && side !== 'old') throw new UsageError('load takes main or old')
  if (!(HOSTS as readonly (string | undefined)[]).includes(host)) throw new UsageError(`--host is ${HOSTS.join(', ')}`)
  const repository = assignmentOf(dev)[side]
  if (host !== 'github') return loadIntoHost({ dataDir: DATA_DIR, repository, host: host as Exclude<Host, 'github'> })
  const place = readJson<Place | null>(placeFile(DATA_DIR, dev), null)
  if (!place) throw new UsageError(`run "bun run oss:harness start ${dev}" first`)
  return loadIntoGitHub({ dataDir: DATA_DIR, repository, account: place.account })
}

/** With what the recorder has counted until now. */
const save = (results: Results): void => saveResults(ROOT, withCoverage(results, readState(DATA_DIR).coverage))

async function status(dev: string): Promise<void> {
  const results = readResults(ROOT, dev)
  const { coverage } = readState(DATA_DIR)
  const left = remaining(results, coverage)
  for (const line of await machineLines()) console.log(line)
  const place = readJson<Place | null>(placeFile(DATA_DIR, dev), null)
  if (place) console.log(`organisation ${place.orgSlug} (${place.orgId}) of ${place.owner}, projects ${place.projects.main.key} and ${place.projects.old.key}`)
  const { failed, slow } = troubleIn(coverage)
  console.log(`answers of 500 and above: ${failed.map(f => `${f.id} (${f.times})`).join(', ') || 'none'}`)
  console.log(`longer than 2 seconds: ${slow.slice(0, 12).map(s => `${s.id} ${(s.ms / 1000).toFixed(1)} s`).join(', ') || 'none'}`)
  console.log(`left: ${left.pages.length} pages, ${left.routes.length} routes, ${left.channels.length} channels\n`)
  const deep = assignmentOf(dev).deep
  for (const g of groupsOf(results, coverage)) {
    const pages = left.pages.filter(p => FEATURE_GROUPS.find(f => f.id === g.id)!.pages.includes(p)).length
    console.log(`${g.id.padEnd(20)} ${`${pages} pages left`.padEnd(15)} routes ${`${g.routes.used}/${g.routes.all}`.padEnd(9)} channels ${`${g.channels.used}/${g.channels.all}`.padEnd(9)}${g.id === deep ? ' in depth' : ''}`)
  }
}

function missing(dev: string, groupId: string | undefined): void {
  const groups = groupId ? FEATURE_GROUPS.filter(g => g.id === (groupId as GroupId)) : FEATURE_GROUPS
  if (groups.length === 0) throw new UsageError(`no group "${groupId}" (there is ${FEATURE_GROUPS.map(g => g.id).join(', ')})`)
  const results = readResults(ROOT, dev)
  const { coverage } = readState(DATA_DIR)
  const pages = remaining(results, coverage).pages
  const byGroup = groupsOf(results, coverage)
  for (const group of groups) {
    const { routes, channels } = byGroup.find(g => g.id === group.id)!
    console.log(`${group.title}\n  pages: ${group.pages.filter(p => pages.includes(p)).join(' ') || 'none left'}\n  routes: ${routes.missing.join(' ') || 'none left'}\n  channels: ${channels.missing.join(' ') || 'none left'}`)
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const { words: [command, ...words], options } = parseArguments(argv)
  switch (command) {
    case 'up': await up(); return 0
    case 'down': await down(); return 0
    case 'record': return record({ dataDir: DATA_DIR, fakeModel: `http://127.0.0.1:${process.env.NEXGILE_DEV_LLM_PORT || 4120}`, apiKey: need(process.env.DEEPSEEK_API_KEY, 'DEEPSEEK_API_KEY'), budgetUsd: budgetUsd() })
    case 'start': {
      const dev = devOf(words[0])
      const place = await startPlace({ dataDir: DATA_DIR, dev, say: line => console.log(line) })
      console.log(`\nSign in at http://localhost:${process.env.NEXGILE_DEV_WEB_PORT || 5180} as ${place.owner} and open ${place.orgSlug}.\nThe code, to read what is true: ${cloneUpstream(DATA_DIR, assignmentOf(dev).main)} and ${cloneUpstream(DATA_DIR, assignmentOf(dev).old)}\nModels: ${MODELS.map(m => `${m.id} (${m.upstream})`).join(', ')}`)
      return 0
    }
    case 'load': console.log(await load(devOf(words[0]), need(words[1], 'main or old'), options.host)); return 0
    case 'status': await status(devOf(words[0])); return 0
    case 'missing': missing(devOf(words[0]), words[1]); return 0
    case 'check': {
      const dev = devOf(words[0])
      if (options.issue && !/^\d+$/.test(options.issue)) throw new UsageError('--issue is a number')
      if (options.commit && spawnSync('git', ['cat-file', '-e', `${options.commit}^{commit}`], { cwd: ROOT }).status !== 0) throw new UsageError(`there is no commit ${options.commit}`)
      save(recordPage(readResults(ROOT, dev), { page: need(words[1], 'the page'), outcome: need(words[2], 'the outcome'), checked: need(words[3], 'what was checked'), ...(options.issue ? { issue: Number(options.issue) } : {}), ...(options.commit ? { commit: options.commit } : {}) }))
      return 0
    }
    case 'unreachable': save(recordUnreachable(readResults(ROOT, devOf(words[0])), need(words[1], 'the route or channel'), need(words[2], 'the reason'))); return 0
    case 'report': {
      const dev = devOf(words[0])
      const file = resultsFile(ROOT, dev).replace(/\.json$/, '.md')
      save(readResults(ROOT, dev))
      writeFileSync(file, report(readResults(ROOT, dev), readState(DATA_DIR).coverage))
      console.log(file)
      return 0
    }
    case undefined: case 'help': console.log(HELP); return command ? 0 : 2
    default: throw new UsageError(`unknown command "${command}"`)
  }
}

if (import.meta.main) {
  // Exit as soon as the command is done: what runs on is detached
  process.exit(await main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`oss:harness: ${error instanceof Error ? error.message : String(error)}${error instanceof UsageError ? '\n\n' + HELP : ''}`)
    return error instanceof UsageError ? 2 : 1
  }))
}
