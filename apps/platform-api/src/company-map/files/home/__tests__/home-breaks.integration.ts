/** What can go wrong with the home of the company map (USE-9): files with mistakes, folders that go, hosts that refuse, and programs that stop at any moment. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { COMPANY_MAP_HOME_LIMITS as L, COMPANY_MAP_LIMITS as M, type CompanyMapHomeProblem } from '@nexgile/platform-client'
import { GitHubAuthError, GitHubError, GitHubRateLimitError } from '../../../../modules/git/github/client.ts'
import { BitbucketHostRequestError } from '../../../../specs/repo-sync/bitbucket-host-client.ts'
import { GitHostBranchMovedError, type GitHostClient } from '../../../../specs/repo-sync/git-host.ts'
import { hostWith } from '../../../../studio/git/__tests__/git-world.ts'
import { smallMap } from '../../__tests__/files-world.ts'
import { lookAtHome } from '../run.ts'
import { LEASE_MS } from '../store.ts'
import { homeWorld, REPO, withoutRemarks, type HomeWorld } from './home-world.ts'

setDefaultTimeout(110_000)
let h: HomeWorld
let host: HomeWorld['env']['host']
beforeAll(async () => {
  h = await homeWorld('homebreak')
  host = h.env.host
  await smallMap(h)
}, 180_000)
afterAll(async () => { await h?.end() }, 60_000)
beforeEach(async () => { h.env.host = host; await h.inStep() })

const CLIENT = 'ontology/words/client.yaml'
const TURNOVER = 'ontology/numbers/turnover.yaml'
const ORDER = 'ontology/objects/order.yaml'
const branch = 'nexgile/company-map'
const problem = async () => (await h.shown()).problem
const proposals = async (key: string) => (await h.entry(key, h.owner)).proposals
/** At the first call with this name. */
const failing = (name: string, error: () => Error, times = 1): void => {
  let left = times
  h.env.host = (orgId, repo) => hostWith(host(orgId, repo), async (when, called) => { if (when === 'before' && called === name && left-- > 0) throw error() })
}

describe('files with mistakes', () => {
  test('nothing of their commit comes in, and each mistake is shown with its line; repaired, all of it comes in', async () => {
    const before = h.folder()
    const writes = await h.writes()
    await h.push({
      [CLIENT]: before[CLIENT]!.replace(/^description: .*$/m, 'description: This one is fine.'),
      [TURNOVER]: before[TURNOVER]!.replace(/^object: .*$/m, 'object: nothing-like-that'),
      [ORDER]: `${before[ORDER]!}colour: red\n`,
      'ontology/numbers/broken.yaml': 'id: broken\ntitle: [open\n',
      'ontology/numbres/typo.yaml': 'id: typo\n',
    })
    await h.work()
    const found = await problem()
    expect(found).toMatchObject({ code: 'mistakes', commit: { id: h.gh.state.sha(REPO, 'main')! }, total: 4 })
    expect(found!.mistakes.map(({ file, line }) => [file, typeof line])).toEqual([['ontology/numbers/broken.yaml', 'number'], ['ontology/numbers/turnover.yaml', 'number'], ['ontology/numbres/typo.yaml', 'object'], ['ontology/objects/order.yaml', 'number']])
    expect(await h.writes()).toBe(writes)
    // what people approve waits until somebody repaired the files, and nothing is read over and over
    await h.approved('thing/customer', { description: 'This waits.' })
    await h.later(5)
    expect(h.open()).toEqual([])
    await h.push({ [TURNOVER]: before[TURNOVER]!, [ORDER]: before[ORDER]!, 'ontology/numbers/broken.yaml': null, 'ontology/numbres/typo.yaml': null })
    await h.work()
    expect(await h.shown()).toMatchObject({ problem: null, waits: 1, request: { state: 'open', entries: 1 } })
    expect(await proposals('word/client')).toHaveLength(1)
    await settle('word/client')
  })

  test('a link, a file twice and a file that is too large are mistakes, and a file as Windows writes it is not', async () => {
    await h.push({ 'ontology/words/linked.yaml': { link: 'client.yaml' }, 'ontology/words/large.yaml': `id: large\ntitle: Large\ndescription: ${'x'.repeat(1024 * 1024)}\n`, [CLIENT.replace('.yaml', '.yml')]: h.folder()[CLIENT]! })
    await h.work()
    expect((await problem())!.mistakes.map(({ file, message }) => [file, message])).toEqual([
      [CLIENT.replace('.yaml', '.yml'), `"${CLIENT}" is there as well. The two are one file.`], ['ontology/words/large.yaml', 'This file is larger than 1 MB.'], ['ontology/words/linked.yaml', 'This is a link and no file.'],
    ])
    await h.push({ 'ontology/words/linked.yaml': null, 'ontology/words/large.yaml': null, [CLIENT.replace('.yaml', '.yml')]: null, [CLIENT]: `\uFEFF${h.folder()[CLIENT]!.replaceAll('\n', '\r\n')}` })
    await h.work()
    expect([await problem(), await proposals('word/client')]).toEqual([null, []])
    await h.approved('word/client', { description: 'With the ends of lines as they were.' })
    await h.later()
    const file = h.folder(branch)[CLIENT]!
    expect(file).toStartWith('\uFEFF')
    expect(file).toContain('description: With the ends of lines as they were.\r\n')
    expect(file.replaceAll('\r\n', '')).not.toContain('\n')
    await h.merge(h.open()[0]!.number)
    await h.work()
    await h.push({ [CLIENT]: h.folder()[CLIENT]!.replaceAll('\r\n', '\n').replace('\uFEFF', '') })
    await h.work()
  })
})

