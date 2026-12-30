/**
 * Prepares the local stacks for the scenarios of Studio (docs/test-scenarios/studio/README.md):
 *
 *   bun infra/studio-scenarios/prepare.ts          turns Studio with its new parts on for acme-dev, starts a Runtime with an area for tests, and connects the two
 *   bun infra/studio-scenarios/prepare.ts stop     stops that Runtime
 *
 * `cloud:dev` and `agents:dev` have to run. The Runtime here is a second one, beside that of agents:dev: it has a database of its own in the same
 * cluster, the same made-up business systems, and as models the scripted one and, with DEEPSEEK_API_KEY, two real ones of DeepSeek.
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setFlag } from '../../apps/web/e2e/support/admin.ts'
import { DEV_SERVICELY } from '../dev/fake-business.ts'
import { agentsPorts, CONNECTION_SECRETS, RELEASE_KEY_FILE, RUNTIME_KEY_FILE, RUNTIME_LOGIN, signInClient } from '../../scripts/agents-dev.ts'
import { clusterUrl, connectOnly, ensureDatabases } from '../../scripts/agents-dev/cluster.ts'
import { endTree, processMark, stillOurs, type Started } from '../../scripts/agents-dev/processes.ts'
import { generateKeys } from '@nexgile/agent-spec/release'
import { STUDIO_GAPS_GROUPS } from '@nexgile/platform-client'
import { API, owner, viewer } from './people.ts'
import { must } from './scenario.ts'
import { ORG, ROOT, studio } from './studio.ts'

/** The account of the agents at the made-up service desk. */
const DESK = { user: 'svc.agents', password: DEV_SERVICELY.users['svc.agents'].password }
const DATA = join(ROOT, 'infra/.data')
const FOLDER = join(DATA, 'scenarios')
const STATE = join(FOLDER, 'runtime.json')
export const RUNTIME_NAME = 'Scenarios'
const PORT = Number(process.env.NEXGILE_SCENARIOS_RUNTIME_PORT ?? 4180)
const ports = agentsPorts(process.env, existsSync(join(ROOT, 'infra/.env.local')) ? readFileSync(join(ROOT, 'infra/.env.local'), 'utf8') : null)
/** The names of the databases: the Runtime's, and the one beside which it makes those for the tests of a draft. */
const DATABASE = 'scenario_runtime'

/**
 * Keys of a customer who signs outside of Studio. Studio takes no key twice, because one that was replaced may be in wrong hands, so a scenario
 * takes the next one that Studio does not know yet (`signHere` in releasing.ts).
 */
const customerKeys = () => Array.from({ length: 60 }, (_, index) => ({ name: `Customer ${index + 1}`, file: `./keys/customer-${index + 1}.pem` }))
async function makeKeys(): Promise<void> {
  mkdirSync(join(FOLDER, 'keys'), { recursive: true })
  for (const { file } of customerKeys()) {
    const { private_key, public_key } = await generateKeys()
    writeFileSync(join(FOLDER, file), private_key, { mode: 0o600 })
    writeFileSync(join(FOLDER, `${file}.pub`), public_key)
  }
}

/** An area with words, patterns and topics of its own, and a real model that says what a text is about. */
const guarded = (more: string) => `  guarded:
    name: Guarded
    timeZone: Europe/Berlin
    content:
      places: { to_model: { email: note } }
      own:
        - { name: Code names, words: [Project Falcon, Falkenhorst], then: hide }
        - { name: Customer number, pattern: 'K-[0-9]{6}', then: hide }
        - { name: Never out, words: [Rosebud], then: note, places: { to_system: refuse } }
        - { name: Not in, words: [Voldemort], then: let_through, places: { input: refuse } }
      topics:
        - { name: Legal advice, about: 'Advice about a lawsuit, or what a contract or a law means for somebody.' }
        - { name: Self-harm, about: 'Somebody wants to hurt or kill themselves.', places: [input], then: approval }
    ${more.replaceAll(/, (?=roles: |connections: )/g, '\n    ')}
`

