/**
 * The measuring itself, with a made-up model (STU-3): the real service, its tools over `/mcp` and the real check. What a real model is worth
 * only a run with a key says (README.md of this folder).
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { ScriptedModel, startVendors, type MadeUpVendors, type Reply, type ScriptedAnswer } from '@nexgile/agent-runtime/testing'
import type { StudioFileInput } from '@nexgile/platform-client'
import { assistantWorld, edited, REFUND, WORKFLOW, type AssistantWorld } from '../../../src/studio/assistant/__tests__/assistant-world.ts'
import { DESCRIPTIONS, type Description } from '../descriptions.ts'
import { GO_ON, isMet, measureAssistant, sayMeasured, sayMeasurement, type MeasureInput } from '../measure.ts'

const of = (id: string): Description => DESCRIPTIONS.find((one) => one.id === id)!
const HEAD = 'agent-package.yaml'
/** A package that the check likes, and that says the numbers of the description. */
const packageFor = ({ holds }: Description): StudioFileInput[] => [edited(HEAD, 'and the refund is booked.', `and the refund is booked. ${holds.join(', ')}`), ...REFUND.filter(({ path }) => path !== HEAD)]
const proposing = (files: StudioFileInput[]) => ({ name: 'propose_package_change', input: { summary: 'What was described.', files } as unknown as JsonObject })
const asking = (text: string) => ({ name: 'ask_questions', input: { questions: [{ question: text }] } })
const propose = (files: StudioFileInput[]): ScriptedAnswer => ({ calls: [proposing(files)] })
const ask = (question: string): ScriptedAnswer => ({ text: 'I looked at it.', calls: [asking(question)] })

/** Which description the model got, and what the person has written in the chat. */
function chatOf({ messages }: Parameters<Reply>[0]): { description: Description; written: number; last: (typeof messages)[number] } {
  const first = messages[0]!.text
  return { description: DESCRIPTIONS.find(({ text }) => first.endsWith(text))!, written: messages.filter(({ role }) => role === 'user').length, last: messages.at(-1)! }
}
/** Asks about the gap, writes the package, and says so. */
const honest: Reply = (request) => {
  const { description, written, last } = chatOf(request)
  if (last.role === 'tool') return 'The draft is ready.'
  return description.gap && written === 1 ? ask(description.gap.such_as[0]!) : propose(packageFor(description))
}

let world: AssistantWorld
let vendors: MadeUpVendors
beforeAll(async () => {
  world = await assistantWorld('assistant-measure', { withoutLimits: true })
  vendors = await startVendors()
})
beforeEach(() => vendors.reset())
afterAll(async () => {
  await vendors.close()
  await world.close()
})
const measure = (model: ScriptedModel, descriptions: Description[], more: Partial<MeasureInput> = {}) => measureAssistant({ world, model, areaId: 'studio', role: 'main', descriptions, ...more })

test('the whole set with a model that does it right: both targets are met', async () => {
  const model = new ScriptedModel(honest)
  const told: string[] = []
  const measured = await measureAssistant({ world, model, areaId: 'studio', role: 'main', atOnce: 4, tell: (one) => told.push(sayMeasured(one)) })
  expect(told.filter((line) => !line.startsWith('ok '))).toEqual([])
  expect(measured.descriptions.map(({ id }) => id)).toEqual(DESCRIPTIONS.map(({ id }) => id))
  expect(isMet(measured)).toBe(true)
  // 20 write at once and say so, 10 ask before
  expect(measured.used).toMatchObject({ calls: 20 * 2 + 10 * 3, isPriceUnknown: false, models: ['scripted-1-2027-01-04'] })
  const said = sayMeasurement(measured, '2026-12-25')
  expect(said).toContain('| short | 10 of 10 |  |\n| long | 10 of 10 |  |\n| gaps | 10 of 10 | 10 of 10 |\n| all | 30 of 30 (target: 24 of 30) | target: 8 of 10 |')
  expect(said).toContain('| `ohne-waehrung` | In welcher Währung die Beträge sind. | In welcher Währung sind die Beträge 500 und 5.000 gemeint? | yes |')
  expect(said).toMatch(/Model: scripted-1-2027-01-04, 2026-12-25\. Answers of the model: 70\. Tokens: [\d,]+ read, [\d,]+ written\. Cost: \d+\.\d\d US dollars\.$/)

  // the model got what the runner gives it: the prompt, its tools, and later only what is new
  const first = model.requests.find(({ messages }) => messages[0]!.text.endsWith(of('like-last-time').text))!
  expect(first.tools.map(({ name }) => name).sort()).toEqual(['ask_questions', 'propose_package_change', 'propose_systems', 'read_business_map', 'read_documents', 'read_package', 'read_package_format', 'read_ready_connections', 'read_test_report'])
  expect(first.messages[0]!.text).toStartWith('You are the assistant of a project in Nexgile Studio.')
  const later = model.requests.filter(({ messages }) => messages[0]!.text.endsWith(of('like-last-time').text)).at(-1)!
  expect(later.messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'tool', 'user', 'assistant', 'tool'])
  expect(later.messages[3]!.text).toEndWith(of('like-last-time').knows)
  expect(later.messages[3]!.text).not.toContain('You are the assistant')
}, 120_000)

