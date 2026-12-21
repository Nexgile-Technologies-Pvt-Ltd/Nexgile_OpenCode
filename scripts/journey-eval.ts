#!/usr/bin/env bun
/**
 * The eval loop of the whole product: one idea to merged code with a real model, scored, with every screen reviewed.
 * Checks what the run needs, starts the local stack with runner containers when it is not up, runs
 * apps/web/e2e/specs/idea-to-code.nightly.e2e.ts and says where the report is.
 * Docs: apps/web/e2e/README.md, "The idea-to-code eval".
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const JOURNEYS = join(ROOT, 'infra', 'dev', 'fixtures', 'journeys')
const RUNNER_IMAGE = process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev'
const WEB = process.env.NEXGILE_E2E_WEB_URL || `http://localhost:${process.env.NEXGILE_DEV_WEB_PORT || 5180}`

export const HELP = `Usage: bun run eval:journey [scenario] [--baseline] [--headed]

  scenario     a folder of infra/dev/fixtures/journeys/ (default discount-codes)
  --baseline   keep this run's score as the scenario's baseline.json, which the next runs are compared with
  --headed     show the browser

Needs Docker, the runner image (bun run runner:image) and a model's key: DEEPSEEK_API_KEY, or
NEXGILE_E2E_MODEL_PROVIDER with NEXGILE_E2E_MODEL_API_KEY. It spends money: about $0.30 with DeepSeek.
NEXGILE_E2E_MODEL_ID and NEXGILE_E2E_JUDGE_MODEL name other models of the provider.`

export interface JourneyFlags {
  scenario: string
  baseline: boolean
  headed: boolean
  help: boolean
}

export function parseJourneyFlags(argv: readonly string[], scenarios: readonly string[]): JourneyFlags {
  const flags: JourneyFlags = { scenario: 'discount-codes', baseline: false, headed: false, help: false }
  let named = false
  for (const arg of argv) {
    if (arg === '--baseline') flags.baseline = true
    else if (arg === '--headed') flags.headed = true
    else if (arg === '--help' || arg === '-h') flags.help = true
    else if (arg.startsWith('-')) throw new Error(`unknown flag ${arg}`)
    else if (named) throw new Error('one scenario at a time')
    else {
      flags.scenario = arg
      named = true
    }
  }
  if (!flags.help && !scenarios.includes(flags.scenario)) throw new Error(`no scenario "${flags.scenario}" (there is ${scenarios.join(', ')})`)
  return flags
}

/** The provider and its key: the suite's own variables first, then DeepSeek's usual one. Null without a key. */
export function modelEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> | null {
  if (env.NEXGILE_E2E_MODEL_API_KEY) return { NEXGILE_E2E_MODEL_PROVIDER: env.NEXGILE_E2E_MODEL_PROVIDER || 'deepseek', NEXGILE_E2E_MODEL_API_KEY: env.NEXGILE_E2E_MODEL_API_KEY }
  if (env.DEEPSEEK_API_KEY && (env.NEXGILE_E2E_MODEL_PROVIDER || 'deepseek') === 'deepseek') return { NEXGILE_E2E_MODEL_PROVIDER: 'deepseek', NEXGILE_E2E_MODEL_API_KEY: env.DEEPSEEK_API_KEY }
  return null
}

const quiet = (command: string, args: string[]) => spawnSync(command, args, { stdio: 'ignore' }).status === 0
const shown = (args: string[], env: Record<string, string> = {}) => spawnSync('bun', args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } }).status ?? 1

async function answers(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(5_000) })).ok
  } catch {
    return false
  }
}

async function main(argv: string[]): Promise<number> {
  const scenarios = existsSync(JOURNEYS) ? readdirSync(JOURNEYS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []
  let flags: JourneyFlags
  try {
    flags = parseJourneyFlags(argv, scenarios)
  } catch (error) {
    console.error(`eval:journey: ${error instanceof Error ? error.message : String(error)}\n\n${HELP}`)
    return 2
  }
  if (flags.help) {
    console.log(HELP)
    return 0
  }

  const model = modelEnv(process.env)
  const missing = [
    ...(model ? [] : ['a model\'s key: set DEEPSEEK_API_KEY, or NEXGILE_E2E_MODEL_PROVIDER and NEXGILE_E2E_MODEL_API_KEY']),
    ...(!quiet('docker', ['info']) ? ['Docker: it does not answer (bun run cloud:doctor says more)'] : quiet('docker', ['image', 'inspect', RUNNER_IMAGE]) ? [] : [`the runner image ${RUNNER_IMAGE}: build it with \`bun run runner:image\``]),
  ]
  if (!model || missing.length > 0) {
    console.error(`eval:journey needs:\n${missing.map((m) => `- ${m}`).join('\n')}`)
    return 2
  }

  // the model's key goes to the suite alone, never to the stack
  const runners = { NEXGILE_DEV_RUNNERS: 'provider' }
  if (!(await answers(WEB))) {
    const started = shown(['run', 'cloud:dev', '--detach', '--web=dist'], runners)
    if (started !== 0) return started
  }
  // Playwright runs in Node, which reads a machine's proxy only when told to
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy ? { NODE_USE_ENV_PROXY: '1' } : {}
  return shown(
    ['run', 'test:e2e:web', '--', 'specs/idea-to-code.nightly.e2e.ts', '--project=chromium', '--trace', 'off', ...(flags.headed ? ['--headed'] : [])],
    { ...proxy, ...runners, ...model, NEXGILE_E2E_JOURNEY: flags.scenario, ...(flags.baseline ? { NEXGILE_E2E_JOURNEY_BASELINE: '1' } : {}) },
  )
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
