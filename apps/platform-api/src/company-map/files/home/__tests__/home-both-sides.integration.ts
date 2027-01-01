/** The home of the company map, where both sides change (USE-9): nothing that somebody said goes away in silence. */
import { beforeAll, afterAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { smallMap } from '../../__tests__/files-world.ts'
import { FOLDER, homeWorld, REPO, withoutRemarks, type HomeWorld } from './home-world.ts'

setDefaultTimeout(60_000)
let h: HomeWorld
beforeAll(async () => {
  h = await homeWorld('homeboth')
  await smallMap(h)
}, 180_000)
afterAll(async () => { await h?.end() }, 60_000)
beforeEach(() => h.inStep())

const CLIENT = 'ontology/words/client.yaml'
const TURNOVER = 'ontology/numbers/turnover.yaml'
const THING = 'ontology/things/customer.yaml'
const parcels = (words: string) => `id: parcels\ntitle: Parcels\ndescription: ${words}\nobject: invoice\nformula: count()\nsource: { kind: database, ref: crm }\nowner: role:sales-lead\nvalid: { from: 2026-05-01, until: null }\n`
const PARCELS = 'ontology/numbers/parcels.yaml'
const branch = 'nexgile/company-map'

describe('a change in the repository', () => {
  test('that somebody turns down goes back to what counts, by a pull request', async () => {
    await h.say(CLIENT, 'Nobody wants this.')
    await h.work()
    const { proposals, revision } = await h.entry('word/client')
    expect(proposals).toHaveLength(1)
    await h.decide('word/client', { decision: 'turn_down', proposal: proposals[0]!.digest, revision, note: 'No.' }, h.admin)
    await h.later()
    expect(h.open()).toHaveLength(1)
    expect(withoutRemarks(h.folder(branch))).toEqual(withoutRemarks(await h.out()))
    expect(h.said(CLIENT)).toBe('Nobody wants this.')
    // somebody says it again, in another commit: the answer is known, and nobody is asked twice
    await h.push({ [TURNOVER]: `${h.folder()[TURNOVER]!}# a remark\n` })
    await h.work()
    expect((await h.entry('word/client')).proposals ?? []).toEqual([])
    expect(h.open()).toHaveLength(1)
  })

  test('that somebody goes on with is theirs, and then the repository gets what came out', async () => {
    await h.say(CLIENT, 'From the repository.')
    await h.work()
    const { proposals, revision, content } = await h.entry('word/client')
    const { entry } = await h.decide('word/client', { decision: 'take', proposal: proposals[0]!.digest, revision }, h.admin)
    await h.decide('word/client', { decision: 'change', content: { ...content, description: 'From both.' }, revision: entry.revision }, h.admin)
    await h.later()
    // nobody has decided yet
    expect(h.open()).toEqual([])
    await h.approve('word/client', h.owner)
    await h.later()
    expect(h.said(CLIENT, branch)).toBe('From both.')
  })

  test('and one on the page, of the same entry: the one of the repository waits beside, and its file stays until somebody decided', async () => {
    await h.approved('word/client', { description: 'From the page.' })
    await h.say(CLIENT, 'From the repository.')
    await h.work()
    expect(await h.entry('word/client')).toMatchObject({ state: 'approved', content: { description: 'From the page.' }, proposals: [{ changes: [{ path: ['description'] }] }] })
    await h.later()
    expect(h.open()).toEqual([])
    expect(h.said(CLIENT)).toBe('From the repository.')
    expect(await h.shown()).toMatchObject({ waits: 1 })
    // the other entries do not wait for it
    await h.approved('thing/customer', { description: 'Another one.' })
    await h.later()
    expect(h.open()).toHaveLength(1)
    expect([h.said(THING, branch), h.said(CLIENT, branch)]).toEqual(['Another one.', 'From the repository.'])
    const { proposals, revision } = await h.entry('word/client')
    await h.decide('word/client', { decision: 'turn_down', proposal: proposals[0]!.digest, revision, note: '' }, h.admin)
    await h.later()
    expect(h.open()).toHaveLength(1)
    expect([h.said(THING, branch), h.said(CLIENT, branch)]).toEqual(['Another one.', 'From the page.'])
  })

  test('on top of a pull request that is open: the pull request begins anew where the branch is now', async () => {
    await h.approved('word/client', { description: 'From the page, first.' })
    await h.later()
    const [first] = h.open()
    await h.push({ [CLIENT]: `# Somebody was here.\n${h.folder()[CLIENT]!}` })
    await h.work()
    const [second] = h.open()
    expect(h.open()).toHaveLength(1)
    expect(second!.number).toBeGreaterThan(first!.number)
    expect(h.folder(branch)[CLIENT]).toStartWith('# Somebody was here.\n')
    expect(h.said(CLIENT, branch)).toBe('From the page, first.')
    expect(h.pulls().find(({ number }) => number === first!.number)).toMatchObject({ state: 'closed', merged: false })
  })
})

describe('a new entry in the repository', () => {
  test('that somebody takes out goes there as well, and one that somebody approved stays', async () => {
    await h.push({ [PARCELS]: parcels('All of them.') })
    await h.work()
    expect((await h.shown()).problem).toBeNull()
    expect(await h.entry('number/parcels')).toMatchObject({ state: 'draft', counts: false })
    expect(await h.shown()).toMatchObject({ waits: 1 })
    expect(h.open()).toEqual([])
    await h.decide('number/parcels', { decision: 'take_out', revision: (await h.entry('number/parcels')).revision }, h.admin)
    await h.later()
    expect(h.open()[0]).toMatchObject({ body: expect.stringContaining('`number/parcels`: was taken out of the map') })
    expect(Object.keys(h.folder(branch))).not.toContain(PARCELS)
    await h.merge(h.open()[0]!.number)
    await h.work()
    expect(h.folder()[PARCELS]).toBeUndefined()

    // only a person brings back what a person took out
    await h.push({ [PARCELS]: parcels('All of them, again.') })
    await h.work()
    expect((await h.list()).entries.map(({ kind, id }) => `${kind}/${id}`)).not.toContain('number/parcels')
    await h.later()
    expect(Object.keys(h.folder(branch))).not.toContain(PARCELS)
  })

  test('that is deleted there again before anybody decided is gone', async () => {
    const path = 'ontology/numbers/letters.yaml'
    await h.push({ [path]: parcels('Letters.').replaceAll('parcels', 'letters') })
    await h.work()
    expect(await h.entry('number/letters')).toMatchObject({ state: 'draft' })
    await h.push({ [path]: null })
    await h.work()
    expect((await h.list()).entries.map(({ id }) => id)).not.toContain('letters')
    expect(await h.shown()).toMatchObject({ waits: 0 })
    // and back with the same words
    await h.push({ [path]: parcels('Letters.').replaceAll('parcels', 'letters') })
    await h.work()
    expect(await h.entry('number/letters')).toMatchObject({ state: 'draft' })
    await h.approve('number/letters', h.owner)
  })
})

describe('a file that is deleted', () => {
  test('wants the entry out, which counts until a person says so', async () => {
    await h.push({ [CLIENT]: null })
    await h.work()
    expect(await h.entry('word/client')).toMatchObject({ state: 'approved', leave: { by: null, byCode: true } })
    expect(await h.shown()).toMatchObject({ waits: 1 })
    await h.later()
    expect(h.open()).toEqual([])
    // no: it stays, and the repository gets it back
    await h.decide('word/client', { decision: 'keep', revision: (await h.entry('word/client')).revision }, h.owner)
    await h.later()
    expect(withoutRemarks(h.folder(branch))).toEqual(withoutRemarks(await h.out()))
    expect(Object.keys(h.folder(branch))).toContain(CLIENT)
  })

  test('and the entry is taken out: both have it no more', async () => {
    const was = h.folder()[CLIENT]!
    await h.push({ [CLIENT]: null })
    await h.work()
    await h.decide('word/client', { decision: 'take_out', revision: (await h.entry('word/client')).revision }, h.owner)
    await h.later()
    expect(h.open()).toEqual([])
    expect(withoutRemarks(h.folder())).toEqual(withoutRemarks(await h.out()))
    // a person brings it back, and approves it
    await h.decide('word/client', { decision: 'bring_back', revision: (await h.w.t.admin`select revision::int as n from company_map_entries where entry_id = 'client'`)[0]!.n as number }, h.admin)
    await h.approve('word/client', h.owner)
    await h.later()
    expect(h.folder(branch)[CLIENT]).toBe(was)
  })

  test('by moving it to the other ending is no change', async () => {
    const before = h.folder()[CLIENT]!
    await h.push({ [CLIENT]: null, [CLIENT.replace('.yaml', '.yml')]: before })
    await h.work()
    expect(await h.entry('word/client')).toMatchObject({ state: 'approved', leaving: false, proposals: [] })
    await h.approved('word/client', { description: 'In the file with the other ending.' })
    await h.later()
    expect(h.said(CLIENT.replace('.yaml', '.yml'), branch)).toBe('In the file with the other ending.')
    expect(Object.keys(h.folder(branch))).not.toContain(CLIENT)
    await h.merge(h.open()[0]!.number)
    await h.work()
    await h.push({ [CLIENT]: h.folder()[CLIENT.replace('.yaml', '.yml')]!, [CLIENT.replace('.yaml', '.yml')]: null })
    await h.work()
  })
})

describe('an entry that is taken out on the page', () => {
  test('takes its file along, and its line in the head', async () => {
    await h.decide('number/in-stock', { decision: 'area', area: 'Logistics', revision: (await h.entry('number/in-stock', h.owner)).revision }, h.owner)
    await h.decide('word/client', { decision: 'area', area: 'Sales', revision: (await h.entry('word/client')).revision }, h.owner)
    await h.later()
    expect(h.person.log(`main..${branch}`)).toEqual(['Company map: areas'])
    expect(h.folder(branch)['company-map.yaml']).toContain('number/in-stock: Logistics')
    await h.decide('number/in-stock', { decision: 'take_out', revision: (await h.entry('number/in-stock', h.owner)).revision }, h.owner)
    await h.later()
    expect(h.open()).toHaveLength(1)
    const { 'company-map.yaml': head, ...files } = h.folder(branch)
    expect(head).toContain('word/client: Sales')
    expect(head).not.toContain('in-stock')
    expect(Object.keys(files)).not.toContain('ontology/numbers/in-stock.yaml')
    expect(withoutRemarks(h.folder(branch))).toEqual(withoutRemarks(await h.out()))
  })
})

describe('an older text', () => {
  test('that the platform wrote itself, and that somebody merges late, is no proposal', async () => {
    await h.approved('word/client', { description: 'The first text.' })
    await h.later()
    const [{ number } = { number: 0 }] = h.open()
    await h.approved('word/client', { description: 'The second text.' })
    await h.merge(number)
    await h.work()
    expect((await h.entry('word/client')).proposals ?? []).toEqual([])
    await h.later()
    expect(h.open()).toHaveLength(1)
    expect([h.said(CLIENT), h.said(CLIENT, branch)]).toEqual(['The first text.', 'The second text.'])
  })

  test('that somebody goes back to in the repository is one', async () => {
    await h.approved('word/client', { description: 'The third text.' })
    await h.later()
    const [{ number } = { number: 0 }] = h.open()
    await h.merge(number)
    await h.work()
    await h.say(CLIENT, 'The second text.')
    await h.work()
    expect(await h.entry('word/client')).toMatchObject({ content: { description: 'The third text.' }, proposals: [{ changes: [{ path: ['description'] }] }] })
    expect(await h.shown()).toMatchObject({ waits: 1 })
    const { proposals, revision } = await h.entry('word/client')
    await h.decide('word/client', { decision: 'turn_down', proposal: proposals[0]!.digest, revision, note: '' }, h.admin)
    await h.later()
  })
})

describe('the pull request', () => {
  test('that somebody closes is not made again, until the map says something else or somebody wants it', async () => {
    await h.approved('word/client', { description: 'Nobody merges this.' })
    await h.later()
    await h.close(h.open()[0]!.number)
    await h.work()
    expect(await h.shown()).toMatchObject({ request: { state: 'closed' }, problem: null })
    await h.later(16)
    expect(h.open()).toEqual([])
    expect((await h.w.call(h.admin, 'POST', h.home('/look'))).status).toBe(200)
    await h.work()
    expect(h.open()).toHaveLength(1)
    await h.close(h.open()[0]!.number)
    await h.approved('thing/customer', { description: 'And this is new.' })
    await h.later()
    expect(h.open()).toHaveLength(1)
    expect([h.said(THING, h.open()[0]!.head), h.said(CLIENT, h.open()[0]!.head)]).toEqual(['And this is new.', 'Nobody merges this.'])
  })

  test('on whose branch somebody else pushed is theirs: nothing of theirs is written over', async () => {
    await h.approved('word/client', { description: 'From the map.' })
    await h.later()
    const [{ number } = { number: 0 }] = h.open()
    await h.say(CLIENT, 'A better word.', { branch })
    await h.work()
    expect(await h.shown()).toMatchObject({ request: { number, state: 'open', isTakenOver: true } })
    await h.approved('thing/customer', { description: 'This waits.' })
    await h.later()
    expect(h.open()).toHaveLength(1)
    expect(h.said(CLIENT, branch)).toBe('A better word.')
    // merged, their words wait for a person like every change there, and the rest goes into the next one
    await h.merge(number)
    await h.work()
    await h.later()
    expect((await h.entry('word/client')).proposals).toHaveLength(1)
    expect(h.open()).toHaveLength(1)
    expect(h.said(THING, h.open()[0]!.head)).toBe('This waits.')
    const { proposals, revision } = await h.entry('word/client')
    await h.decide('word/client', { decision: 'turn_down', proposal: proposals[0]!.digest, revision, note: '' }, h.admin)
    await h.later()
  })

  test('closes by itself when somebody did the same in the repository', async () => {
    await h.approved('word/client', { description: 'The same on both sides.' })
    await h.later()
    const [{ number, head } = { number: 0, head: '' }] = h.open()
    await h.say(CLIENT, 'The same on both sides.')
    await h.work()
    expect(h.open()).toEqual([])
    expect(h.pulls().find((pull) => pull.number === number)).toMatchObject({ state: 'closed', merged: false })
    expect(h.gh.state.sha(REPO, head)).toBeNull()
    expect(await h.shown()).toMatchObject({ request: null, problem: null, waits: 0 })
  })

  test('never stands on a branch that somebody else has under this name', async () => {
    h.person.git(['update-ref', `refs/heads/${branch}`, h.gh.state.sha(REPO, 'main')!])
    const theirs = await h.person.push({ 'README.md': 'Mine.' }, { branch })
    await h.approved('word/client', { description: 'Beside somebody.' })
    await h.later()
    expect(h.open()[0]!.head).toBe(`${branch}-2`)
    expect(h.gh.state.sha(REPO, branch)).toBe(theirs)
    await h.merge(h.open()[0]!.number)
    await h.work()
    h.person.git(['update-ref', '-d', `refs/heads/${branch}`])
  })
})

test('an area in the head of the files counts for new entries, and else the page decides', async () => {
  const head = h.folder()['company-map.yaml']!
  await h.push({ 'company-map.yaml': head.replace('word/client: Sales', 'word/client: Finance\n  number/stamps: Finance'), 'ontology/numbers/stamps.yaml': parcels('Stamps.').replaceAll('parcels', 'stamps') })
  await h.work()
  expect((await h.entry('number/stamps')).area).toBe('Finance')
  expect((await h.entry('word/client')).area).toBe('Sales')
  await h.later()
  expect(h.folder(branch)['company-map.yaml']).toContain('word/client: Sales')
  await h.approve('number/stamps', h.owner)
})

test('files outside of the folder are nobody\'s, and a commit beside it changes nothing', async () => {
  const writes = await h.writes()
  await h.person.push({ 'README.md': 'Hello.', [`${FOLDER}-old/ontology/words/client.yaml`]: 'id: client\n' })
  await h.work()
  expect(await h.writes()).toBe(writes)
  expect(await h.shown()).toMatchObject({ commit: { id: h.gh.state.sha(REPO, 'main')! }, problem: null })
})
