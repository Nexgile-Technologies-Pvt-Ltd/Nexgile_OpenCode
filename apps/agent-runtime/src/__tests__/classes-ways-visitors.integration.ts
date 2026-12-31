/** Somebody without an account talks with an agent that an administrator has opened (#2177): of what has a class that only some roles see they hear nothing (GRD-3). */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { lampFiles, LampWorld, lampsIn, openLamps, soon, Visitor } from './visitors-world.ts'

setDefaultTimeout(60_000)

const RULES = { scheme: 'pspf', rules: [{ from: 'protected', roles: ['case-officer'] }] }
const PAGE = (name: string, words: string) => `---
id: ${name}
title: How the lamp in ${name} is changed
class: ${words}
---

# How the lamp in ${name} is changed

Whoever changes the lamp in ${name} takes the ladder number ${name}-7.
`
const world = new LampWorld()
let t: TestInstallation
let program: Program
let ada: TestCaller

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replaceAll('public_agents', 'public_agents, organization_rules').replace(/^( {4})(features: .*)$/m, `$1$2\n$1content: ${JSON.stringify({ classes: [RULES] })}`), undefined, { off: { sales: 'as-written' } })
  program = await t.start({ fetch: world.fetch })
  const files = lampFiles()
  files.set('documents/hall-one.md', new TextEncoder().encode(PAGE('hall-one', 'official')))
  files.set('documents/hall-two.md', new TextEncoder().encode(PAGE('hall-two', 'protected')))
  await lampsIn(program, { files })
  ada = await addPerson(program, 'Ada', { finance: ['administrator', 'operator'] })
  await openLamps(program, ada)
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
const everyTalk = async (): Promise<string[]> => (await t.owner<Array<{ id: string }>>`select id from conversations`).map(({ id }) => id)

test('the agent finds only documents for everybody, however it looks for them', async () => {
  const nora = new Visitor(() => program)
  world.model.script = ({ answers }) => (answers.length === 0 ? { tool: 'search-help', input: { question: 'ladder number lamp hall-one hall-two' } } : `I got: ${answers.at(-1)}`)
  const { answer } = await nora.talk('Which ladder do I take?')
  expect(answer).toContain('hall-one-7')
  expect(answer).not.toContain('hall-two')
})

test('a talk that has got such a class is gone for the visitor, another one begins, and "Forget me" deletes both', async () => {
  const omar = new Visitor(() => program)
  world.model.script = () => 'Good morning.'
  const plain = await omar.talk('When do you open?')
  const closed = await omar.say('PROTECTED\nWhen does the hall open?', { talk: plain.talk })
  expect(closed.isNew).toBe(true)
  await soon('the class of the talk', async () => {
    const [found] = await t.owner<Array<{ class: string }>>`select c.class from case_classes c join conversations v on v.area_id = c.area_id and v.case_id = c.case_id where v.id = ${plain.talk}`
    return found?.class === 'protected' ? true : null
  })
  expect((await omar.ask('GET', `/talks/${plain.talk}`)).status).toBe(404)
  expect((await omar.ask('GET', `/talks/${plain.talk}/events`)).status).toBe(404)
  expect((await omar.ask('GET')).body.talk).toBeNull()
  // the same secret, and a talk of its own
  const next = await omar.talk('And on Sunday?')
  expect(next).toMatchObject({ answer: 'Good morning.' })
  expect(next.talk).not.toBe(plain.talk)
  expect(await everyTalk()).toEqual(expect.arrayContaining([plain.talk, next.talk]))
  expect((await omar.ask('DELETE', '/visitor')).status).toBe(200)
  await soon('both talks are deleted', async () => ((await everyTalk()).some((id) => id === plain.talk || id === next.talk) ? null : true))
  // the page of the administrator is there as before
  expect((await call(program, ada, 'GET', '/api/v1/areas/finance/public-agents')).status).toBe(200)
})