test('a folder that goes in one commit takes nothing with it, and is there again as soon as it is', async () => {
  const before = h.folder()
  await h.push(Object.fromEntries(Object.keys(before).map((path) => [path, null])))
  await h.work()
  expect(await problem()).toMatchObject({ code: 'folder_gone', commit: { id: h.gh.state.sha(REPO, 'main')! } })
  expect((await h.list('', h.owner)).entries.filter(({ leaving }) => leaving)).toEqual([])
  await h.later(16)
  expect([(await problem())!.code, h.open()]).toEqual(['folder_gone', []])
  await h.push(before)
  await h.work()
  expect(await h.shown()).toMatchObject({ problem: null, waits: 0 })
})

describe('more in the folder than the map', () => {
  /** What the host says about its files, changed on the way. */
  const listed = (change: (list: Awaited<ReturnType<GitHostClient['readTreeListing']>>) => object): void => {
    h.env.host = (orgId, repo) => {
      const real = host(orgId, repo)
      return new Proxy(real, { get: (target, name) => (name === 'readTreeListing' ? async (...args: Parameters<GitHostClient['readTreeListing']>) => { const list = await target.readTreeListing(...args); return { ...list, ...change(list) } } : Reflect.get(target, name, target)) })
    }
  }
  const words = (count: number, text: (n: number) => string | null) => Object.fromEntries(Array.from({ length: count }, (_, n) => [`ontology/words/many-${n}.yaml`, text(n)]))
  const word = (n: number) => `id: many-${n}\ntitle: Many ${n}\ndescription: One of many.\nsource: { kind: person, ref: Olivia }\nowner: role:sales-head\nvalid: { from: 2027-01-01, until: null }\n`

  test('what is no file of the map is not read, however large it is, and nobody is told that it is a mistake', async () => {
    const others = { 'README.md': '# Ours\n', 'ontology/README.md': '# The map\n', 'picture.png': 'x'.repeat(2 * 1024 * 1024), 'scripts/check.sh': 'exit 0\n' }
    let read = 0
    h.env.host = (orgId, repo) => hostWith(host(orgId, repo), async (when, name) => { if (when === 'before' && name === 'readBlob') read++ })
    await h.push(others)
    await h.work()
    expect([await problem(), read]).toEqual([null, 0])
    await h.push(Object.fromEntries(Object.keys(others).map((path) => [path, null])))
    await h.work()
  })

  test('a repository that its host does not list whole: nothing comes in, and it goes on once it does', async () => {
    const writes = await h.writes()
    await h.say(CLIENT, 'Not before the list is whole.')
    listed(() => ({ truncated: true }))
    await h.work()
    expect([await problem(), await h.writes()]).toEqual([expect.objectContaining({ code: 'repository_too_large', mistakes: [] }), writes])
    h.env.host = host
    await h.later(16)
    expect([await problem(), (await proposals('word/client')).length]).toEqual([null, 1])
    await settle('word/client')
  })

  test('more new files than one look takes, or larger ones: none of them comes in, and it is said how many there are', async () => {
    const writes = await h.writes()
    await h.push(words(L.files + 1, word))
    await h.work()
    expect([await problem(), await h.writes()]).toEqual([expect.objectContaining({ code: 'too_many', total: L.files + 1 }), writes])
    await h.push(words(L.files + 1, (n) => (n < 65 ? word(n) : null)))
    listed(({ entries }) => ({ entries: entries.map((one) => (one.path.includes('/many-') ? { ...one, size: 1024 * 1024 } : one)) }))
    await h.work()
    expect([await problem(), await h.writes()]).toEqual([expect.objectContaining({ code: 'too_many', total: 65 }), writes])
    h.env.host = host
    await h.push(words(65, () => null))
    await h.work()
    expect([await problem(), await h.writes()]).toEqual([null, writes])
  })

  test('a new entry for a map that is full: it does not come in, one that is there can still change, and it comes in once there is room', async () => {
    await h.w.t.admin`
      insert into company_map_entries select (jsonb_populate_record(e, jsonb_build_object('entry_id', 'filler-' || n, 'state', 'draft', 'about', e.about::jsonb - 'inCode', 'content', e.content::jsonb || jsonb_build_object('id', 'filler-' || n)))).* from company_map_entries e,
        generate_series(1, ${M.entries}::int - (select count(*)::int from company_map_entries where org_id = ${h.A} and state <> 'removed')) n where e.org_id = ${h.A} and e.kind = 'word' and e.entry_id = 'client'`
    try {
      const writes = await h.writes()
      await h.push(words(1, word))
      await h.work()
      expect([await problem(), await h.writes()]).toEqual([expect.objectContaining({ code: 'map_full' }), writes])
      await h.push(words(1, () => null))
      await h.say(CLIENT, 'A change needs no room.')
      await h.work()
      expect([await problem(), (await proposals('word/client')).length]).toEqual([null, 1])
      await h.push(words(1, word))
      await h.work()
      expect((await problem())?.code).toBe('map_full')
    } finally { await h.w.t.admin`delete from company_map_entries where org_id = ${h.A} and entry_id like 'filler-%'` }
    await h.later(16)
    expect([await problem(), (await h.entry('word/many-0', h.owner)).state]).toEqual([null, 'draft'])
    await settle('word/client')
    await h.decide('word/many-0', { decision: 'take_out', revision: (await h.entry('word/many-0', h.owner)).revision }, h.owner)
    await h.later()
  })
})

