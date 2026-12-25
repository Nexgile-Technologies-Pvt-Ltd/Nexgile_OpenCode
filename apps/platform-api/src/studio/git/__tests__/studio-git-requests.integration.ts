/**
 * STU-11: a project whose versions go into a pull request, and what a repository can refuse: a protected branch, a right that was taken
 * away, a repository that is gone or renamed, a host that limits calls. Against the fake GitHub.
 * Run by `bun run test:platform studio-git` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioFileInput } from '@nexgile/platform-client'
import { LEASE_SECONDS, SYNC_JOB } from '../links.ts'
import { syncProject } from '../sync.ts'
import { gitWorld, hostWith, REPO, type GitWorld } from './git-world.ts'

setDefaultTimeout(120_000)
let g: GitWorld
beforeAll(async () => {
  g = await gitWorld('stu11r')
}, 180_000)
afterAll(() => g?.close(), 60_000)

const file = (path: string, content: string): StudioFileInput => ({ path, content })
const A = 'agents/a.yaml'
const agent = (title: string, more = ''): string => `# The agent\nid: a\ntitle: ${title}\n${more}`

let n = 0
let id = ''
let folder = ''
const inGit = (ref = 'main'): Record<string, string> => Object.fromEntries(Object.entries(g.folder(folder, ref)).filter(([path]) => path !== '.gitattributes'))
const dev = async (what: string, body: unknown = {}): Promise<void> => {
  const answer = await fetch(`${g.gh.apiUrl}/_dev/${what}`, { method: 'POST', body: JSON.stringify(body) })
  expect([what, answer.status]).toEqual([what, 200])
}
const pull = (number: number) => g.gh.state.pull(REPO, number)!
const inStep = async (version: number): Promise<void> => {
  expect(await g.connection(id)).toMatchObject({ state: 'in_step', problem: null, version })
  expect(inGit()).toEqual(await g.files(id, version))
}

beforeEach(async () => {
  folder = `request-${++n}`
  id = await g.project([file(A, agent('One'))], `Refunds ${n}`)
})

describe('versions go into a pull request', () => {
  const start = async (): Promise<{ number: number; branch: string; base: string }> => {
    const base = g.head()
    expect((await g.connect(id, { folder, mode: 'pull_request' })).status).toBe(200)
    await g.work()
    const { request, state, version } = await g.connection(id)
    expect([state, version, request]).toMatchObject(['waiting', null, { version: 1, open: true, url: expect.stringContaining('/pull/') }])
    expect(g.head()).toBe(base)
    return { number: request!.number, branch: pull(request!.number).head, base }
  }

  test('the first version opens one, the next ones come to it, and the merge ends it', async () => {
    const { number, branch, base } = await start()
    expect(branch).toMatch(/^nexgile\/studio\/refunds-\d+-[0-9a-f]{8}-v1$/)
    expect(pull(number)).toMatchObject({ base: 'main', title: `Refunds ${n}: version 1` })
    expect(pull(number).body).toContain(`/studio/projects/${id}`)
    await g.save(id, [file(A, agent('Two'))], { message: 'The second' })
    await g.save(id, [file(A, agent('Three'))], { message: 'The third' })
    await g.work()
    expect(g.log(`${base}..${branch}`)).toEqual(['The third', 'The second', 'Version 1'])
    expect(pull(number).body).toContain('Versions 1 to 3 of')
    expect(pull(number).body).toContain(': The third')
    expect(await g.connection(id)).toMatchObject({ state: 'waiting', version: null, request: { number, version: 3, open: true }, commits: [{ version: 3, written: { commit: g.head(branch) } }, { version: 2 }, { version: 1 }] })
    expect(g.head()).toBe(base)

    await dev(`pulls/${REPO}/${number}/merge`)
    await g.work()
    await inStep(3)
    expect((await g.connection(id)).request).toBeNull()
    expect((await g.versions(id)).length).toBe(3)

    // the next version has a request of its own
    await g.save(id, [file(A, agent('Four'))], { message: 'The fourth' })
    await g.work()
    const next = (await g.connection(id)).request!
    expect([next.number > number, next.version, pull(next.number).title]).toEqual([true, 4, `Refunds ${n}: The fourth`])
    expect(g.log(`main..${pull(next.number).head}`)).toEqual(['The fourth'])
    // squashed: another commit, the same files
    g.gh.state.mergePull(pull(next.number), {})
    await g.push({ [`${folder}/${A}`]: agent('Four') }, { message: 'The fourth (squashed)' })
    await g.work()
    await inStep(4)
    expect((await g.connection(id)).request).toBeNull()
    // what each request ended with was agreed to in Git, and has a line of its own; the versions on the way to it have a commit too
    expect(await g.sittings(id)).toEqual(['4 git', '3 git', '1-2'])
  })

  test('what a reviewer pushes to its branch is a version, also together with a new one of Studio', async () => {
    const { number, branch } = await start()
    const commit = await g.push({ [`${folder}/${A}`]: agent('One', 'model: main\n') }, { branch, message: 'A reviewer says' })
    await g.work()
    expect((await g.versions(id))[0]).toMatchObject({ version: 2, madeBy: 'git', message: 'A reviewer says' })
    expect([(await g.files(id))[A], g.head(branch)]).toEqual([agent('One', 'model: main\n'), commit])
    expect(await g.connection(id)).toMatchObject({ state: 'waiting', request: { number, version: 2 } })

    await g.push({ [`${folder}/${A}`]: agent('One', 'model: other\n') }, { branch, told: false })
    await g.save(id, [file(A, agent('Two', 'model: main\n'))])
    await g.work()
    expect((await g.files(id))[A]).toBe(agent('Two', 'model: other\n'))
    expect(inGit(branch)).toEqual(await g.files(id))
    await dev(`pulls/${REPO}/${number}/merge`)
    await g.work()
    await inStep(4)
  })

  test('the branch it goes to moves on, in the folder and beside it: both are in the next version after the merge', async () => {
    const { number } = await start()
    await dev(`pulls/${REPO}/${number}/merge`)
    await g.work()
    await g.save(id, [file('agents/mine.yaml', 'id: mine\n')], { message: 'Mine' })
    await g.work()
    const request = (await g.connection(id)).request!
    // somebody commits to main: a version, which the open request gets too
    await g.push({ [`${folder}/agents/theirs.yaml`]: 'id: theirs\n', 'beside.md': `${n}\n` }, { message: 'Theirs' })
    await g.work()
    expect(await g.files(id)).toEqual({ [A]: agent('One'), 'agents/mine.yaml': 'id: mine\n', 'agents/theirs.yaml': 'id: theirs\n' })
    expect((await g.versions(id))[0]).toMatchObject({ version: 3, madeBy: 'git', joined: true, message: 'Theirs' })
    expect(inGit(pull(request.number).head)).toEqual(await g.files(id))
    expect((await g.connection(id)).request!.number).toBe(request.number)
    await dev(`pulls/${REPO}/${request.number}/merge`)
    await g.work()
    await inStep(3)
    expect((await g.versions(id)).length).toBe(3)
  })

  test('what a reviewer pushed just before the merge is a version, also when it says what Git says', async () => {
    const { number } = await start()
    await dev(`pulls/${REPO}/${number}/merge`)
    await g.work()
    await g.save(id, [file('agents/mine.yaml', 'id: mine\n')])
    await g.work()
    const { number: next } = (await g.connection(id)).request!
    // Git says "model: main", and Studio takes that back
    await g.push({ [`${folder}/${A}`]: agent('One', 'model: main\n') }, { message: 'Main' })
    await g.work()
    await g.save(id, [file(A, agent('One'))], { message: 'Without a model' })
    await g.work()
    // a reviewer wants it all the same, and merges before Studio has heard of it
    await g.push({ [`${folder}/${A}`]: agent('One', 'model: main\n') }, { branch: pull(next).head, message: 'With a model', told: false })
    await dev(`pulls/${REPO}/${next}/merge`)
    await g.work()
    expect((await g.versions(id)).slice(0, 2)).toMatchObject([{ version: 5, madeBy: 'git', message: 'With a model' }, { version: 4, message: 'Without a model' }])
    await inStep(5)
    expect((await g.files(id))[A]).toBe(agent('One', 'model: main\n'))
  })

  test('a merge between the look at the request and the look at the branch is a merge, and no change of somebody else', async () => {
    const { number: first } = await start()
    await dev(`pulls/${REPO}/${first}/merge`)
    await g.work()
    await g.save(id, [file(A, agent('Two'))])
    await g.work()
    const { number } = (await g.connection(id)).request!
    await g.save(id, [file(A, agent('One'))], { message: 'As it was' })
    const real = g.env.host
    let isMerged = false
    g.env.host = (...of) => hostWith(real(...of), async (when, name) => {
      if (when !== 'after' || name !== 'readPullRequest' || isMerged) return
      isMerged = true
      await dev(`pulls/${REPO}/${number}/merge`)
    })
    await g.work()
    g.env.host = real
    // the merge brought version 2, which Studio wrote itself: nobody changed the title once more after version 3
    const { problem, request } = await g.connection(id)
    expect([isMerged, problem, request!.number > number, request!.version, inGit()]).toEqual([true, null, true, 3, { [A]: agent('Two') }])
    expect((await g.versions(id))[0]).toMatchObject({ version: 3, message: 'As it was' })
    expect(await g.files(id)).toEqual({ [A]: agent('One') })
  })

  test('a job that stood still for longer than it may hold the project changes nothing any more', async () => {
    const { number } = await start()
    await dev(`pulls/${REPO}/${number}/merge`)
    await g.work()
    await g.push({ [`${folder}/${A}`]: agent('Two') }, { message: 'Two', told: false })
    const look = async (): Promise<void> => expect((await g.w.call(g.c.members.A.editor, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/git/look`)).status).toBe(200)
    await look()
    let standsStill!: () => void
    let goOn!: () => void
    const stands = new Promise<void>((resolve) => { standsStill = resolve })
    const woken = new Promise<void>((resolve) => { goOn = resolve })
    const job = syncProject({ ...g.env, host: (...of) => hostWith(g.env.host(...of), async (when, name) => {
      if (when !== 'after' || name !== 'readBlob') return
      standsStill()
      await woken
    }) }, g.A, id)
    await stands
    // the others do not wait for it: they take the push over, and the next one that takes it back
    g.w.clock.now += (LEASE_SECONDS + 1) * 1000
    await look()
    await g.work()
    await g.push({ [`${folder}/${A}`]: agent('One') }, { message: 'One again' })
    await g.work()
    goOn()
    await job
    await g.work()
    expect((await g.versions(id)).map(({ message }) => message)).toEqual(['One again', 'Two', ''])
    await inStep(3)
  })

  test('whoever takes the merge back in Git before Studio has seen it changes something', async () => {
    const { number } = await start()
    await dev(`pulls/${REPO}/${number}/merge`)
    await g.work()
    await g.save(id, [file('agents/b.yaml', 'id: b\n'), file(A, agent('Two'))])
    await g.work()
    const { number: next } = (await g.connection(id)).request!
    await dev(`pulls/${REPO}/${next}/merge`)
    await g.push({ [`${folder}/agents/b.yaml`]: null }, { message: 'Not this one' })
    await g.work()
    expect((await g.versions(id))[0]).toMatchObject({ version: 3, madeBy: 'git', message: 'Not this one' })
    expect(await g.files(id)).toEqual({ [A]: agent('Two') })
    await inStep(3)
  })

  test('a merge that a forced push took away again is none, and the versions come with another request', async () => {
    const { number } = await start()
    await dev(`pulls/${REPO}/${number}/merge`)
    await g.work()
    const before = g.head()
    await g.save(id, [file(A, agent('Two'))])
    await g.work()
    const { number: next } = (await g.connection(id)).request!
    await dev(`pulls/${REPO}/${next}/merge`)
    await g.push({ 'elsewhere.md': `${n}\n` }, { onto: before, message: 'Without the merge' })
    await g.work()
    const { request, state } = await g.connection(id)
    expect([state, request!.number > next, request!.version]).toEqual(['waiting', true, 2])
    expect([(await g.versions(id)).length, inGit()]).toEqual([2, { [A]: agent('One') }])
    await dev(`pulls/${REPO}/${request!.number}/merge`)
    await g.work()
    await inStep(2)
  })

  test('Studio that was taken after a forced push stays taken when an open request is merged', async () => {
    const { number } = await start()
    await dev(`pulls/${REPO}/${number}/merge`)
    await g.work()
    const before = g.head()
    await g.save(id, [file(A, agent('One', 'model: main\n'))])
    await g.work()
    const { number: next } = (await g.connection(id)).request!
    await g.push({ [`${folder}/agents/b.yaml`]: 'id: b\n' }, { message: 'Another file' })
    await g.work()
    expect((await g.connection(id)).request!.version).toBe(3)
    await g.push({ [`${folder}/agents/c.yaml`]: 'id: c\n' }, { onto: before, message: 'Other files' })
    await g.work()
    expect((await g.connection(id)).problem).toMatchObject({ code: 'history_rewritten' })
    await g.decide(id, { take: 'studio' })
    await g.work()
    await dev(`pulls/${REPO}/${next}/merge`)
    expect(Object.keys(inGit()).sort()).toEqual([A, 'agents/b.yaml', 'agents/c.yaml'])
    await g.work()
    const { request } = await g.connection(id)
    expect([(await g.versions(id)).length, request!.number > next]).toEqual([3, true])
    await dev(`pulls/${REPO}/${request!.number}/merge`)
    await g.work()
    await inStep(3)
    expect(Object.keys(inGit()).sort()).toEqual([A, 'agents/b.yaml'])
  })

  test('one that is closed asks what goes on: another one from Studio, or the files of Git', async () => {
    const { number } = await start()
    await dev(`pulls/${REPO}/${number}/merge`)
    await g.work()
    const refused = async (version: number): Promise<number> => {
      await g.save(id, [file(A, agent(`Number ${version}`))])
      await g.work()
      const { request } = await g.connection(id)
      await dev(`pulls/${REPO}/${request!.number}/close`)
      await g.work()
      expect(await g.connection(id)).toMatchObject({ state: 'stopped', version: version - 1, request: { number: request!.number, open: false }, problem: { code: 'request_closed', version } })
      return request!.number
    }
    const second = await refused(2)
    await g.decide(id, { take: 'studio' })
    await g.work()
    const third = (await g.connection(id)).request!
    expect([third.number > second, third.open, third.version]).toEqual([true, true, 2])
    await dev(`pulls/${REPO}/${third.number}/merge`)
    await g.work()
    await inStep(2)

    await refused(3)
    await g.decide(id, { take: 'git' })
    await g.work()
    await inStep(4)
    expect((await g.files(id))[A]).toBe(agent('Number 2'))
    expect((await g.versions(id))[0]).toMatchObject({ version: 4, madeBy: 'git' })

    // a new version is an answer too
    const closed = await refused(5)
    await g.save(id, [file(A, agent('Number 6'))])
    await g.work()
    const last = (await g.connection(id)).request!
    expect([last.number > closed, last.version, last.open]).toEqual([true, 6, true])
    expect(g.log(`main..${pull(last.number).head}`)).toHaveLength(2)

    // reopened at the host by a person, it is the same one again
    await dev(`pulls/${REPO}/${last.number}/close`)
    await g.work()
    g.gh.state.updatePull(pull(last.number), { state: 'open' })
    await g.w.call(g.c.members.A.editor, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/git/look`)
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'waiting', problem: null, request: { number: last.number, open: true } })
  })

  test('a protected branch refuses a commit; with a pull request the same version gets there', async () => {
    await g.connect(id, { folder })
    await g.work()
    await dev(`repos/${REPO}/protected-branches`, { branches: ['main'] })
    try {
      const before = g.head()
      await g.save(id, [file(A, agent('Two'))])
      await g.work()
      expect(await g.connection(id)).toMatchObject({ state: 'stopped', version: 1, problem: { code: 'branch_protected' } })
      expect(g.head()).toBe(before)
      expect((await g.connect(id, { folder, mode: 'pull_request' })).status).toBe(200)
      await g.work()
      const { request, problem } = await g.connection(id)
      expect([problem, request]).toMatchObject([null, { version: 2, open: true }])
      await dev(`repos/${REPO}/protected-branches`, { branches: [] })
      await dev(`pulls/${REPO}/${request!.number}/merge`)
      await g.work()
      await inStep(2)
    } finally {
      await dev(`repos/${REPO}/protected-branches`, { branches: [] })
    }
  })
})

describe('what a repository refuses', () => {
  beforeEach(async () => {
    await g.connect(id, { folder })
    await g.work()
    await inStep(1)
  })
  const stopped = async (): Promise<string | undefined> => {
    await g.save(id, [file(A, agent(`At ${crypto.randomUUID()}`))])
    await g.work()
    const now = await g.connection(id)
    expect(now).toMatchObject({ state: 'stopped', version: 1 })
    return now.problem?.code
  }
  const goesOn = async (version: number): Promise<void> => {
    expect((await g.w.call(g.c.members.A.editor, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/git/look`)).status).toBe(200)
    await g.work()
    await inStep(version)
  }

  test('the right to write that is taken away, and comes back', async () => {
    const remove = g.gh.fault({ method: 'POST', path: new RegExp(`^/repos/${REPO}/git/(trees|commits|blobs)$`), status: 403, body: { message: 'Resource not accessible by integration' } })
    try {
      expect(await stopped()).toBe('no_right')
      expect((await g.connection(id)).problem).toMatchObject({ said: expect.stringContaining('Resource not accessible by integration') })
    } finally {
      remove()
    }
    await goesOn(2)
  })

  test('a repository that is gone at the host, or that the App was taken from', async () => {
    const remove = g.gh.fault({ path: new RegExp(`^/repos/${REPO}(/|$)`), status: 404, body: { message: 'Not Found' } })
    try {
      expect(await stopped()).toBe('repository_gone')
    } finally {
      remove()
    }
    await goesOn(2)
    await g.w.t.admin`update repositories set removed_at = now() where id = ${g.repositoryId}`
    try {
      await g.save(id, [file(A, agent('Three'))])
      await g.work()
      expect(await g.connection(id)).toMatchObject({ state: 'stopped', version: 2, repository: { removed: true }, problem: { code: 'repository_gone' } })
    } finally {
      await g.w.t.admin`update repositories set removed_at = null where id = ${g.repositoryId}`
    }
    await goesOn(3)
  })

  test('a repository that is renamed keeps its connection: it is known by its number, not by its name', async () => {
    const [was, renamed] = [REPO, 'octo-org/renamed']
    const repo = g.gh.state.fixtures.repositories.find((r) => r.fullName === was)!
    // GitHub sends calls for the old name to the new one for a while; the platform reads the new name with the daily look at the App
    await g.w.t.admin`update repositories set full_name = ${renamed} where id = ${g.repositoryId}`
    const { host } = g.env
    const refs: string[] = []
    g.env.host = (org, at) => new Proxy(host(org, at), {
      get(target, name) {
        const value = Reflect.get(target, name, target)
        return typeof value === 'function' ? (ref: { owner: string; name: string }, ...rest: unknown[]) => { refs.push(`${ref.owner}/${ref.name}`); return value.call(target, { ...ref, name: 'alpha' }, ...rest) } : value
      },
    })
    try {
      await g.save(id, [file(A, agent('After the new name'))])
      await g.work()
      await inStep(2)
      expect(new Set(refs)).toEqual(new Set([renamed]))
      expect((await g.connection(id)).repository.fullName).toBe(renamed)
    } finally {
      g.env.host = host
      await g.w.t.admin`update repositories set full_name = ${was} where id = ${g.repositoryId}`
      expect(repo.fullName).toBe(was)
    }
  })

  test('a host that limits calls or does not answer is asked again later, and says when', async () => {
    const reset = Math.floor(Date.now() / 1000) + 1800
    const jobs = async () => (await g.w.t.admin`select run_at as at from jobs where kind = ${SYNC_JOB} and payload->>'projectId' = ${id} and status = 'queued'`) as Array<{ at: Date }>
    let remove = g.gh.fault({ path: new RegExp(`^/repos/${REPO}/`), status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }, body: { message: 'API rate limit exceeded' } })
    try {
      expect(await stopped()).toBe('rate_limited')
      const { problem } = await g.connection(id)
      expect(Math.abs(Date.parse(problem!.retryAt!) / 1000 - reset)).toBeLessThan(120)
      expect((await jobs()).map(({ at }) => at.toISOString())).toEqual([problem!.retryAt!])
    } finally {
      remove()
    }
    await g.run(SYNC_JOB)
    await inStep(2)

    remove = g.gh.fault({ path: new RegExp(`^/repos/${REPO}/`), status: 502, body: { message: 'Bad Gateway' } })
    try {
      await g.save(id, [file(A, agent('While it is away'))])
      const waits: number[] = []
      for (let round = 0; round < 7; round++) {
        await g.run(SYNC_JOB)
        const { problem, state } = await g.connection(id)
        expect([state, problem?.code]).toEqual(['stopped', 'not_answering'])
        waits.push(Math.round((Date.parse(problem!.retryAt!) - g.w.clock.now) / 60_000))
        g.w.clock.now = Date.parse(problem!.retryAt!)
      }
      // it is asked less and less often
      expect(waits).toEqual([1, 1, 2, 4, 8, 16, 30])
    } finally {
      remove()
    }
    await g.run(SYNC_JOB)
    await inStep(3)
  })

  test('an organisation without Studio is left alone', async () => {
    g.env.enabled = () => false
    try {
      const before = g.head()
      await g.save(id, [file(A, agent('Not now'))])
      await g.push({ [`${folder}/agents/b.yaml`]: 'id: b\n' })
      await g.work()
      expect([g.log(`${before}..main`).length, (await g.versions(id)).length]).toEqual([1, 2])
    } finally {
      g.env.enabled = () => true
    }
    await goesOn(3)
  })
})