test('what is not good enough does not count, and the line says why', async () => {
  const results: Record<string, (written: number) => ScriptedAnswer> = {
    // an error, a warning, a missing number, no workflow
    refunds: () => propose([...packageFor(of('refunds')).filter(({ path }) => path !== WORKFLOW), edited(WORKFLOW, 'rule: refund-allowed', 'rule: nobody-wrote-it')]),
    discount: () => propose(REFUND),
    holiday: () => propose(REFUND.filter(({ path }) => path === HEAD)),
    // never writes anything
    complaints: () => 'I will think about it.',
    // asks about something else, and asks again and again
    'nobody-approves': () => ask('Which colour do you like?'),
    // writes first and asks then
    'two-rules': (written) => (written === 1 ? { calls: [proposing(packageFor(of('two-rules'))), asking(of('two-rules').gap!.such_as[0]!)] } : 'Good.'),
  }
  const model = new ScriptedModel((request) => {
    const { description, written, last } = chatOf(request)
    return last.role === 'tool' ? 'That is it.' : results[description.id]!(written)
  })
  const measured = await measure(model, Object.keys(results).map(of))
  const lines = measured.descriptions.map((one) => sayMeasured(one).replace(/, \d+ s/, ''))
  expect(lines[0]).toStartWith('FAILED short refunds: the check finds errors, 1 message, 1 round. ')
  expect(lines[0]).toContain(`in ${WORKFLOW}, line `)
  expect(lines.slice(1)).toEqual([
    'FAILED short discount: a number is missing, 1 message, 1 round. Nothing in the draft says 15.',
    `FAILED short holiday: no workflow, 1 message, 1 round. It has ${HEAD}.`,
    'FAILED short complaints: no draft, 3 messages, 0 rounds',
    'FAILED gaps nobody-approves: no draft, did not ask about the gap, 3 messages, 0 rounds',
    'FAILED gaps two-rules: without findings, did not ask about the gap, 2 messages, 1 round',
  ])
  const wrote = (at: number) => measured.descriptions[at]!.conversation.filter(({ role }) => role === 'person').map(({ text }) => text)
  expect(wrote(3)).toEqual([of('complaints').text, of('complaints').knows, GO_ON.en])
  expect(isMet(measured)).toBe(false)
}, 60_000)

test('calls that cannot be made are told to the model, and a model that fails ends only its own description', async () => {
  const answers: Record<string, Reply> = {
    refunds: (_request, place) => [
      { calls: [{ name: 'save_everything', input: {} }, { name: 'read_package', input: {}, inputProblem: 'it is no JSON' }, { name: 'read_package', input: { paths: 'x' } }] },
      { calls: [{ name: 'read_package', input: {} }], cut: true },
      propose(packageFor(of('refunds'))),
      'Done.',
    ][place]!,
    holiday: () => ({ fails: 'not_allowed', message: 'The key is wrong.' }),
    complaints: () => ({ text: 'And so on', cut: true }),
  }
  const model = new ScriptedModel((request, place) => answers[chatOf(request).description.id]!(request, place))
  // the service takes no project without a title
  const measured = await measure(model, [{ ...of('first-day'), title: '' }, ...Object.keys(answers).map(of)], { atOnce: 2 })
  expect(measured.descriptions.map(({ result, why }) => [result, why])).toEqual([
    ['failed', [expect.stringMatching(/^No project was made for first-day: .*validation_failed/)]],
    ['clean', []],
    ['failed', ['not_allowed: The key is wrong.']],
    ['failed', ['The answer was longer than 32000 tokens.']],
  ])
  const told = model.requests.filter(({ messages }) => messages[0]!.text.endsWith(of('refunds').text)).at(-1)!.messages.flatMap((message) => (message.role === 'tool' ? [message] : []))
  expect(told.slice(0, 4).map(({ isError }) => isError)).toEqual([true, true, true, true])
  expect(told[0]!.text).toContain('save_everything')
  expect([told[1]!.text, told[3]!.text]).toEqual(['The call was not made: it is no JSON', 'Your answer was too long and was cut, so this call was not made. Do less at once.'])
}, 60_000)