/** Nobody wants what waits there. */
async function settle(key: string): Promise<void> {
  for (const { digest } of await proposals(key)) await h.decide(key, { decision: 'turn_down', proposal: digest, revision: (await h.entry(key, h.owner)).revision, note: '' }, h.owner)
  await h.later()
}

describe('the host', () => {
  const cases: Array<[CompanyMapHomeProblem, string, () => Error, { soon: boolean }]> = [
    ['not_answering', 'getBranchHead', () => new GitHubError('GET /branch', 502, 'Bad gateway'), { soon: true }],
    ['no_right', 'createBranch', () => new GitHubAuthError('POST /refs', 403, 'Resource not accessible by integration'), { soon: false }],
    ['branch_protected', 'createCommit', () => new GitHubAuthError('POST /commits', 403, 'Repository rule violations found: changes must be made through a pull request'), { soon: false }],
  ]
  for (const [code, name, error, { soon }] of cases) {
    test(`says ${code}: it is shown, and it goes on by itself once that is over`, async () => {
      await h.approved('word/client', { description: `Kept for after ${code}.` })
      failing(name, error, 1)
      await h.later()
      expect(await problem()).toMatchObject({ code, mistakes: [], total: 0 })
      const { since } = (await problem())!
      await h.later(1)
      expect((await problem())?.since).toBe(since)
      await h.later(soon ? 2 : 16)
      expect(await problem()).toBeNull()
      expect(h.open()).toHaveLength(1)
      expect(h.said(CLIENT, branch)).toBe(`Kept for after ${code}.`)
    })
  }

  test('does not answer for a while: the page says since when, and not when it was asked last', async () => {
    await h.approved('word/client', { description: 'After a while.' })
    failing('getBranchHead', () => new GitHubError('GET /branch', 502, 'Bad gateway'), 2)
    await h.later()
    const { since } = (await problem())!
    const { lookedAt } = await h.shown()
    await h.later(5)
    expect([(await problem())!.since, (await h.shown()).lookedAt === lookedAt]).toEqual([since, false])
    await h.later(5)
    expect(await problem()).toBeNull()
  })

  test('has no such branch any more, or not even the repository: these are two sentences', async () => {
    const without = (gone: boolean): void => {
      h.env.host = (orgId, repo) => {
        const more: Partial<GitHostClient> = { getBranchHead: async () => null, assertReadable: async () => { if (gone) throw new BitbucketHostRequestError('repositories.get', 404, 'The repository is not there, or the connection may not see it.', false) } }
        return new Proxy(host(orgId, repo), { get: (target, name) => Reflect.get(more, name) ?? Reflect.get(target, name, target) })
      }
    }
    without(false)
    await h.later(16)
    expect((await problem())?.code).toBe('no_branch')
    without(true)
    await h.later(16)
    expect((await problem())?.code).toBe('repository_gone')
    h.env.host = host
    await h.later(16)
    expect(await problem()).toBeNull()
  })

  test('is switched off for the organisation: it is not asked, and the page says so', async () => {
    const { isHostOn } = h.env
    let asked = 0
    h.env.host = (orgId, repo) => hostWith(host(orgId, repo), async () => { asked++ })
    h.env.isHostOn = () => false
    try {
      await h.later(16)
      expect([(await problem())?.code, asked]).toEqual(['turned_off', 0])
    } finally { h.env.isHostOn = isHostOn }
    await h.later(16)
    expect([await problem(), asked > 0]).toEqual([null, true])
  })

  test('wants a pause: nobody asks it before', async () => {
    await h.approved('word/client', { description: 'After the pause.' })
    let asked = 0
    const until = h.w.clock.now + 40 * 60_000
    h.env.host = (orgId, repo) => hostWith(host(orgId, repo), async (when) => { if (when === 'after') return; asked++; if (h.w.clock.now < until) throw new GitHubRateLimitError('GET /branch', 403, 'API rate limit exceeded', until) })
    await h.later()
    expect(await problem()).toMatchObject({ code: 'rate_limited' })
    expect(asked).toBe(1)
    await h.later(20)
    expect(asked).toBe(1)
    await h.later(25)
    expect(await problem()).toBeNull()
    expect(h.said(CLIENT, branch)).toBe('After the pause.')
  })
})

