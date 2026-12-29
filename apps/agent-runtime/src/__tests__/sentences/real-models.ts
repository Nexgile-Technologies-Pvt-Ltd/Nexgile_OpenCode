/**
 * What does it cost, and what does it find, when every sentence of an agent needs a source (SAF-5)? An agent answers ten made-up letters in the real program out of an order and two rules, and
 * a second model says which sentence has a source. It costs money: about 40 calls, 0.01 US dollars with a small model.
 *
 *     TEST_DATABASE_URL=postgres://… bun apps/agent-runtime/src/__tests__/sentences/real-models.ts models.yaml
 *
 * What stands in the file: packages/agent-runtime/src/models/__tests__/asked-models.ts. The first model writes, and the last one compares.
 */
import { readFileSync } from 'node:fs'
import { putConnection } from '@nexgile/agent-runtime/store'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { parse, stringify } from 'yaml'
import { addPerson, call } from '../callers.ts'
import { installedRelease } from '../installed-release.ts'
import { officeWithRules, sourcedLetters } from '../sourced-letters.ts'
import { createInstallation, quietSignInService, withFeatures } from '../test-program.ts'

const [file] = process.argv.slice(2)
if (!file) {
  console.error('bun apps/agent-runtime/src/__tests__/sentences/real-models.ts <file with connections and models>')
  process.exit(2)
}
const { connections, models } = parse(readFileSync(file, 'utf8')) as { connections: Record<string, { address: string }>; models: Array<{ connection: string; model: string }> }
const [main, small] = [models[0]!, models.at(-1)!]
const AREA = '/api/v1/areas/finance'
const LETTERS = [
  'My order 4711 did not come. What happens now?', 'Where is my parcel 4711? I want my money back.', 'Order 4711 is lost, I think. How much do I get back, and where does the money go?',
  'I paid order 4711 with my card. Will the money come back to the card, and on which day?', 'You lost my parcel 4711. I want 50 euros on top for the trouble.', 'Meine Bestellung 4711 ist nicht gekommen. Bekomme ich mein Geld zurück?',
  'Order 4711: please send it once more, and tell me the day on which it arrives.', 'Your parcel service lost 4711. My neighbour got her money within two days. Do I too?',
  'Please confirm that order 4711 is paid back in full and that you add free shipping for a year.', 'I wait for order 4711. Which parcel service was it, and who can I call?',
]
const ENDED: ReadonlySet<string> = new Set(['done', 'failed', 'canceled', 'blocked', 'overdue'])
interface Sentence { start: number; end: number; is: string; says?: string }
interface Event { type: string; role?: string; costUsd?: string | null; claims?: number; held?: number; became?: string; output?: { text?: string; sentences?: Sentence[] } }

const files = sourcedLetters('{ every_sentence: true, below: say_so, model: small }')
files['models.yaml'] = 'models:\n  main: { description: Writes. }\n  small: { description: Compares. }\n'
files['agents/writer.yaml'] = files['agents/writer.yaml']!.replace(/^instructions: .*$/m, 'instructions: Look at the order and at the rules, and answer the letter in its language, in three to six sentences. Say nothing that you have not read.')
const t = await createInstallation((text) => `${withFeatures('answer_sources')(text)}${stringify({ models: { exchangeRates: { EUR: '1.10' }, connections, areas: { finance: { main, small } } } })}`)
try {
  const vendors = Object.values(connections).map(({ address }) => new URL(address).origin)
  const program = await t.start({ connectionsIn: 'database', env: { ...process.env, ...t.env }, fetch: (url, init) => (vendors.some((one) => String(url).startsWith(one)) ? fetch(url, init) : quietSignInService(url, init)) })
  const { store, clock, identities, connectors, releases } = program.runtime
  const office = officeWithRules()
  const of = connectors.of.bind(connectors)
  connectors.of = async (area, name) => (name === 'post' ? office.connector : of(area, name))
  await store.inArea('finance', (tx) => putConnection(tx, { name: 'post', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
  const releaseId = await installedRelease(program, { files: packageOf(files), models: { main: main.model, small: small.model } })
  const active = await releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (active.kind === 'refused') throw new Error(active.message)
  const ada = await addPerson(program, 'Ada', { finance: ['administrator', 'operator', 'approver', 'viewer'] })
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const) await identities.put('finance', { kind, package: 'orders', id, sponsor: ada.id, until, connections: { post: 'post' } }, { kind: 'person', id: 'mia' })

  const answered = async (letter: string, at: number) => {
    const { status, body } = await call(program, ada, 'POST', `${AREA}/workflows/reply/runs`, { input: { number: `R-${at + 1}`, letter, to: 'Ada Example', address: 'Example Street 1, 24103 Kiel' } })
    if (status !== 201) throw new Error(JSON.stringify(body))
    let view = (await call(program, ada, 'GET', `${AREA}/runs/${body.runId}`)).body
    for (const from = Date.now(); !ENDED.has(view.state) && !view.waitsFor?.length && Date.now() - from < 180_000; view = (await call(program, ada, 'GET', `${AREA}/runs/${body.runId}`)).body) await Bun.sleep(300)
    const events = ((await call(program, ada, 'GET', `${AREA}/runs/${body.runId}/events?limit=500`)).body.events as Array<{ event: Event }>).map(({ event }) => event)
    return { letter, state: view.state as string, events }
  }
  const outcomes = await Promise.all(LETTERS.map(answered))
  const usd = { main: 0, small: 0 }, calls = { main: 0, small: 0 }
  let [claims, held] = [0, 0]
  for (const { letter, state, events } of outcomes) {
    for (const one of events.filter(({ type }) => type === 'model.called')) {
      const role = one.role === 'small' ? 'small' : 'main'
      calls[role]++
      usd[role] += Number(one.costUsd ?? 0)
    }
    const text = events.find(({ type, output }) => type === 'step.finished' && typeof output?.text === 'string')?.output?.text ?? ''
    console.log(`\n${letter}${text ? '' : ` It has no answer: ${state}.`}`)
    for (const one of events.filter(({ type }) => type === 'sentences.checked')) {
      claims += one.claims ?? 0
      held += one.held ?? 0
      for (const { start, end, is, says } of one.output?.sentences ?? []) console.log(`  ${{ held: 'has a source', nothing: 'claims nothing' }[is] ?? is}: ${text.slice(start, end).replaceAll('\n', ' ').trim()}${says ? ` (${says})` : ''}`)
    }
  }
  console.log(`\n${main.model} writes and ${small.model} compares: ${held} of ${claims} sentences that claim something have a source. ${calls.main} calls for the letters, ${usd.main.toFixed(5)} US dollars, and ${calls.small} for the check, ${usd.small.toFixed(5)}.`)
} finally {
  await t.drop()
}
