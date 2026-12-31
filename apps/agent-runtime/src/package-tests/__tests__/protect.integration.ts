/**
 * Tests of packages whose steps encrypt and open (STP-1). A test says what somebody outside has encrypted or signed before the case began, and everything in
 * it has keys that are made up for tests: nobody needs a key of the area, and none is asked for.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { runTests, type TestReport } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { checkText, madeUpRing, once, textOfValue, utf8 } from '@nexgile/protect'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

const FIXTURE = join(import.meta.dir, '../../../../../packages/agent-spec/fixtures/v1/salaries')
const FILES = new Map([...new Bun.Glob('**/*').scanSync(FIXTURE)].map((file) => [file.replaceAll('\\', '/'), readFileSync(join(FIXTURE, file), 'utf8')]))

/** The provider that takes the sums, one for each test. */
function startProvider() {
  const worlds = new Map<string, Map<string, JsonObject>>()
  const told: JsonObject[] = []
  let next = 0
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const url = new URL(request.url)
      const [, first, id = '', rest = ''] = /^\/(worlds|w)(?:\/([^/]+))?(\/.*)?$/.exec(url.pathname) ?? []
      if (first === 'worlds' && request.method === 'POST') {
        const own = `w-${++next}`
        worlds.set(own, new Map())
        return Response.json({ id: own, url: `${url.origin}/w/${own}`, urls: { provider: `${url.origin}/w/${own}/provider` } })
      }
      const world = worlds.get(id)
      if (!world) return new Response(null, { status: 404 })
      if (first === 'worlds') return worlds.delete(id) ? new Response(null, { status: 204 }) : new Response(null, { status: 404 })
      if (rest === '/_dev/state') return Response.json({ provider: { confirmations: [...world.values()] } })
      if (rest === '/_dev/settle') return Response.json({})
      const month = /^\/provider\/confirmations\/(.+)$/.exec(rest)?.[1]
      if (month !== undefined) return world.has(month) ? Response.json({ status: 'confirmed' }) : new Response(null, { status: 404 })
      const body = (await request.json()) as JsonObject
      told.push(body)
      world.set(String(body.month), { ...body, id: String(body.month) })
      return Response.json({ status: 'confirmed' })
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, told, stop: () => server.stop(true) }
}

let world: BenchWorld
let provider: ReturnType<typeof startProvider>
let bench: ProgramBench | null = null
beforeAll(async () => {
  world = await startBenchWorld()
  provider = startProvider()
  world.model.script = ({ input }) => ({ says: { note: `Receipt ${String(input.number)} of ${String(input.booked)}` } })
}, 60_000)
afterEach(async () => {
  await bench?.close()
  bench = null
}, 60_000)
afterAll(async () => {
  await provider?.stop()
  await world?.stop()
}, 60_000)

/** The package of the format, with these tests in place of its own, or with other files. */
function packageWith(tests: Record<string, string> | null = null, files: Record<string, string | ((text: string) => string)> = {}): AgentPackage {
  const all = new Map([...FILES].filter(([file]) => tests === null || !file.startsWith('tests/')))
  for (const [id, text] of Object.entries(tests ?? {})) all.set(`tests/${id}.yaml`, `id: ${id}\ntitle: ${id}\n${text}`)
  for (const [file, change] of Object.entries(files)) all.set(file, typeof change === 'string' ? change : change(all.get(file)!))
  const read = readPackage(new Map([...all].map(([file, text]) => [file, new TextEncoder().encode(text)])))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}
const saysOf = ({ results }: TestReport) => Object.fromEntries(results.map(({ test, result, problem, failures }) => [test, [result, ...(problem ? [`${problem.code}: ${problem.message}`] : []), ...failures.map(({ message }) => message)]]))
const settings = (more = '') => world.settings((text) => text.replace(/^ {4}connections:\n/m, `${more}$&`).replace(/ {4}connections:\n {6}ledgerly:\n(?: {8}.*\n)+/, `    connections:
      provider:
        kind: http
        settings: { url: "https://provider.example.test", sign_in: none }
        test: { worlds: "${provider.url}/worlds", system: provider }
`))
async function run(pkg: AgentPackage, more = '') {
  const report = await runTests((bench = world.bench({}, settings(more))), pkg)
  await bench.close()
  bench = null
  return saysOf(report)
}