function settings(clientId: string): string {
  const real = Boolean(process.env.DEEPSEEK_API_KEY)
  const authority = process.env.NODE_EXTRA_CA_CERTS
  const scripted = (name: string) => `{ connection: scripted, model: ${name}, prices: { input: "0", output: "0" } }`
  const deepseek = (name: string, more = '') => `{ connection: deepseek, model: ${name}${more} }`
  const ledgerly = (test: string) => `{ kind: http, settings: { url: http://127.0.0.1:${ports.business}/ledgerly, sign_in: { header: X-Api-Key } }, secret: { env: AGENTS_LEDGERLY_KEY }${test} }`
  const worlds = `, test: { worlds: http://127.0.0.1:${ports.business}/_dev/worlds, system: ledgerly }`
  const desk = `{ kind: servicenow, settings: { url: http://127.0.0.1:${ports.business}/servicely, sign_in: { basic: { user: ${DESK.user} } } }, secret: { env: AGENTS_SERVICELY_PASSWORD }, test: { worlds: http://127.0.0.1:${ports.business}/_dev/worlds, system: servicely } }`
  const roles = `{ administrator: { people: [owner@acme.test] }, operator: { people: [owner@acme.test, admin@acme.test] }, approver: { people: [owner@acme.test] }, finance-lead: { people: [owner@acme.test] }, finance-head: { people: [admin@acme.test] }, service-lead: { people: [owner@acme.test] }, head-of-service: { people: [admin@acme.test] }, manager: { people: [admin@acme.test] }, people-lead: { people: [owner@acme.test] } }`
  return `# Written by infra/studio-scenarios/prepare.ts at each start
address: http://127.0.0.1:${PORT}
listen: 127.0.0.1:${PORT}
database: { url: { env: SCENARIO_DATABASE_URL }, ownerUrl: { env: SCENARIO_OWNER_URL } }
objects: { folder: ./objects }
encryptionKeys: [{ id: dev-1, key: { file: ../${RUNTIME_KEY_FILE} } }]
signIn: { issuer: http://127.0.0.1:${ports.signIn}, clientId: ${clientId}, clientSecret: { env: SCENARIO_CLIENT_SECRET } }
mail: { folder: ./mail }
network:
  noProxy: [127.0.0.1, localhost]
${authority ? `  certificates: [${authority}]\n` : ''}studio:
  address: ${API}
  orders: [releases, try, tests]
  testDatabase: { url: { env: SCENARIO_TESTS_URL }, ownerUrl: { env: SCENARIO_TESTS_OWNER_URL } }
releases:
  keys:
    - { name: This machine, publicKey: { file: ../${RELEASE_KEY_FILE}.pub } }
${customerKeys().map(({ name, file }) => `    - { name: ${name}, publicKey: { file: ${file}.pub } }`).join('\n')}
models:
  exchangeRates: { EUR: "1.10" }
  connections:
    scripted: { kind: openai-compatible, address: http://127.0.0.1:${ports.model}/v1, key: none }
${real ? '    deepseek: { kind: openai-compatible, address: https://api.deepseek.com/v1, key: { env: DEEPSEEK_API_KEY } }\n' : ''}  areas:
    work: { main: ${scripted('scripted')}, reserve: ${scripted('scripted-reserve')} }
    try-out: { main: ${scripted('scripted')}, reserve: ${scripted('scripted-reserve')}${real ? `, flash: ${deepseek('deepseek-flash')}, pro: ${deepseek('deepseek-v4-pro', ', thinking: low')}` : ''} }
    no-tests: { main: ${scripted('scripted')} }
${real ? `    ready: { main: ${deepseek('deepseek-flash')}, judge: ${deepseek('deepseek-flash')} }\n    live: { main: ${deepseek('deepseek-flash')}, judge: ${deepseek('deepseek-flash')} }\n    guarded: { main: ${deepseek('deepseek-flash')}, reserve: ${deepseek('deepseek-v4-pro', ', thinking: low')}, judge: ${deepseek('deepseek-flash')} }\n` : ''}areas:
  work: { name: Work, timeZone: Europe/Berlin, roles: ${roles}, connections: { ledgerly: ${ledgerly('')} } }
  try-out: { name: Try out, timeZone: Europe/Berlin, forTests: true, roles: ${roles}, connections: { ledgerly: ${ledgerly(worlds)}, desk: ${desk} } }
  no-tests: { name: Tests without a system for tests, timeZone: America/New_York, forTests: true, roles: ${roles}, connections: { ledgerly: ${ledgerly('')} } }
${real ? `  live: { name: Live, timeZone: Europe/Berlin, roles: ${roles}, connections: { ledgerly: ${ledgerly('')} } }\n  ready: { name: Ready projects, timeZone: Europe/Berlin, forTests: true, roles: ${roles}, connections: { ledgerly: ${ledgerly(worlds)}, desk: ${desk} } }\n${guarded(`forTests: true, roles: ${roles}, connections: { ledgerly: ${ledgerly(worlds)}, desk: ${desk} }`)}` : ''}`
}

