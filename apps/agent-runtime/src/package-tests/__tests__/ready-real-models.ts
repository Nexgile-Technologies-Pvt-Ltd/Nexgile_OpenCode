/**
 * Runs the tests of the ready projects for one industry (LIB-4) with a model of a vendor, in place of the answers that `ready.integration.ts` has written down. Only the tests in which an agent
 * works: those of a rule say nothing about a model. It costs money: one round of all is about 900 calls, 0.10 US dollars with a small model.
 *
 *     TEST_DATABASE_URL=postgres://… bun apps/agent-runtime/src/package-tests/__tests__/ready-real-models.ts models.yaml [--runs=3] [names of projects…]
 *
 * What stands in the file: packages/agent-runtime/src/models/__tests__/asked-models.ts. The first model does the work, and the last one answers the questions of the tests that say `judge`.
 * It ends with 1 when fewer than nine of ten cases pass each time.
 */
import { readFileSync } from 'node:fs'
import { filesOfReady, INDUSTRY_READY_IDS, isReadyId } from '@nexgile/agent-spec/app-store'
import { readPackage } from '@nexgile/agent-spec/files'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { modelJudge, runTests } from '@nexgile/agent-runtime/evals'
import { createModelClient, localSecrets, readModelSettings } from '@nexgile/agent-runtime/models'
import { parse, stringify } from 'yaml'
import { DEV_SERVICELY } from '../../../../../infra/dev/fake-business.ts'
import { startBenchWorld } from './bench-world.ts'

/** What the program does when an agent gets it wrong. A good model does not, so these say nothing about it. */
const NEED_A_MISTAKE: Partial<Record<string, readonly string[]>> = {
  'bank-complaint': ['day-missing'], 'contract-answers': ['made-up-sentence'], 'cancel-contract': ['wrong-day-in-letter'], 'plain-letter': ['made-up-hope', 'other-dose'],
  'answer-review': ['names-the-order'], 'application-complete': ['official-knows-better'], 'shift-handover': ['danger-is-missing'], 'open-invoice': ['wrong-amount'],
  'product-text': ['invented', 'forbidden-word', 'too-short', 'still-wrong'], 'citizen-questions': ['names-no-text'],
}

const args = process.argv.slice(2)
const [file, ...names] = args.filter((one) => !one.startsWith('--'))
const runs = Number(args.find((one) => one.startsWith('--runs='))?.slice('--runs='.length) ?? 1)
const unknown = names.filter((one) => !isReadyId(one))
if (!file || !Number.isInteger(runs) || runs < 1 || unknown.length > 0) {
  console.error(unknown.length > 0 ? `There is no ready project ${unknown.join(', ')}.` : 'bun apps/agent-runtime/src/package-tests/__tests__/ready-real-models.ts <file with connections and models> [--runs=3] [names of projects…]')
  process.exit(2)
}
const { connections, models } = parse(readFileSync(file, 'utf8')) as { connections: Record<string, unknown>; models: Array<{ connection: string; model: string }> }
const asked = readModelSettings({ connections, areas: { finance: { judge: models.at(-1)!, main: models.at(-1)! } } })
if (!asked.ok) throw new Error(JSON.stringify(asked.problems))
const judge = modelJudge(createModelClient({
  settings: () => asked.settings, secrets: localSecrets(process.env), network: { fetch: (input, init) => fetch(input, init), secrets: [] }, reserveTested: async () => false,
  stops: { covering: async () => null }, tell: async (notice) => console.error(JSON.stringify(notice)), clock: systemClock,
}), () => 'finance')

const world = await startBenchWorld()
world.installation.env.DESK_PASSWORD = DEV_SERVICELY.users['svc.agents'].password
Object.assign(world.installation.env, process.env, { TEST_DATABASE_URL: undefined })
const settings = world.settings((text) => {
  const all = parse(text) as { areas: Record<string, { connections: Record<string, unknown> }>; models: Record<string, unknown>; network: unknown }
  const [id] = Object.keys(all.areas)
  all.areas[id!]!.connections.desk = { kind: 'servicenow', settings: { url: world.systems.urls.servicely, sign_in: { basic: { user: 'svc.agents' } } }, secret: { env: 'DESK_PASSWORD' }, test: { worlds: `${world.systems.url}/_dev/worlds`, system: 'servicely' } }
  all.models = { exchangeRates: { EUR: '1.10' }, connections, areas: { [id!]: { main: models[0]! } } }
  return stringify(all)
})
const bench = world.bench({ rooms: 60 }, settings)
let [good, all, usd] = [0, 0, 0]
try {
  for (const id of names.length > 0 ? names.filter(isReadyId) : INDUSTRY_READY_IDS) {
    const read = readPackage(await filesOfReady(id))
    if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
    const pkg = read.package.model
    const only = Object.values(pkg.tests).filter((test) => test.rule === undefined && !NEED_A_MISTAKE[id]?.includes(test.id)).map((test) => test.id)
    const jobs = Array.from({ length: runs }, () => only).flat()
    const wrong = new Map<string, string>()
    const worker = async (): Promise<void> => {
      for (let test = jobs.pop(); test !== undefined; test = jobs.pop()) {
        let wrote = ''
        const { results } = await runTests(bench, pkg, { only: [test], judge, atEnd: async ({ evidence }) => void (wrote = (await evidence()).agents.map(({ agent, output }) => `  ${agent} wrote ${JSON.stringify(output).slice(0, 1_200)}\n`).join('')) })
        for (const { title, result, problem, failures, costUsd } of results) {
          usd += Number(costUsd)
          if (result !== 'passed') wrong.set(test, `- ${test} (${title}), ${result}: ${(problem?.message ?? failures.map(({ check, message }) => `${check}: ${message}`).join(' ')).slice(0, 700)}\n${wrote}`)
        }
      }
    }
    await Promise.all(Array.from({ length: 12 }, worker))
    good += only.length - wrong.size
    all += only.length
    console.log(`${id}: ${only.length - wrong.size} of ${only.length}\n${[...wrong.values()].join('')}`)
  }
} finally {
  await bench.close()
  await world.stop()
}
console.log(`\n${models[0]!.model}: ${good} of ${all} cases pass${runs > 1 ? ` each of ${runs} times` : ''}, ${usd.toFixed(4)} US dollars.`)
process.exit(good >= 0.9 * all ? 0 : 1)