describe('a package whose steps encrypt and open', () => {
  test('its tests pass as they stand in the package, and the provider can check our signature', async () => {
    expect(await run(packageWith())).toEqual({ booked: ['passed'], changed: ['passed'], 'new-accounts': ['passed'], 'not-signed': ['passed'], 'one-is-not-signed': ['passed'], taken: ['passed'] })
    expect(provider.told).toHaveLength(1)
    const { signature, ...sums } = provider.told[0]!
    expect(sums).toMatchObject({ month: '2027-01', people: 2 })
    const answer = textOfValue({ month: '2027-01', people: 2, gross: '8150.50', net: '5254.35' })
    const ours = { way: 'ed25519', rings: [await madeUpRing('our-signature', 'ed25519')], as: 'jws', now: new Date() } as const
    expect(await checkText(once(utf8(answer)), String(signature), ours)).toMatchObject({ valid: true })
    expect(await checkText(once(utf8(answer.replace('8150', '8151'))), String(signature), ours)).toMatchObject({ valid: false })
  }, 90_000)

  test('without what the provider has done to the file, with another key, and for another month: nothing opens', async () => {
    const taken = FILES.get('tests/taken.yaml')!.replace(/^id: .*\ntitle: .*\n/, '')
    const booked = FILES.get('tests/booked.yaml')!.replace(/^id: .*\ntitle: .*\n/, '')
    const says = await run(packageWith({
      plain: taken.replace(/^protect:\n.*\n/m, ''),
      'other-key': taken.replace('key: salary-pgp, more_keys: [audit-pgp]', 'key: bank-pgp'),
      'other-signer': taken.replace('sign_with: provider-pgp', 'sign_with: bank-pgp'),
      'other-month': booked.replace('bound_to: receipt 2027-01', 'bound_to: receipt 2027-02'),
      'other-order': booked.replace('[nonce, tag, text]', '[nonce, text, tag]'),
      'signed-before': booked.replace(/^ {2}(- \{ at: receipt.*)\n {2}(- \{ at: signature.*)/m, '  $2\n  $1'),
    }))
    for (const id of ['plain', 'other-key', 'other-signer']) expect([id, says[id]![0], says[id]!.filter((said) => said.includes('The run ended with "not-opened"')).length]).toEqual([id, 'failed', 1])
    for (const id of ['other-month', 'other-order']) expect([id, ...says[id]!]).toEqual([id, 'failed', expect.stringContaining('cannot be opened'), ...says[id]!.slice(2)])
    // the bank signs what it sends, and that is the encrypted text
    expect(says['signed-before']).toEqual(['failed', expect.stringContaining('refused'), ...says['signed-before']!.slice(2)])
  }, 90_000)

  test('a key of the area with the same name is not touched', async () => {
    world.installation.env.BANK_BOX = '00'.repeat(32)
    const own = '    features: [connections, flows]\n    secrets: { bank-box: { place: { env: BANK_BOX }, title: The box of the bank, purposes: [lock] } }\n'
    const says = await run(packageWith({ booked: FILES.get('tests/booked.yaml')!.replace(/^id: .*\ntitle: .*\n/, '') }), own)
    expect(says).toEqual({ booked: ['passed'] })
  }, 90_000)

  test('a mistake in the list says which entry it is, and the test could not run', async () => {
    const input = 'workflow: take-receipt\ninput: { month: 2027-01, receipt: "{}", signature: "-" }\n'
    const says = await run(packageWith({
      'too-long': `${input}protect:\n  - { at: month, do: encrypt, way: aes-256-gcm, key: bank-box }\nexpect: { result: refused }`,
      'not-there': `workflow: take-accounts\ninput: { changes: [] }\nprotect:\n  - { at: changes, do: encrypt, way: rsa-oaep-256, key: new-accounts, fields: [iban] }\nexpect: { result: taken }`,
    }))
    expect(says['too-long']![0]).toBe('could_not_run')
    expect(says['not-there']).toEqual(['could_not_run', 'bad_test: "protect" of the test names "changes" with the fields "iban", and there is nothing in its input.'])
  }, 90_000)
})

describe('every form in which a partner sends something', () => {
  const FORMS = `id: take-any
title: Take what a partner sends
time_zone: Europe/Berlin
case: { key: '"one"', keep: 90d }
triggers:
  - { id: by-hand, kind: manual }
deadline: 1d
input:
  type: object
  properties:
    prices: { type: string, format: file, title: Prices }
    signature: { type: string, format: file, title: Its signature }
    letter: { type: string, title: A signed letter, maxLength: 20000 }
    order:
      type: object
      properties:
        file: { type: string, format: file }
        amount: { type: string, maxLength: 20000 }
      required: [file, amount]
  required: [prices, signature, letter, order]
steps:
  - { id: right, title: Is it signed, kind: protect, do: check, way: hmac-sha256, key: price-sign, value: "\${input.prices}", signature: "\${input.signature}", layout: { as: base64 } }
  - { id: said, title: What the letter says, kind: protect, do: check, way: openpgp, key: partner-pgp, value: "\${input.letter}" }
  - { id: opened, title: Open the order, kind: protect, do: decrypt, way: aes-256-gcm, key: order-box, value: "\${input.order.file}", layout: { order: [tag, nonce, text] }, bound_to: order 7 }
  - { id: signed, title: Read the order, kind: protect, do: check, way: openpgp, key: partner-pgp, value: "\${steps.opened.output.file}", after: [opened] }
  - { id: amount, title: Open the amount, kind: protect, do: decrypt, way: rsa-oaep-256, key: amount-key, value: "\${input.order.amount}" }
  - { id: end, title: Done, kind: end, result: done }
output:
  prices: \${steps.right.output.valid}
  letter: \${steps.said.output.value}
  order: \${steps.signed.output.valid}
  file: \${steps.signed.output.file}
  amount: \${steps.amount.output.value}
`
  const ANY = `workflow: take-any
input:
  prices: { name: prices.csv, text: "Lamp;12,00\\n" }
  signature: { name: prices.sig }
  letter: "We deliver on 7 May.\\n- Two lamps"
  order: { file: { name: order.txt, text: "Two lamps" }, amount: "24.00" }
protect:
  - { at: signature, do: sign, of: prices, way: hmac-sha256, key: price-sign, layout: { as: base64 } }
  - { at: letter, do: sign, of: letter, way: openpgp, key: partner-pgp }
  - { at: order.file, do: sign, of: order.file, way: openpgp, key: partner-pgp }
  - { at: order.file, do: encrypt, way: aes-256-gcm, key: order-box, layout: { order: [tag, nonce, text] }, bound_to: order 7 }
  - { at: order.amount, do: encrypt, way: rsa-oaep-256, key: amount-key }
expect:
  result: done
  output:
    - \${output.prices} and \${output.order}
    - 'not is_missing(\${output.letter}) and \${output.letter} == "We deliver on 7 May.\\n- Two lamps"'
    - 'not is_missing(\${output.file})'
    - 'not is_missing(\${output.amount}) and \${output.amount} == "24.00"'
`
  test('a signature in a file of its own, a signed letter, a signed file inside an encrypted one with the tag first, and a field inside another', async () => {
    const files = { 'workflows/take-any.yaml': FORMS }
    const says = await run(packageWith({ any: ANY, changed: ANY.replace('key: price-sign', 'key: other-sign') }, files))
    expect(says.any).toEqual(['passed'])
    expect(says.changed).toEqual(['failed', expect.stringContaining('output.prices')])
  }, 90_000)
})
