/**
 * One of several Runtimes of a large company as a program, for the walks in apps/web/e2e/studio (walk-administrator, walk-content-rules): the real program
 * with its Console, an area for work and one for the tests of drafts, the made-up finance system, a sign-in service with the test people, and
 * a model that follows a script and reads the letters of the template "Refund from a letter". It has a database of its own on the server of
 * TEST_DATABASE_URL, which goes with it.
 *
 *     bun apps/agent-runtime/src/__tests__/company-runtime-program.ts <what, as JSON>
 *
 * With `talks` people also talk with an agent there (the deed `helpdesk`), and a server of the company is asked about everything that leaves.
 * With `judges` a model says in both areas which rules in words a text breaks, and to which topics it belongs: the made-up one knows the words that stand
 * there, and with an `address` it is a real one, for a walk by hand.
 *
 * It says "ready" with its address when it is connected. Then it takes a line for each deed of `DEEDS`, `<name> <number> <JSON>`, and says
 * `did <number>` with what came of it. It ends with SIGTERM.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DEV_LEDGERLY, startFakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { startFakeSignIn } from '../../../../infra/dev/fake-sign-in.ts'
import { asksForRules, asksForTopics, brokenRulesFor, COMPANY_SECRET, companyServer, type KnowsTopics, topicsFor } from '@nexgile/agent-runtime/testing'
import { readsLetters, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { readSettings } from '../settings.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { freePort } from './free-port.ts'
import { helpdeskIn } from './helpdesk.ts'
import { createInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

/** `rules`: words of a sentence that is against a rule, as a pattern, by the name of the rule. */
interface Judges { rules: Record<string, string>; topics: KnowsTopics; address?: string; model?: string }
const { studio, code, publicKey, area, name, timeZone, keepsBack = [], talks = false, judges = null } = JSON.parse(process.argv[2] ?? '{}') as
  { studio: string; code: string; publicKey: string; area: string; name: string; timeZone: string; keepsBack?: string[]; talks?: boolean; judges?: Judges | null }
if (!studio || !code || !publicKey || !area) throw new Error('Needed: the address of Studio, a pairing code, the public key of the releases and the area.')

const [business, port] = [await startFakeBusiness({ port: 0 }), await freePort()]
const signIn = await startFakeSignIn({
  clientId: 'agents', clientSecret: 'hidden-word', license: null,
  users: [['owner', 'Olivia Owner'], ['admin', 'Adam Admin'], ['editor', 'Eddie Editor'], ['member', 'Mia Member'], ['viewer', 'Victor Viewer']].map(([who, name]) => ({ email: `${who}@acme.test`, name: name! })),
})
const model = startScriptedModel()
/** What the model has read, for a walk that looks for a word there. */
const heard: string[] = []
/** What the agent of the help desk says next, in the place of what it says always. */
let nextWords: string | null = null
let judgeIsAway = false
const knownRules = Object.fromEntries(Object.entries(judges?.rules ?? {}).map(([name, source]) => [name, new RegExp(source, 'i')]))
model.script = (request) => {
  if (judgeIsAway && (asksForRules(request.system) || asksForTopics(request.system))) return { refuses: 401 }
  if (asksForRules(request.system)) return { says: brokenRulesFor(request.asked[0]!, knownRules) }
  if (asksForTopics(request.system)) return { says: topicsFor(request.asked[0]!, judges?.topics ?? {}) }
  heard.push([request.system, ...request.asked, ...request.answers].join('\n'))
  // it says again what a person at the help desk has written last
  return request.system.includes('help desk') ? { says: nextWords ?? `You wrote: ${request.asked.at(-1)}` } : readsLetters(request)
}
/** The company's own check: a customer to whom nothing goes, and one about whom a person decides. */
let isAway: 'for_actions' | null = null
const exportControl = await companyServer(({ value, tool }) => {
  if (isAway && tool?.kind === 'action') throw new Error('It is away.')
  const text = JSON.stringify(value)
  return text.includes('Sperberhof') ? { decision: 'stop', reason: 'Nothing goes to Sperberhof.' } : text.includes('Kranichfeld') ? { decision: 'ask', reason: 'Somebody has to look at Kranichfeld.' } : { decision: 'go_on' }
})
/** Whom an alert calls: what came is kept as it came. */
const calls: unknown[] = []
const onCall = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (request) => (calls.push(await request.json()), Response.json({})) })

