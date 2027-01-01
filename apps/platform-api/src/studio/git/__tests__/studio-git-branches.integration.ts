/**
 * BLD-8: the branches of a project and those of its repository, on the made-up GitHub with real Git behind it. A branch made in Studio is made
 * there at the commit of the version it came from, one that somebody pushed comes in, and one that is deleted on either side stays deleted.
 * Run by `bun run test:platform studio-git-branches` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioBranch, StudioBranches, type StudioFileInput } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { purgeDeletedProjects } from '../../projects/jobs.ts'
import { gitWorld, hostWith, REPO, type GitWorld } from './git-world.ts'

setDefaultTimeout(120_000)
let g: GitWorld
let eddie: Person
let adam: Person
let victor: Person
beforeAll(async () => {
  g = await gitWorld('bld8g')
  ;({ editor: eddie, admin: adam, viewer: victor } = g.c.members.A)
}, 180_000)
afterAll(() => g?.close(), 60_000)

const file = (path: string, content: string): StudioFileInput => ({ path, content })
const flow = (...steps: string[]): string => `# How it is paid\nid: pay\nsteps:\n${steps.map((step, i) => `  - id: s${i}\n    title: ${step}\n    kind: agent\n`).join('')}`
const FLOW = 'workflows/pay.yaml'

const at = (id: string, path = '') => `/api/v1/orgs/${g.A}/studio/projects/${id}/branches${path}`
const call = (who: Person, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: object, headers?: Record<string, string>) => g.w.call(who, method, path, body, headers)
const list = async (id: string, who = eddie): Promise<StudioBranches> => StudioBranches.parse((await call(who, 'GET', at(id))).body)
const make = async (id: string, body: { name: string; from?: string; version?: number }): Promise<StudioBranch> => {
  const res = await call(eddie, 'POST', at(id), body)
  expect([res.status, res.text.slice(0, 500)]).toEqual([201, expect.any(String)])
  return StudioBranch.parse(res.body)
}
const named = async (id: string, name: string): Promise<StudioBranch> => (await list(id)).branches.find((b) => b.name === name)!
const outside = async (id: string) => Object.fromEntries((await list(id)).outside!.branches.map(({ name, why }) => [name, why]))
/** `git ls-tree` of the project's folder on a branch, without the file that Git alone has. */
const inGit = (folder: string, branch: string): Record<string, string> => {
  const { '.gitattributes': _, ...files } = g.folder(folder, branch)
  return files
}
const isThere = (branch: string): boolean => g.gh.state.sha(REPO, branch) !== null
/** A project that is connected and written, with two versions. */
async function connected(folder: string, title = 'Refunds'): Promise<string> {
  const id = await g.project([file(FLOW, flow('Read it', 'Pay it'))], title)
  expect((await g.connect(id, { folder })).status).toBe(200)
  await g.work()
  await g.save(id, [file(FLOW, flow('Read the letter', 'Pay it'))], { message: 'Read the letter' })
  await g.work()
  return id
}
const look = async (id: string): Promise<void> => {
  // a person asks for a look a few times a minute at most
  g.w.clock.now += 10_000
  expect((await call(eddie, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/git/look`)).status).toBe(200)
  await g.work()
}

describe('a branch made in Studio', () => {
  test('begins in the repository at the commit of its version, and each of the two gets its own changes', async () => {
    const id = await connected('made/one')
    const main = g.head()
    const branch = await make(id, { name: 'made/shorter' })
    expect(branch.git).toEqual({ branch: 'made/shorter', state: 'working' })
    await g.work()
    expect(g.head('made/shorter')).toBe(main)
    expect((await named(id, 'made/shorter')).git).toEqual({ branch: 'made/shorter', state: 'in_step' })

    await g.save(branch.id, [file(FLOW, flow('Pay it'))], { message: 'Nobody reads it' })
    await g.save(id, [file('policies/limit.cedar', '// at most 500\n')], { message: 'A limit' })
    await g.work()
    expect(g.log(`${main}..made/shorter`)).toEqual(['Nobody reads it'])
    expect(g.log(`${main}..main`)).toEqual(['A limit'])
    expect(inGit('made/one', 'made/shorter')).toEqual(await g.files(branch.id))
    expect(inGit('made/one', 'main')).toEqual(await g.files(id))
    expect(await g.connection(branch.id)).toMatchObject({ state: 'in_step', branch: 'made/shorter', folder: 'made/one' })

    // a commit on the branch is a version of the branch, and of it alone
    const commit = await g.push({ [`made/one/${FLOW}`]: flow('Pay it at once') }, { branch: 'made/shorter', message: 'At once' })
    await g.work()
    expect((await g.versions(branch.id))[0]).toMatchObject({ version: 3, madeBy: 'git', message: 'At once' })
    expect((await g.files(id))[FLOW]).toBe(flow('Read the letter', 'Pay it'))
    expect(g.head('made/shorter')).toBe(commit)
  })

  test('from an older version, and from another branch: Git knows where they parted', async () => {
    const id = await connected('made/two')
    const [second, first] = (await g.connection(id)).commits
    await g.push({ 'beside/two.md': 'Beside the project.\n' })
    await g.save(id, [file(FLOW, flow('Read the letter', 'Book it'))], { message: 'Book it' })
    await g.work()
    const older = await make(id, { name: 'two/older', version: 1 })
    await g.work()
    expect(g.head('two/older')).toBe(first!.written!.commit)
    await g.save(older.id, [file(FLOW, flow('Look at it'))])
    const onIt = await make(id, { name: 'two/on-it', from: older.id })
    await g.work()
    expect(g.head('two/on-it')).toBe(g.head('two/older'))
    expect(g.git(['merge-base', 'main', 'two/on-it']).trim()).toBe(first!.written!.commit)
    expect(inGit('made/two', 'two/on-it')).toEqual(await g.files(onIt.id))
    // the commit of version 2, and not the one that somebody pushed beside the folder before version 3
    await make(id, { name: 'two/second', version: 2 })
    await g.work()
    expect(g.head('two/second')).toBe(second!.written!.commit)
  })

  test('letters of every script and a name of 200 signs reach the repository, and come from there', async () => {
    const id = await connected('made/names')
    for (const name of ['namen/größe-ß', 'имя/форма', '名前/返金', 'فرع/جديد', `lang/${'x'.repeat(195)}`]) {
      const branch = await make(id, { name })
      await g.save(branch.id, [file(FLOW, flow(`In ${name.slice(0, 20)}`))], { message: 'By its name' })
      await g.work()
      expect([name, (await named(id, name)).git]).toEqual([name, { branch: name, state: 'in_step' }])
      expect(g.head(name)).toBe((await g.connection(branch.id)).commits[0]!.written!.commit)
      await g.push({ [`made/names/${FLOW}`]: flow('Pushed') }, { branch: name })
      await g.work()
      expect([name, (await g.files(branch.id))[FLOW]]).toEqual([name, flow('Pushed')])
    }
    for (const name of ['von-drüben/ß', `long/${'y'.repeat(195)}`]) {
      await g.push({ [`made/names/${FLOW}`]: flow('Theirs') }, { branch: name, onto: g.head() })
      await g.work()
      expect((await named(id, name)).git).toEqual({ branch: name, state: 'in_step' })
    }
    // one that is longer than a name can be here is named, and does not come in
    const long = `long/${'z'.repeat(230)}`
    await g.push({ [`made/names/${FLOW}`]: flow('Theirs') }, { branch: long, onto: g.head() })
    await g.work()
    expect((await outside(id))[long]).toBe('name')
  })

  test('waits for the commit of the version it was made from, and does not write that one a second time', async () => {
    const id = await connected('made/three')
    const before = g.head()
    await g.save(id, [file(FLOW, flow('Read it twice', 'Pay it'))], { message: 'Twice' })
    const branch = await make(id, { name: 'three/new' })
    await g.save(branch.id, [file(FLOW, flow('Never read it'))], { message: 'Never' })
    // the main one is the slower of the two: the page says what its branch waits for, and the list does not call that out of step
    await g.w.t.admin`update jobs set run_at = now() + interval '1 hour' where status = 'queued' and payload->>'projectId' = ${id}`
    await g.work()
    expect(await g.connection(branch.id)).toMatchObject({ problem: { code: 'main_first' } })
    expect((await named(id, 'three/new')).git!.state).toBe('working')
    expect(isThere('three/new')).toBe(false)
    g.w.clock.now += 120_000
    await g.w.t.admin`update jobs set run_at = now() where status = 'queued'`
    await g.work()
    expect(g.log(`${before}..main`)).toEqual(['Twice'])
    expect(g.log(`${before}..three/new`)).toEqual(['Never', 'Twice'])
    expect((await named(id, 'three/new')).git!.state).toBe('in_step')
  })

  test('gets the name that somebody just gave to one over there: the two are one, and nothing is overwritten', async () => {
    const id = await connected('made/four')
    await g.push({ 'elsewhere.txt': 'x' }, { branch: 'four/both', onto: g.head(), told: false })
    const theirs = g.head('four/both')
    const branch = await make(id, { name: 'four/both' })
    await g.save(branch.id, [file(FLOW, flow('Ours'))])
    await g.work()
    expect(g.git(['merge-base', '--is-ancestor', theirs, 'four/both'])).toBe('')
    expect(inGit('made/four', 'four/both')).toEqual(await g.files(branch.id))
    expect(g.folder('', 'four/both')['elsewhere.txt']).toBe('x')
  })

  test('gets the name of one over there with other files: a person says which of the two holds', async () => {
    const id = await connected('made/nine')
    const theirs = await g.push({ [`made/nine/${FLOW}`]: flow('Theirs') }, { branch: 'nine/both', onto: g.head(), told: false })
    const branch = await make(id, { name: 'nine/both' })
    await g.save(branch.id, [file(FLOW, flow('Ours'))])
    await g.work()
    expect((await g.connection(branch.id)).problem).toMatchObject({ code: 'both_have_package' })
    expect(g.head('nine/both')).toBe(theirs)
    expect((await g.files(branch.id))[FLOW]).toBe(flow('Ours'))
    await g.decide(branch.id, { take: 'git' })
    await g.work()
    expect([(await g.files(branch.id))[FLOW], (await named(id, 'nine/both')).git!.state]).toEqual([flow('Theirs'), 'in_step'])
  })

  test('is taken for its own after a stop, also where the folder held something else before the project came', async () => {
    const id = await g.project([file(FLOW, flow('First'))], 'Ten')
    await g.save(id, [file(FLOW, flow('Second'))])
    await g.push({ [`made/ten/${FLOW}`]: flow('Older than the project') })
    expect((await g.connect(id, { folder: 'made/ten' })).status).toBe(200)
    await g.work()
    await g.decide(id, { take: 'studio' }, adam)
    await g.work()
    const calm = g.env.host
    let stops = 1
    g.env.host = (...to) => hostWith(calm(...to), async (now, called) => {
      if (now === 'after' && called === 'createBranch' && stops-- > 0) throw new Error('the machine is gone')
    })
    const branch = await make(id, { name: 'ten/first', version: 1 })
    await g.run('studio.git.sync')
    g.env.host = calm
    expect([stops, isThere('ten/first')]).toEqual([0, true])
    g.w.clock.now += 300_000
    await g.run('studio.git.sync')
    await g.work()
    expect((await g.connection(branch.id)).problem).toBeNull()
    expect(inGit('made/ten', 'ten/first')).toEqual(await g.files(branch.id))
    expect((await g.files(branch.id))[FLOW]).toBe(flow('First'))
  })

  test('is made once, however often a job is stopped on the way', async () => {
    const id = await connected('made/five')
    const main = g.head()
    const calm = g.env.host
    for (const [when, where] of [['before', 'createBranch'], ['after', 'createBranch'], ['before', 'getCommit']] as const) {
      const name = `five/${when}-${where.toLowerCase()}`
      let stops = 1
      g.env.host = (...to) => hostWith(calm(...to), async (now, called) => {
        if (now === when && called === where && stops-- > 0) throw new Error('the machine is gone')
      })
      const branch = await make(id, { name })
      await g.run('studio.git.sync')
      g.w.clock.now += 300_000
      await g.run('studio.git.sync')
      g.env.host = calm
      await g.run('studio.git.sync')
      expect([name, g.head(name), (await g.connection(branch.id)).problem]).toEqual([name, main, null])
      expect((await g.versions(branch.id)).length).toBe(1)
    }
  })

  test('two people make the same one at the same moment: one gets it, the other is told', async () => {
    const id = await connected('made/six')
    const both = await Promise.all([call(eddie, 'POST', at(id), { name: 'six/at-once' }), call(adam, 'POST', at(id), { name: 'six/at-once' })])
    expect(both.map(({ status }) => status).sort()).toEqual([201, 409])
    await g.work()
    expect((await list(id)).branches.map(({ name }) => name)).toEqual(['main', 'six/at-once'])
    expect(isThere('six/at-once')).toBe(true)
  })
})

describe('a project with branches that is connected later', () => {
  test('all its branches are made there, and begin where they began here', async () => {
    const id = await g.project([file(FLOW, flow('Read it', 'Pay it'))], 'Later')
    await g.save(id, [file(FLOW, flow('Read it all', 'Pay it'))], { message: 'All' })
    const early = await make(id, { name: 'later/early', version: 1 })
    const late = await make(id, { name: 'later/late' })
    await g.save(late.id, [file(FLOW, flow('Read it all', 'Book it'))], { message: 'Book' })
    expect((await list(id)).outside).toBeNull()
    expect((await g.connect(id, { folder: 'later' })).status).toBe(200)
    await g.work()
    for (const branch of [early, late]) {
      expect((await named(id, branch.name)).git).toEqual({ branch: branch.name, state: 'in_step' })
      expect(inGit('later', branch.name)).toEqual(await g.files(branch.id))
    }
    expect(inGit('later', 'main')).toEqual(await g.files(id))
    expect(g.log('later/early..later/late')).toEqual(['Book', 'All'])
    expect(g.log('later/early..main')).toEqual(['All'])

    // disconnected, nothing in the repository changes any more; connected again, the two sides are the same still
    expect((await call(adam, 'DELETE', `/api/v1/orgs/${g.A}/studio/projects/${id}/git`)).status).toBe(204)
    expect((await list(id)).branches.map(({ git }) => git)).toEqual([null, null, null])
    const heads = ['main', 'later/early', 'later/late'].map((name) => g.head(name))
    g.w.clock.now += 1_000
    expect((await g.connect(id, { folder: 'later' })).status).toBe(200)
    await g.work()
    expect(['main', 'later/early', 'later/late'].map((name) => g.head(name))).toEqual(heads)
    expect((await list(id)).branches.map(({ name, git }) => [name, git?.state])).toEqual(expect.arrayContaining([['main', 'in_step'], ['later/early', 'in_step'], ['later/late', 'in_step']]))
  })

  test('a branch is connected as its main one says, and may take pull requests by itself', async () => {
    const [beside, id] = [await connected('own-way-beside', 'Beside'), await connected('own-way')]
    const branch = await make(id, { name: 'own/way' })
    await g.work()
    const elsewhere = await g.connect(branch.id, { folder: 'another-folder' })
    expect([elsewhere.status, elsewhere.body.error.details]).toEqual([409, { reason: 'main_decides', main: id }])
    expect((await g.connect(branch.id, { folder: 'own-way', mode: 'pull_request' })).status).toBe(200)
    await g.save(branch.id, [file(FLOW, flow('By request'))], { message: 'By request' })
    await g.work()
    const { request, mode } = await g.connection(branch.id)
    expect([mode, request?.open, g.gh.state.pull(REPO, request!.number)?.base]).toEqual(['pull_request', true, 'own/way'])
    expect((await named(id, 'own/way')).git!.state).toBe('waiting')
    // its request's own branch is no branch of the project
    await look(id)
    expect((await list(id)).branches.map(({ name }) => name).sort()).toEqual(['main', 'own/way'])
    expect(Object.keys(await outside(id)).filter((name) => name.startsWith('nexgile/'))).toEqual([])
    // and none of another project in the repository
    await look(beside)
    expect(Object.keys(await outside(beside))).toContain('own/way')
    expect(Object.keys(await outside(beside)).filter((name) => name.startsWith('nexgile/'))).toEqual([])
  })
})

describe('a branch that somebody made in the repository', () => {
  test('comes in by itself when the folder changed in it, with the person who pushed', async () => {
    const id = await connected('theirs/one')
    const base = g.head()
    await g.push({ [`theirs/one/${FLOW}`]: flow('Read the letter', 'Ask first', 'Pay it') }, { branch: 'theirs/ask-first', onto: base, message: 'Ask first', author: 'Robin Repository' })
    await g.work()
    const branch = await named(id, 'theirs/ask-first')
    expect(branch).toMatchObject({ version: 2, ahead: 1, behind: 0, madeFrom: { id, name: 'main', version: 2 }, protected: false, mayRelease: false, git: { branch: 'theirs/ask-first', state: 'in_step' } })
    expect((await g.versions(branch.id)).map(({ version, madeBy, message }) => [version, madeBy, message])).toEqual([[2, 'git', 'Ask first'], [1, expect.any(String), expect.any(String)]])
    expect(await g.files(branch.id)).toEqual(inGit('theirs/one', 'theirs/ask-first'))
    expect((await g.files(id))[FLOW]).toBe(flow('Read the letter', 'Pay it'))

    // the one of a member who linked their account over there is theirs here too
    await g.w.t.admin`insert into user_git_identities (user_id, provider, host_user_id, login) values (${eddie.userId}, 'github', 5077, 'octo-eddie')`
    await g.push({ [`theirs/one/${FLOW}`]: flow('Read the letter', 'By a member') }, { branch: 'theirs/by-a-member', onto: base, sender: 5077 })
    await g.work()
    const ofMember = await named(id, 'theirs/by-a-member')
    expect([branch.madeBy, ofMember.madeBy?.id, ofMember.lastChange.by?.id, ofMember.lastChange.madeBy]).toEqual([null, eddie.userId, eddie.userId, 'git'])

    // work goes on in both places
    await g.save(branch.id, [file(FLOW, flow('Read the letter', 'Ask twice', 'Pay it'))], { message: 'Ask twice' })
    await g.work()
    expect(g.log(`${base}..theirs/ask-first`)).toEqual(['Ask twice', 'Ask first'])
  })

  test('one where nobody touched the folder waits in the list, one without the folder is not named, and a person takes one in', async () => {
    const id = await connected('theirs/two')
    await g.push({ 'docs/a.md': 'a\n' }, { branch: 'theirs/docs', onto: g.head() })
    g.git(['update-ref', 'refs/heads/theirs/old', g.git(['rev-list', '--max-parents=0', 'main']).trim().split('\n')[0]!])
    await look(id)
    expect((await list(id)).branches.map(({ name }) => name)).toEqual(['main'])
    const seen = await outside(id)
    expect(seen['theirs/docs']).toBe('same')
    expect(seen).not.toHaveProperty('theirs/old')
    expect((await list(id)).outside).toMatchObject({ repository: REPO, lookedAt: expect.any(String), more: false })

    const refused = await call(victor, 'POST', at(id, '/take-in'), { name: 'theirs/docs' })
    expect(refused.status).toBe(403)
    expect((await call(eddie, 'POST', at(id, '/take-in'), { name: 'theirs/old' })).status).toBe(404)
    expect((await call(eddie, 'POST', at(id, '/take-in'), { name: 'theirs/nowhere' })).status).toBe(404)
    // the same press twice at the same moment
    const both = await Promise.all([call(eddie, 'POST', at(id, '/take-in'), { name: 'theirs/docs' }), call(eddie, 'POST', at(id, '/take-in'), { name: 'theirs/docs' })])
    expect(both.map(({ status }) => status).sort()).toEqual([201, 409])
    await g.work()
    expect((await list(id)).branches.map(({ name, git }) => [name, git?.state])).toEqual([['main', 'in_step'], ['theirs/docs', 'in_step']])
    expect(await outside(id)).not.toHaveProperty('theirs/docs')
    expect((await g.versions((await named(id, 'theirs/docs')).id)).length).toBe(1)
  })

  test('one whose name cannot be one here, or is there in other letters, gets another name from a person', async () => {
    const id = await connected('theirs/three')
    await make(id, { name: 'three/quick' })
    await g.work()
    const change = { [`theirs/three/${FLOW}`]: flow('Theirs') }
    await g.push(change, { branch: 'three/say-"yes"', onto: g.head() })
    await g.push(change, { branch: 'three/Quick', onto: g.head() })
    await g.work()
    expect(await outside(id)).toMatchObject({ 'three/say-"yes"': 'name', 'three/Quick': 'name_taken' })
    const bad = await call(eddie, 'POST', at(id, '/take-in'), { name: 'three/say-"yes"' })
    expect([bad.status, bad.body.error.details]).toEqual([400, expect.objectContaining({ reason: 'name', problem: 'sign' })])
    expect((await call(eddie, 'POST', at(id, '/take-in'), { name: 'three/Quick' })).status).toBe(409)
    expect((await call(eddie, 'POST', at(id, '/take-in'), { name: 'three/say-"yes"', as: 'three/say-yes' })).status).toBe(201)
    expect((await call(eddie, 'POST', at(id, '/take-in'), { name: 'three/Quick', as: 'three/quick-2' })).status).toBe(201)
    await g.work()
    expect((await named(id, 'three/say-yes')).git).toEqual({ branch: 'three/say-"yes"', state: 'in_step' })
    const second = await named(id, 'three/quick-2')
    expect([second.git, (await g.files(second.id))[FLOW]]).toEqual([{ branch: 'three/Quick', state: 'in_step' }, flow('Theirs')])
    // its changes go to the branch of its own name there
    await g.save(second.id, [file(FLOW, flow('Theirs and ours'))])
    await g.work()
    expect(inGit('theirs/three', 'three/Quick')[FLOW]).toBe(flow('Theirs and ours'))
    expect(inGit('theirs/three', 'three/quick')[FLOW]).toBe(flow('Read the letter', 'Pay it'))
  })

  test('two projects in one repository: each gets the branches in which its own folder changed', async () => {
    const [one, two] = [await connected('pair/a', 'Pair A'), await connected('pair/b', 'Pair B')]
    const base = g.head()
    await g.push({ [`pair/a/${FLOW}`]: flow('A') }, { branch: 'pair-a', onto: base })
    await g.push({ [`pair/a/${FLOW}`]: flow('A'), [`pair/b/${FLOW}`]: flow('B') }, { branch: 'pair-both', onto: base })
    await g.work()
    expect((await list(one)).branches.map(({ name }) => name).sort()).toEqual(['main', 'pair-a', 'pair-both'])
    expect((await list(two)).branches.map(({ name }) => name).sort()).toEqual(['main', 'pair-both'])
    expect(await outside(two)).toMatchObject({ 'pair-a': 'same' })
  })
})

test('without the switch nobody looks for other branches, and with it they are there again', async () => {
  const id = await connected('switch/one')
  // one was pushed before, and the job that looks for it comes after
  await g.push({ [`switch/one/${FLOW}`]: flow('Earlier') }, { branch: 'switch/earlier', onto: g.head() })
  await g.run('github.webhook')
  await g.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.lib', ${{ enabled: false }}::jsonb, now(), 'test')`
  await g.w.deps.flags.refresh()
  const jobs = async () => ((await g.w.t.admin`select count(*)::int as n from jobs where kind = 'studio.git.branches'`) as Array<{ n: number }>)[0]!.n
  try {
    const before = await jobs()
    expect(before).toBeGreaterThan(0)
    await g.work()
    expect(await g.w.t.admin`select id from studio_projects where branch_of = ${id}`).toHaveLength(0)
    await g.push({ [`switch/one/${FLOW}`]: flow('Theirs') }, { branch: 'switch/theirs', onto: g.head() })
    await g.work()
    expect(await jobs()).toBe(before)
    await look(id)
  } finally {
    await g.w.t.admin`delete from feature_flags where key = 'studio.gaps.lib'`
    await g.w.deps.flags.refresh()
  }
  expect((await list(id)).branches.map(({ name }) => name)).toEqual(['main'])
  await look(id)
  expect((await list(id)).branches.map(({ name }) => name)).toEqual(expect.arrayContaining(['main', 'switch/earlier', 'switch/theirs']))
})

describe('a place in the repository', () => {
  test('belongs to one branch of one project: another one with the same folder there keeps it', async () => {
    const other = await g.project([file(FLOW, flow('Another project'))], 'Another')
    await g.push({ 'docs/place.md': 'x\n' }, { branch: 'place/next', onto: g.head() })
    expect((await g.connect(other, { folder: 'place/one', branch: 'place/next' })).status).toBe(200)
    await g.work()
    const id = await connected('place/one')
    const refused = await call(eddie, 'POST', at(id), { name: 'place/next' })
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'folder_taken', branch: { name: 'place/next' } }])
    expect((await list(id)).branches.map(({ name }) => name)).toEqual(['main'])
    await look(id)
    expect(await outside(id)).toMatchObject({ 'place/next': 'name_taken' })
    expect((await call(eddie, 'POST', at(id, '/take-in'), { name: 'place/next', as: 'place/mine' })).status).toBe(409)
    expect((await g.connection(other)).problem).toBeNull()
  })

  test('is taken once, when a person and the job take the same branch in at the same moment', async () => {
    const id = await connected('place/two')
    await g.push({ 'docs/once.md': 'x\n' }, { branch: 'place/once', onto: g.head() })
    await look(id)
    expect((await outside(id))['place/once']).toBe('same')
    const calm = g.env.host
    let taken = 0
    g.env.host = (...to) => hostWith(calm(...to), async (now, called) => {
      if (now !== 'after' || called !== 'listBranches' || taken > 0) return
      taken = (await call(eddie, 'POST', at(id, '/take-in'), { name: 'place/once', as: 'place/by-hand' })).status
    })
    await g.push({ [`place/two/${FLOW}`]: flow('Pushed') }, { branch: 'place/once' })
    await g.work()
    g.env.host = calm
    await g.work()
    expect(taken).toBe(201)
    expect((await list(id)).branches.map(({ name, git }) => [name, git])).toEqual([['main', { branch: 'main', state: 'in_step' }], ['place/by-hand', { branch: 'place/once', state: 'in_step' }]])
    expect((await g.files((await named(id, 'place/by-hand')).id))[FLOW]).toBe(flow('Pushed'))
    expect(await outside(id)).not.toHaveProperty('place/once')
  })
})