describe('somebody pushes to the branch of the platform in the moment in which it commits there', () => {
  /** Right before the calls with this name, `times` times. */
  const pushing = (name: string, times = 1): void => {
    let left = times
    h.env.host = (orgId, repo) => hostWith(host(orgId, repo), async (when, called) => {
      if (when === 'before' && called === name && left-- > 0) await h.person.push({ [`notes-${left}.md`]: 'Mine.\n' }, { branch, told: false })
    })
  }
  const mine = (ref: string) => Object.keys(h.person.folder('', ref)).filter((path) => path.startsWith('notes-'))

  test('onto the one of an open pull request: the commit of the person stays, and the pull request is theirs', async () => {
    await h.approved('word/client', { description: 'Said first.' })
    await h.later()
    const number = h.open()[0]!.number
    await h.approved('thing/customer', { description: 'Said second.' })
    pushing('updateBranch')
    await h.later()
    expect([mine(branch), h.said(CLIENT, branch)]).toEqual([['notes-0.md'], 'Said first.'])
    expect(await h.shown()).toMatchObject({ problem: null, request: { number, state: 'open', isTakenOver: true } })
    // what the map says more goes out with the next one
    await h.merge(number)
    await h.later()
    expect([h.open().length, h.said('ontology/things/customer.yaml', h.open()[0]!.head)]).toEqual([1, 'Said second.'])
  })

  test('with a branch of the same name: theirs stays as it is, and ours is called otherwise', async () => {
    await h.approved('word/client', { description: 'Beside the one of a person.' })
    if (h.gh.state.sha(REPO, branch)) h.person.git(['update-ref', '-d', `refs/heads/${branch}`])
    h.env.host = (orgId, repo) => hostWith(host(orgId, repo), async (when, called) => {
      if (when === 'before' && called === 'createBranch' && !h.gh.state.sha(REPO, branch)) await h.person.push({ 'notes-9.md': 'Mine.\n' }, { branch, onto: h.gh.state.sha(REPO, 'main')!, told: false })
    })
    await h.later()
    const { problem, request } = await h.shown()
    expect([problem, request?.state, mine(branch).at(-1), h.open().map(({ head }) => head)]).toEqual([null, 'open', 'notes-9.md', [`${branch}-2`]])
    expect(h.said(CLIENT, `${branch}-2`)).toBe('Beside the one of a person.')
    h.person.git(['update-ref', '-d', `refs/heads/${branch}`])
  })

  test('the answer that there is a branch now was lost: it is ours, and it goes on', async () => {
    await h.approved('word/client', { description: 'An answer on the way was lost.' })
    let left = 1
    h.env.host = (orgId, repo) => hostWith(host(orgId, repo), async (when, called) => { if (when === 'after' && called === 'createBranch' && left-- > 0) throw new GitHubError('POST /refs', 422, 'Reference already exists') })
    await h.later()
    expect([(await h.shown()).problem, h.open().map(({ head }) => head), h.said(CLIENT, branch)]).toEqual([null, [branch], 'An answer on the way was lost.'])
  })

  test('each time anew: it says that the host is busy, tries again soon, and is done then', async () => {
    await h.approved('word/client', { description: 'After many pushes.' })
    const before = h.pulls().length
    h.env.host = (orgId, repo) => hostWith(host(orgId, repo), async (when, called) => { if (when === 'before' && called === 'createCommit') throw new GitHostBranchMovedError(branch) })
    await h.later()
    expect([(await problem())?.code, h.pulls().length]).toEqual(['not_answering', before])
    h.env.host = host
    await h.later()
    expect([await problem(), h.pulls().length, h.said(CLIENT, branch)]).toEqual([null, before + 1, 'After many pushes.'])
  })
})