const ledgerly = (more = '') => `connections: { ledgerly: { kind: http, settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY }${more} } }`
const priced = (id: string) => `    ${id}: { ${['main', ...(talks ? ['reserve'] : [])].map((role, n) => `${role}: { connection: made-up, model: made-up-${n + 1}, prices: ${talks ? '{ input: "5.00", output: "25.00" }' : '{ input: "25.00", output: "50.00" }'} }`).join(', ')}${judges ? `, judge: { connection: judges, model: ${judges.model ?? 'made-up-judge'}, prices: { input: "0.10", output: "0.40" } }` : ''} }`
let text = ''
const t = await createInstallation((sound) => `${sound.slice(0, sound.indexOf('studio:'))
  .replace('https://tools.example.com/agents', `http://127.0.0.1:${port}/agents`)
  .replace('listen: 127.0.0.1:0', `listen: 127.0.0.1:${port}`)
  .replace('https://sign-in.example.com', signIn.issuer)}studio:
  address: ${studio}
  orders: [releases, try, tests, rules]
  contentRules: true${talks ? '\n  tellsConsole: true' : ''}
  keepsBack: [${keepsBack.join(', ')}]
  testDatabase: { url: { env: TESTS_URL }, ownerUrl: { env: TESTS_OWNER_URL } }
network: { noProxy: [127.0.0.1] }
releases:
  keys:
    - { name: Nordwerk, publicKey: { file: ./studio-key.pem } }
    - { name: test, publicKey: { file: ./release-key.pem } }
${talks ? `checks:\n  exports: { kind: http, name: Export control, url: "${exportControl.url}", requireTls: false, secret: { env: CHECK_SECRET } }\n` : ''}areas:
  ${area}:
    name: ${name}
    timeZone: ${timeZone}
    features: [alerts, budgets, quality, settings, connections, usage${talks ? ', chat, files, answer_sources, runs' : ''}${judges ? ', organization_rules, programs' : ''}]${talks ? '\n    checks: { exports: { places: [to_system], away: ask } }' : ''}
    roles: { administrator: { people: [admin@acme.test] }, auditor: { people: [viewer@acme.test] } }
    ${ledgerly()}
  try-out:
    name: Try-out
    timeZone: ${timeZone}
    roles: { administrator: { people: [admin@acme.test] } }
    forTests: true${judges ? '\n    features: [organization_rules]' : ''}
    ${ledgerly(`, test: { worlds: "${business.url}/_dev/worlds", system: ledgerly }`)}
models:
  exchangeRates: { EUR: "1.10" }
  connections: { made-up: { kind: openai-compatible, address: "${model.url}", key: none }${judges ? `, judges: { kind: openai-compatible, address: "${judges.address ?? model.url}", key: none }` : ''} }
  areas:
${[area, 'try-out'].map(priced).join('\n')}
`)
writeFileSync(join(t.folder, 'studio-key.pem'), publicKey)
const beside = (url: string) => Object.assign(new URL(url), { pathname: '/postgres' }).href
const env = { ...t.env, LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk, CHECK_SECRET: COMPANY_SECRET, TESTS_URL: beside(t.env.DB_URL!), TESTS_OWNER_URL: beside(t.env.DB_OWNER_URL!) }
Object.assign(t.env, env)
t.settings((made) => (text = made))
const file = join(t.folder, 'runtime.yaml')
writeFileSync(file, text)

let program: Program | null = null
const start = async () => void (program = await t.start({ env, fetch: globalThis.fetch }, readSettings(file, env)))
/** Somebody of this Runtime who does by program what the walk does not look at. */
let helper: TestCaller
const ask = async (method: string, path: string, body?: unknown) => {
  const answer = await call(program!, helper, method, `/api/v1/areas/${area}${path}`, body)
  if (answer.status >= 300) throw new Error(`${method} ${path} answers ${answer.status}: ${JSON.stringify(answer.body)}`)
  return answer.body
}
const mails = () => {
  const folder = join(t.folder, 'mail')
  return existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.txt')).toSorted().map((name) => readFileSync(join(folder, name), 'utf8')) : []
}

const DEEDS: Record<string, (input: any) => Promise<unknown>> = {
  /** The newest release of a package that Studio offers comes in and works. `sponsor`: the email of who answers for it. */
  async install({ package: wanted, version }: { package: string; version?: string }) {
    let digest = ''
    await until(`the release ${wanted} ${version ?? ''} comes from Studio`, async () => {
      const { releases } = await ask('GET', '/studio/releases')
      digest = (releases as Array<{ digest: string; package: string; version: string }>).find((one) => one.package === wanted && (version === undefined || one.version === version))?.digest ?? ''
      return digest !== ''
    }, 60_000)
    const { release } = await ask('POST', `/studio/releases/${digest}/install`)
    const identity = { sponsor: helper.id, until: new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' } }
    for (const who of [`workflow/${wanted}/refund`, `agent/${wanted}/letter-reader`]) await ask('PUT', `/identities/${who}`, identity)
    await ask('POST', `/releases/${release.id}/activate`, { reason: 'Its tests passed.' })
    return { id: release.id, version: release.version }
  },
  /** A letter comes in. It answers with the run as it is when it asks a person or is over. */
  async letter({ invoice = 'inv-1001', amount, customer = 'cus-1001', words = '' }: { invoice?: string; amount: string; customer?: string; /** At its end. */ words?: string }) {
    const { runId } = await ask('POST', '/workflows/refund/runs', { input: { letterId: `letter-${crypto.randomUUID().slice(0, 8)}`, customerId: customer, letter: `The chairs of invoice ${invoice} arrived broken. I want my ${amount} euros back.${words && ` ${words}`}` } })
    let state = ''
    let asks = false
    await until('it asks a person, waits, or is over', async () => {
      state = (await ask('GET', `/runs/${runId}`)).state
      // in the record, because the helper has no role that would see it in the inbox
      asks = (await ask('GET', `/runs/${runId}/events?limit=500`)).events.some(({ event }: { event: { type: string } }) => event.type === 'approval.asked')
      return asks || ['done', 'failed', 'canceled', 'waiting'].includes(state)
    })
    return { runId, state, asks }
  },
  ask: ({ method, path, body }: { method: string; path: string; body?: unknown }) => ask(method, path, body),
  /** The agent of the help desk works there, and everybody with a role of an employee can talk with it. */
  helpdesk: async () => void (await helpdeskIn(program!, { models: { main: 'made-up-1', reserve: 'made-up-2' } }, area)),
  /** The words that the model has read since the last time. */
  heard: async () => heard.splice(0),
  /** The company's check does not answer any more, to nothing or only about actions, or it does again. */
  check: async ({ away }: { away: 'for_all' | 'for_actions' | null }) => {
    exportControl.fails('gone', away === 'for_all' ? Number.POSITIVE_INFINITY : 0)
    isAway = away === 'for_actions' ? away : null
  },
  /** What the agent of the help desk says from now on, whatever somebody writes. Null: it repeats what they wrote. */
  says: async ({ words }: { words: string | null }) => void (nextWords = words),
  /** The model that judges does not answer any more, or it does again. */
  judge: async ({ away }: { away: boolean }) => void (judgeIsAway = away),
  mails: async () => mails(),
  calls: async () => calls,
  onCall: async () => ({ address: `${onCall.url.origin}/agents` }),
  /** The Runtime stands still, as when its server is away, and comes back with `start`. */
  stop: async () => void (await program!.stop()),
  start,
  settingsFile: async () => ({ settingsFile: text }),
  /** Somebody writes the settings file anew, as pairs of what stands there and what comes in its place, and starts the Runtime again. */
  settings: async ({ change }: { change: Array<[string, string]> }) => {
    for (const [from, to] of change) {
      if (text.split(from).length !== 2) throw new Error(`The settings file has "${from}" ${text.split(from).length - 1} times.`)
      text = text.replace(from, () => to)
    }
    writeFileSync(file, text)
    await program!.stop()
    await start()
  },
  /** Where a word stands: the tables of the database, the log of the program and the files of its folder. */
  async find({ word }: { word: string }) {
    const columns = (await t.owner`
      select table_name as "table", column_name as "column", data_type as type from information_schema.columns
      where table_schema = 'public' and (data_type in ('text', 'character varying', 'json', 'jsonb', 'bytea') or udt_name in ('_text', '_varchar'))`) as Array<{ table: string; column: string; type: string }>
    const found: string[] = []
    for (const [table, those] of Map.groupBy(columns, (one) => one.table)) {
      const any = those.map(({ column, type }) => (type === 'bytea' ? `position(convert_to($1, 'UTF8') in "${column}") > 0` : `position(lower($1) in lower("${column}"::text)) > 0`)).join(' or ')
      const [row] = (await t.owner.unsafe(`select exists (select 1 from "${table}" where ${any}) as there`, [word])) as Array<{ there: boolean }>
      if (row!.there) found.push(table)
    }
    if (JSON.stringify(t.lines).includes(word)) found.push('the log')
    for (const name of readdirSync(t.folder, { recursive: true, withFileTypes: true })) if (name.isFile() && readFileSync(join(name.parentPath, name.name)).includes(word)) found.push(name.name)
    return found
  },
  /** As if today had been that day, which is over, for the numbers of the days (GRD-1): a report is only about days that are over. */
  dayOver: async ({ day }: { day: string }) => {
    await until('today is counted', async () => ((await t.owner`select count(*)::int as days from proof_days where area_id = ${area} and counts is not null and facts is not null`) as Array<{ days: number }>)[0]!.days > 0, 60_000)
    await t.owner`delete from proof_days where day < (select max(day) from proof_days)`
    await t.owner`update proof_days set day = ${day}::date, is_whole = true, version = version + 1`
  },
  log: async ({ word }: { word: string }) => t.lines.filter(({ event }) => event.includes(word)),
}

let isStopping = false
async function stop(exit: number): Promise<void> {
  if (isStopping) return
  isStopping = true
  await t.drop()
  await Promise.all([business.stop(), model.stop(), signIn.close(), onCall.stop(true), exportControl.stop()])
  process.exit(exit)
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void stop(0))
try {
  await start()
  const failed = await studioCommand(readStudioCommand(['pair', '--code', code])!, readSettings(file, env), { out: () => {}, err: (line) => console.error(line) }, env)
  if (failed) await stop(failed)
  helper = await addPerson(program!, 'Hanna Helper', { [area]: ['operator', 'administrator'] }, { email: 'hanna@acme.test' })
  console.log(`ready ${JSON.stringify({ address: `http://127.0.0.1:${port}/agents`, signIn: signIn.issuer })}`)
  for await (const line of createInterface({ input: process.stdin })) {
    const [, deed = '', number = '', input = '{}'] = /^(\S+) (\d+) (.*)$/.exec(line) ?? []
    // side by side: a deed can wait for what another one does
    void Promise.resolve(DEEDS[deed]?.(JSON.parse(input)) ?? Promise.reject(new Error(`There is no deed "${deed}".`)))
      .then((did) => ({ did: did ?? null }), (err: unknown) => ({ failed: err instanceof Error ? err.message : String(err) }))
      .then((said) => console.log(`did ${number} ${JSON.stringify(said)}`))
  }
} catch (err) {
  console.error(err)
  await stop(1)
}
