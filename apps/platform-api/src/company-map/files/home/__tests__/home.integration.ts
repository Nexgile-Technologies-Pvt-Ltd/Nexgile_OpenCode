/** A repository as the home of the company map (USE-9): what changes there waits for a person, and what people approve goes there as a pull request. Each test goes on where the one before it ended. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { smallMap } from '../../__tests__/files-world.ts'
import { FOLDER, homeWorld, REPO, type HomeWorld } from './home-world.ts'

setDefaultTimeout(60_000)
let h: HomeWorld
beforeAll(async () => {
  h = await homeWorld('home')
  await smallMap(h)
}, 180_000)
afterAll(async () => { await h?.end() }, 60_000)

const TURNOVER = 'ontology/numbers/turnover.yaml'
const CLIENT = 'ontology/words/client.yaml'
const edit = async (key: string, more: Record<string, unknown>, who = h.admin) => {
  const { content, revision } = await h.entry(key, who)
  await h.decide(key, { decision: 'change', content: { ...content, ...more }, revision }, who)
}
const open = () => h.pulls().filter(({ state }) => state === 'open')

test('a map without a home says so, and a repository without files gets all of it as one pull request', async () => {
  expect(await h.ask()).toEqual({ home: null, isHidden: false, mayChoose: true })
  await h.chosen()
  const [pull] = open()
  expect(h.pulls()).toHaveLength(1)
  expect(pull).toMatchObject({ head: 'nexgile/company-map', base: 'main', title: 'Company map: what people approved' })
  expect(pull!.body).toContain('`number/turnover`: is new here')
  expect(h.folder('nexgile/company-map')).toEqual(await h.out())
  expect(h.folder()).toEqual({})
  expect(await h.shown()).toMatchObject({
    repository: { id: h.repositoryId, name: REPO, provider: 'github' }, branch: 'main', folder: FOLDER, isLooking: false, waits: 0, problem: null,
    request: { number: pull!.number, state: 'open', entries: 8, isTakenOver: false },
  })
  // nothing is new: nothing happens
  const commits = h.person.log('nexgile/company-map').length
  await h.later(16)
  expect(h.person.log('nexgile/company-map')).toHaveLength(commits)
  expect(h.pulls()).toHaveLength(1)

  await h.merge(pull!.number)
  await h.work()
  expect(h.folder()).toEqual(await h.out())
  expect(await h.shown()).toMatchObject({ request: { state: 'merged' }, waits: 0, problem: null, commit: { id: h.gh.state.sha(REPO, 'main') } })
  expect(h.gh.state.sha(REPO, 'nexgile/company-map')).toBeNull()
  await h.later(16)
  expect(h.pulls()).toHaveLength(1)
})

test('a change in the repository waits beside what counts, and nothing goes back before somebody decided', async () => {
  const before = h.folder()[TURNOVER]!
  await h.push({ [TURNOVER]: before.replace('All invoices.', 'Invoices of this year.') })
  await h.work()
  expect(await h.entry('number/turnover')).toMatchObject({ state: 'approved', content: { description: expect.stringContaining('All invoices.') }, proposals: [{ changes: [{ path: ['description'] }] }] })
  expect(await h.shown()).toMatchObject({ waits: 1, problem: null })
  await h.later(16)
  expect(open()).toEqual([])
  // somebody takes it, somebody else approves it, and the two are the same
  const { proposals, revision } = await h.entry('number/turnover')
  await h.decide('number/turnover', { decision: 'take', proposal: proposals[0]!.digest, revision }, h.admin)
  await h.approve('number/turnover', h.owner)
  await h.later()
  expect(open()).toEqual([])
  expect(await h.shown()).toMatchObject({ waits: 0 })
  expect((await h.out())[TURNOVER]).toBe(h.folder()[TURNOVER]!)
})

test('what people approve on the page goes onto one pull request as long as it is open, and remarks in a file stay', async () => {
  await h.push({ [CLIENT]: `# Ask Sales before you change this.\n${h.folder()[CLIENT]!}` })
  await h.work()
  expect(await h.shown()).toMatchObject({ waits: 0, problem: null })
  await edit('word/client', { description: 'Whoever bought something.' })
  await h.later()
  // a draft is nothing that counts
  expect(open()).toEqual([])
  await h.approve('word/client', h.owner)
  await h.later()
  const [pull] = open()
  expect(pull).toMatchObject({ title: 'Company map: what people approved', body: expect.stringContaining('`word/client`: says something else now') })
  const file = h.folder(pull!.head)[CLIENT]!
  expect(file).toStartWith('# Ask Sales before you change this.\n')
  expect(file).toContain('Whoever bought something.')
  await edit('number/turnover', { title: 'Turnover of this year' })
  await h.approve('number/turnover', h.owner)
  await h.later()
  expect(open()).toHaveLength(1)
  expect(open()[0]!.body).toContain('`number/turnover`: says something else now')
  expect(h.folder(pull!.head)[TURNOVER]).toContain('Turnover of this year')
  await h.merge(pull!.number, 'squash')
  await h.work()
  expect(h.folder()[TURNOVER]).toContain('Turnover of this year')
  expect(await h.shown()).toMatchObject({ waits: 0, request: { state: 'merged' } })
  await h.later(16)
  expect(open()).toEqual([])
})
