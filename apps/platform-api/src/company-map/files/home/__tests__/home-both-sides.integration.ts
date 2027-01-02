/** The home of the company map, where both sides change (USE-9): nothing that somebody said goes away in silence. */
import { beforeAll, afterAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { smallMap } from '../../__tests__/files-world.ts'
import { orderLooks } from '../jobs.ts'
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

  test('that says what somebody approved on the page meanwhile is none: nothing waits, and nothing is written', async () => {
    await h.approved('word/client', { description: 'The same on both sides.' })
    const writes = await h.writes()
    await h.say(CLIENT, 'The same on both sides.')
    await h.work()
    expect([(await h.entry('word/client')).proposals ?? [], await h.writes()]).toEqual([[], writes])
    await h.later()
    expect([h.open(), await h.shown()]).toEqual([[], expect.objectContaining({ waits: 0, problem: null })])
  })

  test('and the same one approved on the page between the comparison and the moment in which it comes in: it is compared again', async () => {
    const { db } = h.env
    let comes = 0
    h.env.db = { ...db, async withOrg(orgId, work, options) {
      if (options?.name === 'company_map_home.come_in' && comes++ === 0) await h.approved('word/client', { description: 'At the same moment.' })
      return db.withOrg(orgId, work, options)
    } }
    try {
      await h.say(CLIENT, 'At the same moment.')
      await h.work()
    } finally { h.env.db = db }
    expect([(await h.entry('word/client')).proposals ?? [], comes]).toEqual([[], 2])
    await h.later()
    expect([h.open(), (await h.shown()).problem]).toEqual([[], null])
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

  test('of an entry that somebody took out, and that somebody brings back afterwards: it is a draft of the page, and nobody reads that something of the repository waits', async () => {
    await h.decide('word/client', { decision: 'take_out', revision: (await h.entry('word/client')).revision }, h.owner)
    await h.later()
    await h.inStep()
    expect(h.folder()[CLIENT]).toBeUndefined()
    const { revision, state } = await h.entry('word/client')
    expect(state).toBe('removed')
    await h.decide('word/client', { decision: 'bring_back', revision }, h.admin)
    expect([(await h.entry('word/client')).state, (await h.shown()).waits]).toEqual(['draft', 0])
    await h.approve('word/client', h.owner)
    await h.later()
    expect(Object.keys(h.folder(branch))).toContain(CLIENT)
  })

  test('and is there again with other words while its entry is taken out: once somebody brings the entry back these words wait beside it, and no pull request writes over them', async () => {
    const was = h.folder()[CLIENT]!
    await h.decide('word/client', { decision: 'take_out', revision: (await h.entry('word/client')).revision }, h.owner)
    await h.later()
    await h.inStep()
    await h.push({ [CLIENT]: was.replace(/^description: .*$/m, 'description: In other words.') })
    await h.work()
    await h.later()
    expect([Object.keys(h.folder(branch)).includes(CLIENT), (await h.shown()).waits]).toEqual([false, 0])
    await h.decide('word/client', { decision: 'bring_back', revision: (await h.entry('word/client')).revision }, h.admin)
    await h.later()
    const { proposals, revision, ...entry } = await h.entry('word/client')
    expect([entry.state, entry.content.description, proposals.map(({ changes }) => changes.map((change) => (change as { after?: unknown }).after))]).toEqual(['draft', /^description: (.*)$/m.exec(was)![1]!, [['In other words.']]])
    expect([(await h.shown()).waits, h.open()]).toEqual([1, []])
    // heard once it is as every other one: a look without news writes nothing
    const writes = await h.writes()
    await h.later(16)
    expect(await h.writes()).toBe(writes)
    await h.decide('word/client', { decision: 'turn_down', proposal: proposals[0]!.digest, revision, note: '' }, h.admin)
    await h.approve('word/client', h.owner)
    await h.later()
    expect(withoutRemarks({ [CLIENT]: h.folder(branch)[CLIENT]! })).toEqual(withoutRemarks({ [CLIENT]: was }))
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
  await h.decide('word/client', { decision: 'area', area: 'Support', revision: (await h.entry('word/client')).revision }, h.owner)
  await h.later()
  await h.inStep()
  const told = (await h.audits('company_map.home_read')).length
  const writes = await h.writes()
  await h.person.push({ 'README.md': 'Hello.', [`${FOLDER}-old/ontology/words/client.yaml`]: 'id: client\n' })
  await h.work()
  expect(await h.writes()).toBe(writes)
  expect(await h.shown()).toMatchObject({ commit: { id: h.gh.state.sha(REPO, 'main')! }, problem: null })
  // the areas are known as before, so nothing is to be written, and no line says that files were read
  await h.later()
  expect([(await h.audits('company_map.home_read')).length, h.open()]).toEqual([told, []])
})

test('a file that is known by another fingerprint and has the same bytes, as after a release that counts it in another way: nobody gets a pull request in which nothing changes', async () => {
  await h.inStep()
  const pulls = h.pulls().length
  const [{ n }] = (await h.w.t.admin`with u as (update company_map_home_files set digest = ${`sha256:${'0'.repeat(64)}`} where org_id = ${h.A} and entry_id = 'client' returning 1) select count(*)::int as n from u`) as [{ n: number }]
  expect(n).toBe(1)
  await h.later(16)
  expect([h.pulls().length, (await h.shown()).problem]).toEqual([pulls, null])
})

test('a pull request that somebody closed, and on whose branch somebody went on afterwards: that branch stays as they left it, and the next one has another name', async () => {
  await h.inStep()
  await h.approved('word/client', { description: 'That somebody closes.' })
  await h.later()
  const [closed] = h.open()
  await h.close(closed!.number)
  await h.say(CLIENT, 'Their own work.', { branch: closed!.head })
  await h.work()
  await h.approved('word/client', { description: 'And then this.' })
  await h.later()
  const [next] = h.open()
  expect([next!.head === closed!.head, h.said(CLIENT, closed!.head), h.said(CLIENT, next!.head)]).toEqual([false, 'Their own work.', 'And then this.'])
  await h.inStep()
})

test('a pull request without its branch, which a host still calls open: the branch is made again with what is missing, and nobody has taken it over', async () => {
  await h.inStep()
  const { host } = h.env
  await h.approved('word/client', { description: 'On a branch that goes.' })
  await h.later()
  const { number, head } = h.open()[0]!
  h.person.git(['update-ref', '-d', `refs/heads/${head}`])
  h.env.host = (orgId, repo) => {
    const real = host(orgId, repo)
    const readPullRequest: typeof real.readPullRequest = async (ref, which) => { const pull = await real.readPullRequest!(ref, which); return pull && which === number ? { ...pull, state: 'open' } : pull }
    return new Proxy(real, { get: (target, name) => (name === 'readPullRequest' ? readPullRequest : Reflect.get(target, name, target)) })
  }
  try {
    await h.approved('word/client', { description: 'On a new one.' })
    await h.later()
    const { problem, request } = await h.shown()
    expect([problem, request, h.said(CLIENT, h.open().at(-1)!.head)]).toEqual([null, expect.objectContaining({ state: 'open', isTakenOver: false }), 'On a new one.'])
  } finally { h.env.host = host }
})

test('a pull request that is merged, and on whose branch somebody went on afterwards: their branch stays', async () => {
  await h.inStep()
  await h.approved('word/client', { description: 'That is merged.' })
  await h.later()
  const { number, head } = h.open()[0]!
  await h.merge(number)
  await h.say(CLIENT, 'Their own work after the merge.', { branch: head })
  await h.work()
  expect([(await h.shown()).request?.state, h.said(CLIENT, head)]).toEqual(['merged', 'Their own work after the merge.'])
  h.person.git(['update-ref', '-d', `refs/heads/${head}`])
})

test('a pull request of which somebody writes a part into the home by hand: the page says how much it still brings', async () => {
  await h.inStep()
  await h.approved('word/client', { description: 'One of two.' })
  await h.approved('thing/customer', { description: 'The other one.' })
  await h.later()
  const { head } = h.open()[0]!
  expect((await h.shown()).request).toMatchObject({ entries: 2 })
  await h.push({ [THING]: h.folder(head)[THING]! })
  await h.work()
  await h.later()
  expect((await h.shown()).request).toMatchObject({ state: 'open', entries: 1 })
})

test('approvals one after the other are one commit: the look waits two minutes for them, and a look without news reads no commit again', async () => {
  await h.inStep()
  const cameAt = async () => (await h.w.t.admin`select came_at::text as at from company_map_homes where org_id = ${h.A}`)[0]!.at as string
  const before = await cameAt()
  await h.later(16)
  expect(await cameAt()).toBe(before)
  await h.approved('word/client', { description: 'The first of a row.' })
  expect(await orderLooks(h.env)).toBe(0)
  await h.approved('thing/customer', { description: 'The second of a row.' })
  h.w.clock.now += 2 * 60_000 + 1
  expect(await orderLooks(h.env)).toBe(1)
  await h.work()
  expect(h.person.log(`main..${h.open()[0]!.head}`)).toEqual(['Company map: 2 entries'])
})

test('a push to another branch of the repository orders no look, and one to the branch of the home does', async () => {
  await h.inStep()
  const askedAt = async () => (await h.w.t.admin`select asked_at::text as at from company_map_homes where org_id = ${h.A}`)[0]!.at as string | null
  const before = await askedAt()
  h.person.git(['update-ref', 'refs/heads/their-work', h.gh.state.sha(REPO, 'main')!])
  await h.say(CLIENT, 'Not finished.', { branch: 'their-work' })
  await h.work()
  expect(await askedAt()).toBe(before)
  await h.say(CLIENT, 'Finished.')
  await h.work()
  expect(await askedAt()).not.toBe(before)
  const { proposals, revision } = await h.entry('word/client')
  await h.decide('word/client', { decision: 'turn_down', proposal: proposals[0]!.digest, revision, note: '' }, h.admin)
  await h.later()
})

test('a text to which somebody said no, and which is written again after the home had another one: nobody is asked twice, and it goes back again', async () => {
  await h.inStep()
  const { description } = (await h.entry('word/client')).content as { description: string }
  await h.say(CLIENT, 'To this somebody says no.')
  await h.work()
  const { proposals, revision } = await h.entry('word/client')
  await h.decide('word/client', { decision: 'turn_down', proposal: proposals[0]!.digest, revision, note: 'No.' }, h.admin)
  await h.later()
  await h.merge(h.open()[0]!.number)
  await h.work()
  expect(h.said(CLIENT)).toBe(description)
  await h.say(CLIENT, 'To this somebody says no.')
  await h.work()
  expect((await h.entry('word/client')).proposals ?? []).toEqual([])
  await h.later()
  expect(h.said(CLIENT, h.open()[0]!.head)).toBe(description)
})

test('an area that only the head of the files says, of an entry on which nobody has decided, is still known after a commit that changes no file of the map', async () => {
  await h.decide('word/client', { decision: 'area', area: 'Care', revision: (await h.entry('word/client')).revision }, h.owner)
  await h.later()
  await h.inStep()
  await h.push({ 'company-map.yaml': h.folder()['company-map.yaml']!.replace('word/client: Care', 'word/client: Care\n  number/boxes: Finance'), 'ontology/numbers/boxes.yaml': parcels('Boxes.').replaceAll('parcels', 'boxes') })
  await h.work()
  expect(await h.entry('number/boxes')).toMatchObject({ state: 'draft', area: 'Finance' })
  await h.push({ 'README.md': '# Something else\n' })
  await h.work()
  await h.later()
  expect(h.open()).toEqual([])
  await h.approve('number/boxes', h.owner)
})