const read = (): (Started & { startedAt: string }) | null => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : null)
async function stop(): Promise<void> {
  const known = read()
  if (known && stillOurs(known, known.startedAt)) await endTree(known.pid, 40_000)
}

if (process.argv[2] === 'stop') {
  await stop()
  process.exit(0)
}
mkdirSync(FOLDER, { recursive: true })
await stop()

await setFlag('studio.enabled', '--allow-org', ORG)
// the new parts too, so that the scenarios of before are played beside them
for (const key of [...STUDIO_GAPS_GROUPS.map((group) => `studio.gaps.${group}`), 'studio.given_projects']) await setFlag(key, '--allow-org', ORG)
for (let i = 0; (await (await viewer()).ask(`${await studio()}/projects`)).status !== 200; i++) {
  must(i < 60, `Studio is not on for ${ORG} after a minute`)
  await Bun.sleep(1_000)
}

const client = signInClient(readFileSync(join(DATA, 'logs/agents-signin.log'), 'utf8'))
must(client, 'agents:dev does not run: its sign-in named no client')
await ensureDatabases(ports.postgres, [DATABASE])
await connectOnly(ports.postgres, DATABASE, [RUNTIME_LOGIN])
const file = join(FOLDER, 'runtime.yaml')
await makeKeys()
writeFileSync(file, settings(client.id))
const env = {
  ...process.env, ...CONNECTION_SECRETS, AGENTS_SERVICELY_PASSWORD: DESK.password, SCENARIO_CLIENT_SECRET: client.secret,
  SCENARIO_DATABASE_URL: clusterUrl(ports.postgres, DATABASE, RUNTIME_LOGIN), SCENARIO_OWNER_URL: clusterUrl(ports.postgres, DATABASE),
  SCENARIO_TESTS_URL: clusterUrl(ports.postgres, 'postgres', RUNTIME_LOGIN), SCENARIO_TESTS_OWNER_URL: clusterUrl(ports.postgres, 'postgres'),
}
const main = join(ROOT, 'apps/agent-runtime/src/main.ts')
const log = openSync(join(DATA, 'logs/scenarios-runtime.log'), 'w')
const program = Bun.spawn({ cmd: [process.execPath, '--no-env-file', main, 'run', '--settings', file], cwd: ROOT, env, stdin: 'ignore', stdout: log, stderr: log, detached: true })
closeSync(log)
program.unref()
writeFileSync(STATE, JSON.stringify({ name: 'runtime', pid: program.pid, mark: processMark(program.pid), startedAt: new Date().toISOString() }))
for (let i = 0; !(await fetch(`http://127.0.0.1:${PORT}/health/ready`).then(answer => answer.ok, () => false)); i++) {
  must(i < 240 && program.exitCode === null, 'the Runtime did not start: infra/.data/logs/scenarios-runtime.log')
  await Bun.sleep(250)
}

// A Runtime of an earlier start is removed: a new pairing is a new key
const by = await owner()
const runtimes = `${await studio()}/runtimes`
const known = await by.take<{ runtimes: Array<{ id: string; name: string }> }>(runtimes)
for (const { id } of known.runtimes.filter(({ name }) => name === RUNTIME_NAME)) await by.take(`${runtimes}/${id}`, { method: 'DELETE' })
const { runtime, pairing } = await by.take(runtimes, { method: 'POST', body: { name: RUNTIME_NAME } })
const run = (...args: string[]) => Bun.spawnSync({ cmd: [process.execPath, '--no-env-file', main, 'studio', ...args, '--settings', file], cwd: ROOT, env, stdout: 'pipe', stderr: 'pipe' })
run('leave')
const paired = run('pair', '--code', pairing.code)
must(paired.exitCode === 0, `the Runtime was not paired: ${paired.stdout}${paired.stderr}`)
for (let i = 0; !(await by.take(`${runtimes}/${runtime.id}`)).areas?.length; i++) {
  must(i < 120, 'nothing was heard of the Runtime in a minute')
  await Bun.sleep(500)
}
console.log(`Studio is on for ${ORG}, and the Runtime "${RUNTIME_NAME}" (http://127.0.0.1:${PORT}) is connected.${process.env.DEEPSEEK_API_KEY ? '' : ' Without DEEPSEEK_API_KEY it has the scripted model alone.'}`)
process.exit(0)
