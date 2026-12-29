/**
 * The Runtime of a factory that works with a ready project of Studio's app store (LIB, #1976), as a program for apps/web/e2e/studio/walk-library.e2e.ts and for a walk by hand: the real program
 * with an area for work and one for the tests of drafts, a sign-in service with the test people, and a model that gives the answers which the tests of the project come with.
 *
 *     bun apps/agent-runtime/src/__tests__/library-runtime-program.ts '{"studio": "…", "code": "…", "publicKey": "…"}'
 *
 * It says "ready" with its address when it is connected. Then a line `<deed> <number> <JSON>` on its input does one of DEEDS, and it says `did <number>` with what came of it. It ends with SIGTERM.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import { readPackage } from '@nexgile/agent-spec/files'
import { startFakeSignIn } from '../../../../infra/dev/fake-sign-in.ts'
import { sayingWhatAGoodModelSays, saysOf } from '../package-tests/__tests__/ready-says.ts'
import { type Script, startScriptedModel, type ToolCall } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { readSettings } from '../settings.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { freePort } from './free-port.ts'
import { createInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const { studio, code, publicKey } = JSON.parse(process.argv[2] ?? '{}') as { studio: string; code: string; publicKey: string }
if (!studio || !code || !publicKey) throw new Error('Needed: the address of Studio, a pairing code and the public key of the releases.')

const READY = 'machine-stop'
const read = readPackage(await filesOfReady(READY))
if (!read.ok) throw new Error('The ready project cannot be read.')
const [model, port] = [startScriptedModel(), await freePort()]
const answers = sayingWhatAGoodModelSays(read.package.model, saysOf(READY))
/** The same model judges: whether somebody is kept from under the press, and whether the first step switches the machine off. */
const judges: Script = ({ asked }) => {
  const read = asked.join('\n')
  const yes = /keep people away/.test(read) ? read.includes('Do not go under the press') : /first step/.test(read) && /"steps":\s*\[\s*"Switch the press off/.test(read)
  return { says: { reason: yes ? 'The steps say so.' : 'The steps do not say so.', yes } }
}
/** What agents read in a skill that their company gave them. */
const skillsRead: string[] = []
/** An agent with a skill opens it, then a file of it, and only then does its work. */
const OPENS: ToolCall[] = [{ tool: 'read-skill', input: { name: 'shift-notes' } }, { tool: 'read-skill', input: { name: 'shift-notes', file: 'examples/good.md' } }]
const works: Script = (asked) => {
  if (!asked.tools.includes('read-skill')) return answers(asked)
  if (asked.answers.length < OPENS.length) return OPENS[asked.answers.length]!
  if (asked.answers.length === OPENS.length) skillsRead.push(...asked.answers)
  return answers({ ...asked, answers: asked.answers.slice(OPENS.length) })
}
model.script = (asked) => (asked.system.startsWith('You check the work') ? judges(asked) : works(asked))
const signIn = await startFakeSignIn({
  clientId: 'agents', clientSecret: 'hidden-word', license: null,
  users: [['owner', 'Olivia Owner'], ['admin', 'Adam Admin'], ['editor', 'Eddie Editor'], ['member', 'Mia Member'], ['viewer', 'Victor Viewer']].map(([who, name]) => ({ email: `${who}@acme.test`, name: name! })),
})
const people = (roles: Record<string, string>) => `{ ${Object.entries(roles).map(([role, who]) => `${role}: { people: [${who}@acme.test] }`).join(', ')} }`
const area = (id: string, name: string, more: string) => `
  ${id}:
    name: ${name}
    timeZone: Europe/Berlin
    features: [usage]
    ${more}`
const t = await createInstallation((sound) => `${sound.slice(0, sound.indexOf('studio:'))
  .replace('https://tools.example.com/agents', `http://127.0.0.1:${port}/agents`)
  .replace('listen: 127.0.0.1:0', `listen: 127.0.0.1:${port}`)
  .replace('https://sign-in.example.com', signIn.issuer)}studio:
  address: ${studio}
  orders: [releases, tests]
  testDatabase: { url: { env: TESTS_URL }, ownerUrl: { env: TESTS_OWNER_URL } }
network: { noProxy: [127.0.0.1] }
releases:
  keys:
    - { name: Acme, publicKey: { file: ./studio-key.pem } }
areas:${area('press-shop', 'Press shop', `roles: ${people({ administrator: 'owner', operator: 'member', mechanic: 'admin', 'maintenance-lead': 'admin', 'shift-lead': 'editor' })}`)}${area('try-out', 'Try-out', `forTests: true\n    roles: ${people({ administrator: 'owner' })}`)}
models:
  exchangeRates: { EUR: "1.10" }
  connections: { made-up: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas:
${['press-shop', 'try-out'].map((id) => `    ${id}: { ${['main', 'judge'].map((role) => `${role}: { connection: made-up, model: made-up, prices: { input: "3.00", output: "15.00" } }`).join(', ')} }`).join('\n')}
`)
writeFileSync(join(t.folder, 'studio-key.pem'), publicKey)
const beside = (url: string) => Object.assign(new URL(url), { pathname: '/postgres' }).href
const env = { ...t.env, TESTS_URL: beside(t.env.DB_URL!), TESTS_OWNER_URL: beside(t.env.DB_OWNER_URL!) }
Object.assign(t.env, env)
let text = ''
t.settings((made) => (text = made))
const file = join(t.folder, 'runtime.yaml')
writeFileSync(file, text)

let program: Program
/** Somebody of this Runtime who does by program what the walk does not look at. */
let helper: TestCaller
const ask = async (method: string, path: string, body?: unknown) => {
  const { status, body: said } = await call(program, helper, method, `/api/v1/areas/press-shop${path}`, body)
  if (status >= 300) throw new Error(`${method} ${path} answers ${status}: ${JSON.stringify(said)}`)
  return said
}

const DEEDS: Record<string, (input: any) => Promise<unknown>> = {
  /** A release that Studio offers comes in, its agent and its flow get what they need, and it works from now on. */
  async install({ package: wanted, version }: { package: string; version: string }) {
    let digest = ''
    await until(`the release ${wanted} ${version} comes from Studio`, async () => {
      const { releases } = await ask('GET', '/studio/releases')
      digest = (releases as Array<{ digest: string; package: string; version: string }>).find((one) => one.package === wanted && one.version === version)?.digest ?? ''
      return digest !== ''
    }, 60_000)
    const { release } = await ask('POST', `/studio/releases/${digest}/install`)
    const identity = { sponsor: helper.id, until: new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10), connections: {} }
    for (const one of [`agent/${wanted}/reason-finder`, `workflow/${wanted}/stop`]) await ask('PUT', `/identities/${one}`, identity)
    await ask('POST', `/releases/${release.id}/activate`, { reason: 'Its tests passed.' })
    return release.id
  },
  /** A machine stands still, as one of the tests of the project says it. */
  async stop({ test, ...more }: { test: string; stopId: string; again?: number }) {
    return (await ask('POST', '/workflows/stop/runs', { input: { ...read.package.model.tests[test]!.input as object, ...more } })).runId
  },
  run: ({ id }: { id: string }) => ask('GET', `/runs/${id}`),
  /** What the agents read in their skills since the last time that somebody asked. */
  skillsRead: async () => skillsRead.splice(0),
  /** Studio hears now what the agents did, and not only within the hour. */
  tell: async () => program.runtime.studio!.tellAgents(),
  ask: ({ method, path, body }: { method: string; path: string; body?: unknown }) => ask(method, path, body),
}

let isStopping = false
async function stop(exit: number): Promise<void> {
  if (isStopping) return
  isStopping = true
  await t.drop()
  await Promise.all([model.stop(), signIn.close()])
  process.exit(exit)
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void stop(0))
try {
  program = await t.start({ env, fetch: globalThis.fetch }, readSettings(file, env))
  const failed = await studioCommand(readStudioCommand(['pair', '--code', code])!, readSettings(file, env), { out: () => {}, err: (line) => console.error(line) }, env)
  if (failed) await stop(failed)
  helper = await addPerson(program, 'Hanna Helper', { 'press-shop': ['operator', 'administrator', 'builder'] }, { email: 'hanna@acme.test' })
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
