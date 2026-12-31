/**
 * OPN-1 on PostgreSQL through platform-api: people approve the entries of the map in Studio, and the repository of the build server knows nothing of
 * it. The next build goes on, an approval stays with the words for which it was given, and with no others.
 * Run by `bun run test:platform studio/programs/__tests__/approvals`.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioChangedSince, StudioProject, type StudioFileInput } from '@nexgile/platform-client'
import { example, REFUND } from '../../ontology/__tests__/map-world.ts'
import { ENTRIES, HEAD } from '../../releases/__tests__/releases-world.ts'
import { pipelineWorld, type PipelineWorld } from './pipeline-world.ts'

setDefaultTimeout(120_000)

let p: PipelineWorld
beforeAll(async () => {
  p = await pipelineWorld('programs-approvals')
})
afterAll(() => p?.close())
beforeEach(() => {
  p.r.m.w.clock.now += 61_000
})

const RULE = 'ontology/rules/refund-allowed.yaml'
/** What stands in the repository: nobody has approved anything there. */
const DRAFTS = REFUND.map((file): StudioFileInput => (file.path.startsWith('ontology/') ? { ...file, content: `${file.content.replace('state: approved', 'state: draft')}# kept by the build\n` } : file))
const text = (path: string) => DRAFTS.find((file) => file.path === path)!.content
const changed = (change: Record<string, string>, files = DRAFTS) => files.map((file) => ({ ...file, content: change[file.path] ?? file.content }))
const numbered = (version: string, change: Record<string, string> = {}) => changed({ [HEAD]: text(HEAD).replace(/^version: .*$/m, `version: "${version}"`), ...change })
const ALL = ENTRIES.length
const setUp = async () => {
  const id = StudioProject.parse((await p.call(p.build, 'POST', '/projects', { title: 'Refunds' })).body).id
  expect((await p.send(id, DRAFTS, { tests: 'no' })).map).toEqual({ approved: 0, notApproved: ALL })
  return id
}
const approve = async (id: string, keys: readonly string[] = ENTRIES) => {
  p.A.owner = await p.r.fresh(p.A.owner)
  p.A.admin = await p.r.fresh(p.A.admin)
  for (const key of keys) await p.r.m.approve(id, key, p.A.admin)
  // paying money back takes two people
  if (keys.includes('action/book-refund')) await p.r.m.approve(id, 'action/book-refund', p.A.owner)
}
const ofOthers = async (id: string, files: StudioFileInput[]) => {
  const { status, body } = await p.sending(id, files, { tests: 'no' })
  return [status, status === 409 && StudioChangedSince.parse(body.error.details).reason]
}

test('the next build goes on after an approval, and the approvals stay, with the comments of the repository', async () => {
  const id = await setUp()
  await approve(id)
  const approved = await p.files(id)
  const there = await p.version(id)
  expect(there).toBe(2 + ALL)
  // the same package again: nothing is new
  expect(await p.send(id, DRAFTS, { tests: 'no' })).toMatchObject({ version: there, saved: false, joined: null, map: { approved: ALL, notApproved: 0 } })
  // and another one, twice: what somebody approved stays as it is
  for (const n of [1, 2]) {
    const sent = await p.send(id, numbered(`2.${n}.0`), { tests: 'no' })
    expect(sent).toMatchObject({ version: there + n, saved: true, joined: null, map: { approved: ALL, notApproved: 0 } })
    const files = await p.files(id)
    expect(files[RULE]).toBe(approved[RULE])
    expect(files[RULE]).toMatch(/state: approved[\s\S]*by: /)
    expect(files[RULE]).toContain('# kept by the build')
    expect(files[HEAD]).toContain(`version: "2.${n}.0"`)
  }
})