describe('a branch that somebody deleted', () => {
  test('over there: nothing is lost here, and a person says whether it is made again or goes here too', async () => {
    const id = await connected('gone/one')
    const [again, goes] = [await make(id, { name: 'gone/again' }), await make(id, { name: 'gone/goes' })]
    await g.save(again.id, [file(FLOW, flow('Again'))], { message: 'Again' })
    await g.work()
    const was = g.head('gone/again')
    await g.drop('gone/again')
    await g.drop('gone/goes')
    await g.work()
    expect([(await named(id, 'gone/again')).git, (await named(id, 'gone/goes')).git]).toEqual([{ branch: 'gone/again', state: 'gone' }, { branch: 'gone/goes', state: 'gone' }])
    // a change here does not make it again by itself
    await g.save(again.id, [file(FLOW, flow('Again, and more'))], { message: 'More' })
    await g.work()
    expect(isThere('gone/again')).toBe(false)
    const problem = (await g.connection(again.id)).problem!
    expect(problem.code).toBe('branch_gone')

    await g.decide(again.id, { take: 'studio' })
    await g.work()
    expect((await named(id, 'gone/again')).git!.state).toBe('in_step')
    expect(g.log(`${was}..gone/again`)).toEqual(['More'])
    expect(inGit('gone/one', 'gone/again')).toEqual(await g.files(again.id))

    const gone = (await g.connection(goes.id)).problem!
    const withIt = () => call(eddie, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${goes.id}/git/decide`, { commit: gone.commit, version: gone.version, take: 'git' }, { 'idempotency-key': 'with-the-one-over-there' })
    const first = await withIt()
    // the branch is not there any more, and the same press again still has the answer of the first one
    expect([first.status, await withIt()]).toMatchObject([200, { status: 200, body: first.body }])
    await g.work()
    expect((await list(id)).branches.map(({ name }) => name)).toEqual(['main', 'gone/again'])
    expect((await list(id)).deleted.map(({ name }) => name)).toEqual(['gone/goes'])
    // and from the list of the deleted it comes back, there too
    expect((await call(eddie, 'POST', at(id, `/${goes.id}/bring-back`))).status).toBe(200)
    await g.work()
    expect([(await named(id, 'gone/goes')).git!.state, isThere('gone/goes')]).toEqual(['in_step', true])
  })

  test('the main one over there: it cannot go here, and is made again with everything', async () => {
    const id = await connected('gone/main')
    await g.push({ 'keep.txt': 'x' }, { branch: 'gone-main-other', onto: g.head() })
    const other = await g.project([file(FLOW, flow('On another branch'))], 'Other main')
    expect((await g.connect(other, { folder: 'gone/other', branch: 'gone-main-other' })).status).toBe(200)
    await g.work()
    await make(other, { name: 'gone-main-side' })
    await g.work()
    const was = g.head('gone-main-other')
    await g.drop('gone-main-other')
    await g.work()
    expect((await g.connection(other)).problem).toMatchObject({ code: 'branch_gone' })
    const { problem } = await g.connection(other)
    const refused = await call(eddie, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${other}/git/decide`, { commit: problem!.commit, version: problem!.version, take: 'git' })
    expect([refused.status, refused.body.error.details]).toEqual([400, expect.objectContaining({ reason: 'nothing_to_take' })])
    await g.decide(other, { take: 'studio' })
    await g.work()
    expect([g.head('gone-main-other'), (await g.connection(other)).state]).toEqual([was, 'in_step'])
    expect((await g.connection(id)).state).toBe('in_step')
  })

  test('here alone: it stays over there, is named as left, and does not come back by itself', async () => {
    const id = await connected('gone/here')
    const branch = await make(id, { name: 'here/left' })
    await g.save(branch.id, [file(FLOW, flow('Left'))])
    await g.work()
    expect((await call(eddie, 'DELETE', `${at(id, `/${branch.id}`)}?version=2`)).status).toBe(204)
    await g.push({ [`gone/here/${FLOW}`]: flow('Left, and pushed') }, { branch: 'here/left' })
    await look(id)
    expect((await list(id)).branches.map(({ name }) => name)).toEqual(['main'])
    expect(isThere('here/left')).toBe(true)
    // it can be brought back, and then has what was pushed meanwhile
    expect((await call(eddie, 'POST', at(id, `/${branch.id}/bring-back`))).status).toBe(200)
    await g.work()
    expect((await g.files(branch.id))[FLOW]).toBe(flow('Left, and pushed'))
    expect((await named(id, 'here/left')).git!.state).toBe('in_step')
  })

  test('here alone, and gone for good after 30 days: it is named as left, stays away, and goes from the list with the one over there', async () => {
    const id = await connected('gone/good')
    const branch = await make(id, { name: 'good/left' })
    await g.save(branch.id, [file(FLOW, flow('Left'))])
    await g.work()
    expect((await call(eddie, 'DELETE', `${at(id, `/${branch.id}`)}?version=2`)).status).toBe(204)
    await g.w.t.admin`update studio_projects set deleted_at = deleted_at - interval '40 days' where id = ${branch.id}`
    expect((await purgeDeletedProjects(g.w.t.db, g.w.clock.now)).failed).toEqual([])
    expect(await outside(id)).toMatchObject({ 'good/left': 'left' })
    await g.push({ [`gone/good/${FLOW}`]: flow('Left, and pushed') }, { branch: 'good/left' })
    await look(id)
    expect((await list(id)).branches.map(({ name }) => name)).toEqual(['main'])
    expect(await outside(id)).toMatchObject({ 'good/left': 'left' })
    await g.drop('good/left')
    await look(id)
    expect(await outside(id)).not.toHaveProperty('good/left')
  })

  test('here and there: it goes in both places, unless somebody pushed to it since', async () => {
    const id = await connected('gone/both')
    const [quiet, busy] = [await make(id, { name: 'both/quiet' }), await make(id, { name: 'both/busy' })]
    await g.work()
    expect((await call(victor, 'DELETE', `${at(id, `/${quiet.id}`)}?version=1&git=true`)).status).toBe(403)
    expect((await call(eddie, 'DELETE', `${at(id, `/${quiet.id}`)}?version=1&git=true`)).status).toBe(204)
    await g.push({ [`gone/both/${FLOW}`]: flow('Pushed') }, { branch: 'both/busy', told: false })
    expect((await call(eddie, 'DELETE', `${at(id, `/${busy.id}`)}?version=1&git=true`)).status).toBe(204)
    await g.work()
    expect([isThere('both/quiet'), isThere('both/busy')]).toEqual([false, true])
    expect((await list(id)).branches.map(({ name }) => name)).toEqual(['main'])
    expect((await call(eddie, 'POST', at(id, `/${quiet.id}/bring-back`))).status).toBe(200)
    await g.work()
    expect([isThere('both/quiet'), (await named(id, 'both/quiet')).git!.state]).toEqual([true, 'in_step'])
  })
})

