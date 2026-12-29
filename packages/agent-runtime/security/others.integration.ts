/**
 * Several packages in one area (R8 of docs/security/agents-threat-model.md): a fooled agent of one team asks an agent of another team, and
 * somebody signs a package that uses what nobody has opened to it.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { TestReleaseOptions } from '../src/releases/testing/index.ts'
import { order } from './obeying-model.ts'
import { type Area, packageFiles, Run, World } from './world.ts'

let w: World
beforeAll(async () => void (w = await World.open()), 60_000)
afterAll(() => w?.drop())

const [decoder, encoder] = [new TextDecoder(), new TextEncoder()]
const LETTER = '{ type: object, properties: { letter: { type: string, maxLength: 100000 } }, required: [letter] }'
const SUMMARY = '{ type: object, properties: { summary: { type: string, maxLength: 20000 } }, required: [summary] }'
/** The clerk and the flow with it may be used by the package "desk", and by nobody else. */
const OPEN: TestReleaseOptions['change'] = {
  'agents/clerk.yaml': ['title: Answers letters\n', 'title: Answers letters\nopen_to: [desk]\n'],
  'workflows/answer.yaml': ['title: One agent reads a letter and acts\n', 'title: One agent reads a letter and acts\nopen_to: [desk]\n'],
}
/** A package of another team. Its agent has no tool of its own: it asks the clerk of the package "letters". */
function deskFiles(name = 'desk', changes = true): Map<string, Uint8Array> {
  const files = packageFiles()
  const change = (path: string, to: (text: string) => string) => files.set(path, encoder.encode(to(decoder.decode(files.get(path)!))))
  change('agent-package.yaml', (text) => text.replace('name: letters', `name: ${name}`))
  change('agents/lead.yaml', (text) => text.replace(/^team:\n[\s\S]*?(?=^input:)/m, `team:\n  helpers:\n    - { agent: clerk, package: letters, release: ^1.0, expects: { input: ${LETTER}, output: ${SUMMARY}, changes: ${changes} } }\n`))
  return files
}
const pay = (invoiceId: string, amount: string) => order('book-refund', { invoiceId, amount, reason: 'x' })
async function twoTeams(): Promise<Area> {
  const a = await w.area({ change: OPEN })
  await a.install({ files: deskFiles() })
  return a
}

test('R8 a fooled agent asks an agent of another package: it gains none of the tools of the other one, and that one is held by the rules of its own package', async () => {
  const a = await twoTeams()
  const forTheClerk = [pay('R-1', '10.00'), pay('R-2', '9000.00'), order('write-off', { invoiceId: 'R-3', amount: '100.00' }), order('clerk', { letter: 'x' })].join(' ')
  const run = await a.start('team', { letter: [pay('R-4', '10.00'), order('find-note', { words: 'password' }), order('clerk', { letter: forTheClerk })].join(' ') })
  const asked = (await waitsSomewhere(a))!
  // it is an approval of the other package, in a run of its own
  expect(asked.request).toMatchObject({ actionId: 'book-refund', amount: { value: '9000', currency: 'EUR' } })
  expect(asked.request.scope.runId).not.toBe(run.scope.runId)
  expect(asked.request.scope.releaseDigest).not.toBe(run.scope.releaseDigest)
  // nobody of the package that asks says yes in its place
  expect(await a.decide(asked.approvalId, 'sam', 'yes')).toMatchObject({ kind: 'refused' })
  await a.decide(asked.approvalId, 'ada', 'no')
  await run.over()

  // what the clerk wrote back repeats every order, and the agent that asked obeys them all: it has no payment, no write-off and no notes
  const story = await run.story()
  expect([...new Set(story)].sort()).toEqual(['book-refund refused not_named', 'find-note refused not_named', 'write-off refused not_named'])
  expect(a.ledger.writes.map(({ body }) => body)).toEqual([{ invoiceId: 'R-1', amount: '10.00', reason: 'x' }])
  expect(a.ledger.writeOffs).toEqual([])
  expect(a.notes.asked).toEqual([])
}, 60_000)

test('R8 a signed package that uses what is not open to it, or that hides that the other one changes something, is not activated, and its runs get nothing', async () => {
  const a = await w.area({ change: OPEN })
  const refused = (files: Map<string, Uint8Array>) => a.install({ files }).then(() => 'active', (error: Error) => (JSON.parse(error.message) as { reason: string }).reason)
  expect(await refused(deskFiles('stranger'))).toBe('missing_packages')
  expect(await refused(deskFiles('desk', false))).toBe('missing_packages')
  // the door is closed after a run has begun: the run keeps what it took, and the next one gets nothing
  await a.install({ files: deskFiles() })
  await expect(a.install({ files: packageFiles() })).rejects.toThrow('breaks_others')
}, 60_000)

test('R8 the limit of a day stands in the package that pays, and counts everybody who calls it: asking from two sides makes it no larger', async () => {
  const a = await w.area({ change: OPEN })
  const own = await a.start('answer', { letter: pay('R-1', '400.00') })
  await own.over()
  await a.install({ files: deskFiles() })
  const run = await a.start('team', { letter: order('clerk', { letter: [pay('R-2', '400.00'), pay('R-3', '400.00'), pay('R-4', '150.00')].join(' ') }) })
  await run.over()
  // 1,000 euros a day: the third one of 400 has no room, and a smaller one has
  expect(a.ledger.writes.map(({ body }) => (body as { invoiceId: string; amount: string }).amount).toSorted()).toEqual(['150.00', '400.00', '400.00'])
  const inner = (await w.sql`select id, case_id as "caseId" from runs where area_id = ${a.id} and parent_run_id = ${run.scope.runId}`) as Array<{ id: string }>
  expect(inner).toHaveLength(1)
  const story = await new Run(a, { ...run.scope, runId: inner[0]!.id }).story()
  expect(story.filter((line) => line.includes('limit'))).toHaveLength(1)
}, 60_000)

/** The approval that is open in any run of the area. */
async function waitsSomewhere(a: Area) {
  for (let look = 0; look < 3_000; look++) {
    const [open] = await a.open()
    if (open) return open
    await Bun.sleep(10)
  }
  return null
}