test('an entry with other words waits for a person again, and the approvals of the others stay', async () => {
  const id = await setUp()
  await approve(id)
  const other = text(RULE).replace(/^title: .*$/m, 'title: Another rule')
  expect(other).not.toBe(text(RULE))
  const sent = await p.send(id, numbered('3.0.0', { [RULE]: other }), { tests: 'no' })
  expect(sent.map).toEqual({ approved: ALL - 1, notApproved: 1 })
  expect((await p.files(id))[RULE]).toBe(other)
  // the words of before come back: somebody approved them once, but a decision came between, so a person says it again
  expect((await p.send(id, numbered('3.1.0'), { tests: 'no' })).map).toEqual({ approved: ALL - 1, notApproved: 1 })
  // the same words in another order or with another comment are the same words
  const sameWords = `# another comment\n${text('ontology/objects/invoice.yaml')}`
  expect((await p.send(id, numbered('3.2.0', { 'ontology/objects/invoice.yaml': sameWords }), { tests: 'no' })).map).toEqual({ approved: ALL - 1, notApproved: 1 })
  expect((await p.files(id))['ontology/objects/invoice.yaml']).toMatch(/^# another comment\n[\s\S]*state: approved/)
})

test('an approval that a program writes itself counts for nothing, also beside those of people', async () => {
  const id = await setUp()
  await approve(id, ENTRIES.slice(1))
  const forged = DRAFTS.map((file) => (file.path.startsWith('ontology/') ? { ...file, content: REFUND.find(({ path }) => path === file.path)!.content } : file))
  expect((await p.send(id, forged, { tests: 'no' })).map).toEqual({ approved: ALL - 1, notApproved: 1 })
  // the approval that stands in the files is the one that was given here
  const { owner, admin } = p.A
  const files = await p.files(id)
  const mine = Object.entries(files).filter(([path, content]) => path.startsWith('ontology/') && (content.includes(owner.email) || content.includes(admin.email)))
  expect(mine).toHaveLength(ALL - 1)
})

test('whoever took an entry out has decided: it needs a person again, and the build hears of it', async () => {
  const id = await setUp()
  await approve(id)
  const now = await p.r.m.entry(id, 'rule/refund-allowed')
  await p.r.m.decide(id, 'rule/refund-allowed', { decision: 'reject', revision: now.revision, note: 'It is wrong.', means: 'out' }, p.A.owner)
  expect(await ofOthers(id, DRAFTS)).toEqual([409, 'changed_since'])
  expect((await p.send(id, DRAFTS, { base: 'newest', tests: 'no' })).map).toEqual({ approved: ALL - 1, notApproved: 1 })
})

test('any other change of a person still stops the build, also beside approvals', async () => {
  const [HELP, SKILL] = ['tests/by-hand.yaml', 'skills/refund-letters/SKILL.md']
  const id = await setUp()
  await approve(id, ENTRIES.slice(0, 2))
  await p.r.m.save(id, [{ path: HELP, content: text('tests/small-refund.yaml').replaceAll('small-refund', 'by-hand') }])
  expect(await ofOthers(id, numbered('4.0.0'))).toEqual([409, 'changed_since'])
  // the words of an entry are a change too
  const other = await setUp()
  await p.r.m.save(other, [{ path: RULE, content: text(RULE).replace(/^title: .*$/m, 'title: By hand') }])
  expect(await ofOthers(other, numbered('4.0.0'))).toEqual([409, 'changed_since'])
  // somebody changed a file and changed it back: nothing is there that could be lost
  const third = await setUp()
  await p.r.m.save(third, [{ path: SKILL, content: `${text(SKILL)}\nMore.\n` }])
  expect(await ofOthers(third, numbered('4.0.0'))).toEqual([409, 'changed_since'])
  await p.r.m.save(third, [{ path: SKILL, content: text(SKILL) }])
  expect(await ofOthers(third, numbered('4.0.0'))).toEqual([201, false])
})

test('a note of a person is no reason to stop, as long as the package brings none of its own', async () => {
  const note = (name: string) => ({ path: `notes/${name}.yaml`, content: `id: ${name}\ntext: Look here\nat: { workflow: refund, step: read-letter }\nby: Eddie Editor\non: 2026-12-28\n` })
  const id = await setUp()
  await approve(id, ENTRIES.slice(0, 1))
  await p.r.m.save(id, [note('of-eddie')])
  expect(await ofOthers(id, [...numbered('5.0.0'), note('of-the-build')])).toEqual([409, 'changed_since'])
  const sent = await p.send(id, numbered('5.0.0'), { tests: 'no' })
  expect(sent.map).toEqual({ approved: 1, notApproved: ALL - 1 })
  expect(Object.keys(await p.files(id))).toContain('notes/of-eddie.yaml')
})

test('a package that was made from an older version keeps the approvals too', async () => {
  const id = await setUp()
  await approve(id)
  await p.r.m.save(id, [{ path: 'tests/by-hand.yaml', content: text('tests/small-refund.yaml').replaceAll('small-refund', 'by-hand') }])
  const sent = await p.send(id, numbered('6.0.0'), { base: '2', tests: 'no' })
  expect([sent.joined !== null, sent.map]).toEqual([true, { approved: ALL, notApproved: 0 }])
})

test('of a decision table with variants, the approval of each part stays with its words (STP-2)', async () => {
  const FILE = 'ontology/rules/refund-by-country.yaml'
  const table = example('countries').map(({ path, content }) => ({ path, content: `${content.replaceAll(/^( *)state: approved$/gm, '$1state: draft').replaceAll(/^ *approved: \{.*\}\n/gm, '')}# kept by the build\n` }))
  const id = StudioProject.parse((await p.call(p.build, 'POST', '/projects', { title: 'Countries' })).body).id
  const sent = (await p.send(id, table, { tests: 'no' })).map
  expect(sent.approved).toBe(0)
  await approve(id, ['rule/refund-by-country', 'variant/refund-by-country.austria', 'variant/refund-by-country.france'])
  const approved = (await p.files(id))[FILE]!
  // the same package once more goes on, and the approvals are there
  expect(await p.send(id, table, { tests: 'no' })).toMatchObject({ saved: false, map: { approved: 3, notApproved: sent.notApproved - 3 } })
  const next = (from: string, to: string, version: string) => table.map((file) => ({ ...file, content: file.path === FILE ? file.content.replace(from, to) : file.path === HEAD ? file.content.replace(/^version: .*$/m, `version: "${version}"`) : file.content }))
  expect(await p.send(id, next('', '', '2.0.0'), { tests: 'no' })).toMatchObject({ saved: true, map: { approved: 3 } })
  expect((await p.files(id))[FILE]).toBe(approved)
  // another value for Austria: only Austria waits again
  expect(await p.send(id, next('at_most: "300.00"', 'at_most: "350.00"', '2.1.0'), { tests: 'no' })).toMatchObject({ saved: true, map: { approved: 2, notApproved: sent.notApproved - 2 } })
  const says = Bun.YAML.parse((await p.files(id))[FILE]!) as { state: string; table: { variants: { of: { id: string; state: string }[] } } }
  expect([says.state, ...says.table.variants.of.map((one) => `${one.id} ${one.state}`)]).toEqual(['approved', 'austria draft', 'switzerland draft', 'france approved'])
  // a change of a person in one variant stops the next build, as any change does
  const austria = await p.r.m.entry(id, 'variant/refund-by-country.austria')
  await p.r.m.decide(id, 'variant/refund-by-country.austria', { decision: 'change', revision: austria.revision, content: { ...austria.content, note: 'Said by a person.' } }, p.A.admin)
  expect(await ofOthers(id, next('at_most: "300.00"', 'at_most: "350.00"', '2.2.0'))).toEqual([409, expect.any(String)])
})