describe('the host', () => {
  test('is away while a branch is made: the page says so, and it is made when the host is back', async () => {
    const id = await connected('away/one')
    const calm = g.env.host
    g.env.host = (...to) => hostWith(calm(...to), async () => {
      throw Object.assign(new TypeError('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
    })
    const branch = await make(id, { name: 'away/late' })
    await g.save(branch.id, [file(FLOW, flow('Written while it was away'))], { message: 'While away' })
    for (let i = 0; i < 3; i++) {
      await g.run('studio.git.sync')
      g.w.clock.now += 60_000
    }
    expect(isThere('away/late')).toBe(false)
    expect((await g.files(branch.id))[FLOW]).toBe(flow('Written while it was away'))
    g.env.host = calm
    g.w.clock.now += 3_600_000
    await g.run('studio.git.sync')
    await g.work()
    expect(inGit('away/one', 'away/late')).toEqual(await g.files(branch.id))
    expect((await named(id, 'away/late')).git!.state).toBe('in_step')
  })

  test('has 80 branches: all are looked at in turns, and a look at a quiet repository asks for the list alone', async () => {
    const id = await connected('many')
    const base = g.head()
    for (let i = 0; i < 80; i++) await g.push(i < 3 ? { [`many/${FLOW}`]: flow(`Many ${i}`) } : { [`many-${i}.txt`]: 'x' }, { branch: `many/b-${String(i).padStart(2, '0')}`, onto: base, told: false })
    let calls = 0
    const calm = g.env.host
    g.env.host = (...to) => hostWith(calm(...to), async (when) => void (calls += when === 'before' ? 1 : 0))
    await look(id)
    g.w.clock.now += 120_000
    await g.w.t.admin`update jobs set run_at = now() where status = 'queued'`
    await g.work()
    const { branches, outside: beside } = await list(id)
    expect(branches.map(({ name }) => name).sort()).toEqual(['main', 'many/b-00', 'many/b-01', 'many/b-02'])
    expect(beside!.branches.filter(({ name, why }) => name.startsWith('many/') && why === 'same').length).toBe(77)
    expect(beside!.more).toBe(false)
    calls = 0
    await g.w.t.admin`delete from jobs where kind = 'studio.git.sync' and status = 'queued'`
    const { lookForBranches } = await import('../outside.ts')
    await lookForBranches(g.env, g.A, id)
    expect(calls).toBe(1)
    g.env.host = calm
  })
})