describe('at last', () => {
  const WORDS = Array.from({ length: 110 }, (_, n) => `own-${n}`)

  test('files that the map itself wrote come back by their pull request, and none of them is read again', async () => {
    for (const id of WORDS) await h.addApproved(`word/${id}`, { title: id, description: 'One of many.', source: { kind: 'person', ref: 'the head of Sales' } })
    await h.later()
    expect(Object.keys(h.folder(branch)).filter((path) => path.includes('/own-'))).toHaveLength(WORDS.length)
    let read = 0
    h.env.host = (orgId, repo) => hostWith(host(orgId, repo), async (when, name) => { if (when === 'before' && name === 'readBlob') read++ })
    await h.merge(h.open()[0]!.number)
    await h.work()
    // the head, which says to which areas they belong
    expect([read, await problem()]).toEqual([1, null])
  })

  test('a map from which everything was taken out takes its files with it, and an empty folder is no mistake then', async () => {
    const first = async () => (await h.list('?limit=100', h.owner)).entries.map(({ kind, id }) => `${kind}/${id}`)
    for (let keys = await first(); keys.length > 0; keys = await first()) for (const key of keys) await h.decide(key, { decision: 'take_out', revision: (await h.entry(key, h.owner)).revision, note: 'All of it goes.' }, h.owner)
    await h.later()
    expect(Object.keys(h.folder(branch)).filter((path) => path.startsWith('ontology/'))).toEqual([])
    await h.merge(h.open()[0]!.number)
    await h.work()
    await h.push(Object.fromEntries(Object.keys(h.folder()).map((path) => [path, null])))
    await h.work()
    expect([h.folder(), await problem()]).toEqual([{}, null])
  })
})