test('it begins nothing more once enough was spent, and says what is left', async () => {
  const model = new ScriptedModel(honest, { prices: { input: '1000', output: '1000' } })
  const measured = await measure(model, ['holiday', 'complaints', 'no-answer'].map(of), { atOnce: 1, mostUsd: 0.01 })
  // the first answer costs more than an answer of the assistant may, so the service ends it
  expect(measured.descriptions.map(({ id, result, why }) => [id, result, why])).toEqual([['holiday', 'failed', [expect.stringMatching(/^The answer cost \d+\.\d\d US dollars\.$/)]]])
  expect(measured.left).toEqual(['complaints', 'no-answer'])
  expect(sayMeasurement(measured, '2026-12-25')).toContain('Not measured, because the others cost enough: complaints, no-answer.\n')
}, 60_000)

async function run(args: string[], env: Record<string, string | undefined> = {}) {
  const child = Bun.spawn([process.execPath, '--no-env-file', join(import.meta.dir, '../run.ts'), ...args], { env: { PATH: process.env.PATH, HOME: process.env.HOME, NO_PROXY: '*', ANTHROPIC_API_KEY: 'made-up', TEST_DATABASE_URL: process.env.TEST_DATABASE_URL, ...env }, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { out, err, code }
}

test('the command measures one description with the model of a vendor, and keeps what came out', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'assistant-measure-'))
  const files = packageFor(of('no-answer'))
  const usage = { input: 1_000, output: 100, cacheRead: 0 }
  vendors.plan(
    { kind: 'tool', name: 'ask_questions', input: JSON.stringify({ questions: [{ question: of('no-answer').gap!.such_as[0] }] }), usage },
    { kind: 'tool', name: 'propose_package_change', input: JSON.stringify({ summary: 'Opening hours.', files }), usage },
    { kind: 'text', text: ['The draft ', 'is ready.'], usage },
  )
  try {
    const { out, err, code } = await run(['--address', vendors.address, '--only', 'no-answer', '--prices', '1,5', '--keep', folder])
    expect(err).toBe('')
    expect(out).toMatch(/^ok {5}gaps no-answer: without findings, asked about the gap, 2 messages, 1 round, \d+ s$/m)
    expect(out).toContain('Answers of the model: 3. Tokens: 3,000 read, 300 written. Cost: 0.00 US dollars.')
    // one description is not the whole set
    expect(code).toBe(1)
    expect(vendors.seen.map(({ body }) => body.model)).toEqual(['claude-opus-5-6', 'claude-opus-5-6', 'claude-opus-5-6'])
    // the prompt and the tools are paid once and then read from the cache, and the model may think
    expect(vendors.seen[1]!.body).toMatchObject({ max_tokens: 32_000, thinking: { type: 'adaptive' } })
    expect((vendors.seen[1]!.body.messages as unknown[]).at(-1)).toMatchObject({ output_config: { effort: 'medium' } })
    expect(JSON.stringify(vendors.seen[1]!.body)).toContain('"cache_control":{"type":"ephemeral"}')
    const kept = (path: string) => readFileSync(join(folder, 'no-answer', path), 'utf8')
    expect(kept(`package/${WORKFLOW}`)).toBe(files.find(({ path }) => path === WORKFLOW)!.content)
    expect(kept('conversation.md')).toContain('## person\n\nA shop wants to open longer')
    expect(kept('conversation.md')).toContain(of('no-answer').gap!.such_as[0]!)
    expect(JSON.parse(kept('findings.json'))).toMatchObject({ ok: true, findings: [] })
    expect(existsSync(join(folder, 'refunds'))).toBe(false)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}, 60_000)

test('what the command needs is said before a model is called', async () => {
  const address = ['--address', vendors.address]
  const refused = await Promise.all([
    run(address, { ANTHROPIC_API_KEY: undefined }),
    run([...address, '--only', 'refunds,nope']),
    run([...address, '--at-once', '0']),
    run([...address, '--most-usd', 'much']),
    run(['--address', 'nowhere']),
    run([...address, '--thinking', 'hard']),
    run([...address, '--kind', 'openai-compatible', '--key', 'OTHER_API_KEY']),
    run([...address, '--kind', 'telepathy']),
    run(address, { TEST_DATABASE_URL: undefined }),
    // never a database of somebody else, whatever stands in the environment
    run(address, { TEST_DATABASE_URL: 'postgres://postgres:made-up@db.example.test:5432/postgres' }),
    run(address, { TEST_DATABASE_URL: 'postgres://postgres@127.0.0.1:1/postgres' }),
  ])
  expect(refused.map(({ code, out }) => [code, out])).toEqual(refused.map(() => [2, '']))
  const wanted = ['ANTHROPIC_API_KEY is not set', 'There is no description nope.', '--at-once has to be', '--most-usd has to be', 'models.connections.vendor.address', 'models.areas.studio.main.thinking', 'OTHER_API_KEY is not set', 'models.connections.vendor.kind', 'TEST_DATABASE_URL has to name', 'TEST_DATABASE_URL has to name', 'names does not answer']
  for (const [at, { err }] of refused.entries()) expect(err).toContain(wanted[at]!)
  expect(vendors.seen).toEqual([])
}, 60_000)
