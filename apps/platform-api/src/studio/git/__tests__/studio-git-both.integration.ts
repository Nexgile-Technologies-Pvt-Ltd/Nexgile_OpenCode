/**
 * STU-11: a project and its folder that both changed, and what people do in Git that Studio cannot take: history that is gone, a folder that
 * is gone, files that are no text, lines that end as on Windows. Against the fake GitHub.
 * Run by `bun run test:platform studio-git` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioFileInput } from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { SYNC_JOB } from '../links.ts'
import { gitWorld, hostWith, type GitWorld } from './git-world.ts'

setDefaultTimeout(120_000)
let g: GitWorld
beforeAll(async () => {
  g = await gitWorld('stu11b')
}, 180_000)
afterAll(() => g?.close(), 60_000)

const file = (path: string, content: string): StudioFileInput => ({ path, content })
const flow = (steps: Array<[id: string, title: string]>, title = 'Pay an invoice'): string => `# How it is paid\nid: pay\ntitle: ${title}\nsteps:\n${steps.map(([id, name]) => `  - id: ${id}\n    title: ${name}\n    kind: agent\n`).join('')}`
const FLOW = 'workflows/pay.yaml'
const SKILL = 'skills/letter/SKILL.md'
const skill = (line: string): string => `---\nname: letter\ndescription: How a letter is read.\n---\n\n# Letter\n\n${line}\n`
const START: Array<[string, string]> = [['read', 'Read it'], ['check', 'Check it'], ['pay', 'Pay it']]

let n = 0
let id = ''
let folder = ''
/** The commit that holds version 1. */
let first = ''
const inGit = (): Record<string, string> => Object.fromEntries(Object.entries(g.folder(folder)).filter(([path]) => path !== '.gitattributes'))
const put = (files: Record<string, string | Uint8Array | { link: string } | null>, options: Parameters<GitWorld['push']>[1] = {}) => g.push(Object.fromEntries(Object.entries(files).map(([path, edit]) => [`${folder}/${path}`, edit])), options)

beforeEach(async () => {
  folder = `both-${++n}`
  id = await g.project([file(FLOW, flow(START)), file(SKILL, skill('One line.'))], `Both ${n}`)
  await g.connect(id, { folder })
  await g.work()
  first = g.head()
})
/** Studio and Git change before anybody hears of the other. */
const both = async (studio: StudioFileInput[], git: Parameters<typeof put>[0], options: { deleted?: string[] } = {}): Promise<{ commit: string; version: number }> => {
  const commit = await put(git, { message: 'By hand' })
  const version = await g.save(id, studio, { ...options, message: 'In Studio' })
  await g.work()
  return { commit, version }
}
const inStep = async (version: number): Promise<void> => {
  expect(await g.connection(id)).toMatchObject({ state: 'in_step', problem: null, version })
  expect(inGit()).toEqual(await g.files(id, version))
}

describe('both changed', () => {
  test('two places of one file are joined: Studio has a version with both, and Git one commit on top of the other', async () => {
    const { commit } = await both([file(FLOW, flow([['read', 'Read the letter'], START[1]!, START[2]!]))], { [FLOW]: flow([START[0]!, START[1]!, ['pay', 'Book it']]), 'agents/reader.yaml': 'id: reader\n' })
    await inStep(3)
    expect((await g.files(id))[FLOW]).toBe(flow([['read', 'Read the letter'], START[1]!, ['pay', 'Book it']]))
    const versions = await g.versions(id)
    expect(versions.slice(0, 2)).toMatchObject([{ version: 3, madeBy: 'git', joined: true, message: 'By hand' }, { version: 2, madeBy: 'person', message: 'In Studio' }])
    // one commit after theirs, which says what it holds
    expect(g.log(`${first}..main`)).toEqual(['By hand', 'By hand'])
    const text = g.git(['log', '-1', '--format=%B%n%P', 'main'])
    expect(text).toContain(`It holds what was changed in Studio and, up to ${commit.slice(0, 12)}, in Git.`)
    expect(text).toContain('Version 2 is in this commit too:')
    expect(text.trim().endsWith(commit)).toBe(true)
    expect((await g.connection(id)).commits.slice(0, 2)).toMatchObject([{ version: 3, read: { commit }, written: { commit: g.head() } }, { version: 2, within: 3, written: null }])
  })

  test('the same change on both sides is no change', async () => {
    const same = flow([...START, ['thank', 'Say thanks']])
    const { commit } = await both([file(FLOW, same)], { [FLOW]: same })
    await inStep(2)
    expect([g.head(), (await g.versions(id)).length]).toEqual([commit, 2])
  })

  test('the same place waits for a person, and nothing is written over: then Studio is taken for all, or Git', async () => {
    for (const [take, title] of [['studio', 'Here studio'], ['git', 'There git']] as const) {
      const start = (await g.connection(id)).version!
      const { commit, version } = await both(
        [file(FLOW, flow([['read', `Here ${take}`], START[1]!, START[2]!], `Now with ${take}`)), file('agents/mine.yaml', `id: mine-${take}\n`)],
        { [FLOW]: flow([['read', `There ${take}`], START[1]!, START[2]!], (await g.files(id))[FLOW]!.split('\n')[2]!.slice(7)), 'agents/theirs.yaml': `id: theirs-${take}\n` },
      )
      expect(version).toBe(start + 1)
      const stopped = await g.connection(id)
      expect(stopped).toMatchObject({ state: 'stopped', version: start, problem: { code: 'both_changed', commit, url: expect.stringMatching(new RegExp(`^https?:.*/commit/${commit}$`)), version, total: 1, conflicts: [{ file: FLOW, path: ['steps', 'read', 'title'], what: 'value', theirs: `Here ${take}`, mine: `There ${take}` }] } })
      expect([g.head(), (await g.versions(id)).length]).toEqual([commit, version])
      // a job that looks again finds the same, and the time at which it began stays
      await g.w.call(g.c.members.A.editor, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/git/look`)
      g.w.clock.now += 5_000
      await g.work()
      expect((await g.connection(id)).problem).toEqual(stopped.problem)

      await g.decide(id, { take })
      await g.work()
      await inStep(version + 1)
      const now = await g.files(id)
      // the whole file of the one side: what the other one changed at another place of it is in its version, or in its commit
      expect(now[FLOW]).toBe(flow([['read', title], START[1]!, START[2]!], 'Now with studio'))
      expect([now['agents/mine.yaml'], now['agents/theirs.yaml']]).toEqual([`id: mine-${take}\n`, `id: theirs-${take}\n`])
    }
    const rows = (await auditRows(g.w.t.admin, g.A, 'studio.git.decided')).filter((row) => row.target_id === id)
    expect(rows.map((row) => row.details)).toEqual([{ problem: 'both_changed', take: 'studio', version: 2, files: 0 }, { problem: 'both_changed', take: 'git', version: 4, files: 0 }])
    // no text of the package is in a row of the audit log or in a line of the log
    expect(JSON.stringify(rows) + g.lines.join('\n')).not.toMatch(/Here studio|There git/)
  })

  test('each file can have another answer, and one of them can be a file that the other side deleted', async () => {
    await both([file(FLOW, flow([['read', 'Here'], START[1]!, START[2]!])), file(SKILL, skill('Another line here.'))], { [FLOW]: flow([['read', 'There'], START[1]!, START[2]!]), [SKILL]: null })
    const { problem } = await g.connection(id)
    expect(problem!.conflicts!.map(({ file, what }) => [file, what]).sort()).toEqual([[SKILL, 'deleted_by_me'], [FLOW, 'value']])
    await g.decide(id, { take: 'studio', files: [{ path: FLOW, take: 'git' }] })
    await g.work()
    await inStep(3)
    expect(await g.files(id)).toEqual({ [FLOW]: flow([['read', 'There'], START[1]!, START[2]!]), [SKILL]: skill('Another line here.') })
  })

  test('commits beside the folder leave a problem and its decision as they are', async () => {
    const beside = (n: number) => g.push({ [`beside-${n}.md`]: 'Another project\n' }, { told: false })
    const { commit } = await both([file(FLOW, flow(START, 'From Studio'))], { [FLOW]: flow(START, 'From Git') })
    await beside(1)
    expect((await g.w.call(g.c.members.A.editor, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/git/look`)).status).toBeLessThan(300)
    await g.work()
    expect((await g.connection(id)).problem).toMatchObject({ code: 'both_changed', commit, version: 2 })
    await beside(2)
    await g.decide(id, { take: 'git' })
    await beside(3)
    await g.work()
    expect((await g.files(id))[FLOW]).toBe(flow(START, 'From Git'))
    await inStep(3)

    const away = await put(Object.fromEntries(Object.keys(await g.files(id)).map((path) => [path, null])))
    await beside(4)
    await g.work()
    expect((await g.connection(id)).problem).toMatchObject({ code: 'folder_gone', commit: away })
    await g.decide(id, { take: 'studio' })
    await beside(5)
    await g.work()
    await inStep(3)
  })

  test('a decision about something that changed since is refused, and one that was meant for it is not used for the next', async () => {
    const { commit, version } = await both([file(FLOW, flow([['read', 'Here'], START[1]!, START[2]!]))], { [FLOW]: flow([['read', 'There'], START[1]!, START[2]!]) })
    const decide = (body: Record<string, unknown>, headers: Record<string, string> = {}) => g.w.call(g.c.members.A.editor, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/git/decide`, { commit, version, take: 'git', ...body }, headers)
    expect((await decide({ version: 1 })).body.error.details).toEqual({ reason: 'something_changed', currentVersion: 2 })
    expect((await decide({ commit: 'a'.repeat(40) })).status).toBe(409)
    expect((await g.w.call(g.c.members.A.viewer, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/git/decide`, { commit, version, take: 'git' })).status).toBe(403)
    // decided, but Git moves on before the job runs: the next state needs its own answer
    const key = { 'idempotency-key': crypto.randomUUID() }
    const decided = await decide({}, key)
    expect(decided.status).toBe(200)
    // the same press again, because its answer got lost: no "something changed" about the person's own decision
    expect(await decide({}, key)).toMatchObject({ status: 200, body: decided.body })
    const next = await put({ [FLOW]: flow([['read', 'There again'], START[1]!, START[2]!]) }, { told: false })
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'stopped', problem: { code: 'both_changed', commit: next } })
    expect((await decide({})).status).toBe(409)
    expect((await g.files(id))[FLOW]).toContain('title: Here')
    // it can be solved in Git just as well
    await put({ [FLOW]: flow([['read', 'Here'], START[1]!, START[2]!]) })
    await g.work()
    await inStep(2)
    // a decision without a question
    expect((await decide({})).status).toBe(409)
  })

  test('Studio solves it too: a version that says what Git says goes on by itself', async () => {
    await both([file(FLOW, flow([['read', 'Here'], START[1]!, START[2]!]))], { [FLOW]: flow([['read', 'There'], START[1]!, START[2]!]) })
    await g.save(id, [file(FLOW, flow([['read', 'There'], START[1]!, START[2]!]))])
    await g.work()
    await inStep(3)
  })
})

describe('the first look at a folder that has another package', () => {
  const connectAgain = async (): Promise<string> => {
    const place = `other-${n}`
    await g.push({ [`${place}/${FLOW}`]: flow([['other', 'Something else']]), [`${place}/agents/there.yaml`]: 'id: there\n' })
    await g.connect(id, { folder: place })
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'stopped', version: null, problem: { code: 'both_have_package', version: 1 } })
    folder = place
    return place
  }
  test('Git has it: Studio gets a version with exactly those files', async () => {
    await connectAgain()
    await g.decide(id, { take: 'git' })
    await g.work()
    await inStep(2)
    expect(Object.keys(await g.files(id)).sort()).toEqual(['agents/there.yaml', FLOW])
  })
  test('Studio has it: one commit makes the folder that of Studio', async () => {
    await connectAgain()
    const before = g.head()
    await g.decide(id, { take: 'studio' })
    await g.work()
    await inStep(1)
    expect(g.log(`${before}..main`)).toEqual(['Version 1'])
    expect((await g.versions(id)).length).toBe(1)
  })
})

describe('what happens in Git', () => {
  test('a forced push that takes our commits away asks a person, and both answers work', async () => {
    const forced = async (): Promise<string> => {
      const [now] = await g.versions(id)
      await g.save(id, [file(FLOW, flow([...START, ['thank', `Thanks ${now!.version}`]]))])
      await g.work()
      const commit = await put({ 'agents/new.yaml': `id: new-${now!.version}\n` }, { onto: first, message: 'Another history' })
      await g.work()
      expect(await g.connection(id)).toMatchObject({ state: 'stopped', problem: { code: 'history_rewritten', commit } })
      expect(g.head()).toBe(commit)
      return commit
    }
    const commit = await forced()
    const kept = await g.files(id)
    await g.decide(id, { take: 'studio' })
    await g.work()
    await inStep(2)
    expect([await g.files(id), g.log(`${commit}..main`).length]).toEqual([kept, 1])

    await forced()
    await g.decide(id, { take: 'git' })
    await g.work()
    await inStep(4)
    expect((await g.files(id))[FLOW]).toBe(flow(START))
    expect((await g.versions(id))[0]).toMatchObject({ madeBy: 'git', message: 'Another history' })
  })

  test('history that was written again with the same files, as a rebase does it, is nothing to ask about', async () => {
    await g.save(id, [file('agents/new.yaml', 'id: new\n')])
    await g.work()
    const files = inGit()
    // the same tree on a commit below ours
    const commit = await put(Object.fromEntries(Object.entries(files)), { onto: first, message: 'Rebased' })
    await g.work()
    await inStep(2)
    expect(g.head()).toBe(commit)
    await g.save(id, [file('agents/new.yaml', 'id: newer\n')])
    await g.work()
    await inStep(3)
    expect(g.log(`${commit}..main`)).toHaveLength(1)
  })

  test('a folder that somebody deletes is put back when Studio is taken, and never empties the project', async () => {
    const files = await g.files(id)
    const commit = await put(Object.fromEntries(Object.keys(g.folder(folder)).map((path) => [path, null])), { message: 'Not needed any more' })
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'stopped', problem: { code: 'folder_gone', commit, version: 1 } })
    expect(await g.files(id)).toEqual(files)
    const refused = await g.w.call(g.c.members.A.editor, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/git/decide`, { commit, version: 1, take: 'git' })
    expect([refused.status, refused.body.error.details]).toEqual([400, { reason: 'nothing_to_take' }])
    await g.decide(id, { take: 'studio' })
    await g.work()
    await inStep(1)
    expect((await g.versions(id)).length).toBe(1)
    // the file for the ends of lines comes back with it
    expect(g.folder(folder)['.gitattributes']).toContain('eol=lf')

    // a new version is an answer too: it does not bring the folder back by itself, but a push of somebody does
    await put(Object.fromEntries(Object.keys(g.folder(folder)).map((path) => [path, null])))
    await g.save(id, [file('agents/new.yaml', 'id: new\n')])
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'stopped', problem: { code: 'folder_gone', version: 2 } })
    await put({ [FLOW]: files[FLOW]!, [SKILL]: files[SKILL]! }, { message: 'Back again' })
    await g.work()
    await inStep(2)
  })

  test('a list of files that the host cuts short is no folder: what it leaves out was not deleted', async () => {
    const { host } = g.env
    const files = await g.files(id)
    g.env.host = (org, repo) => {
      const client = host(org, repo)
      return new Proxy(client, {
        get(target, name) {
          const value = Reflect.get(target, name, target)
          if (name !== 'readTreeListing') return typeof value === 'function' ? value.bind(target) : value
          return async (...args: Parameters<typeof client.readTreeListing>) => {
            const { entries } = await target.readTreeListing(...args)
            return { entries: entries.filter(({ path }) => !path.endsWith(SKILL)), truncated: true }
          }
        },
      })
    }
    try {
      await put({ [FLOW]: flow(START, 'Pay a bill') }, { message: 'By hand' })
      await g.work()
      expect(await g.connection(id)).toMatchObject({ state: 'stopped', problem: { code: 'repository_too_large' } })
      expect(await g.files(id)).toEqual(files)
    } finally {
      g.env.host = host
    }
    await put({ 'agents/new.yaml': 'id: new\n' })
    await g.work()
    expect(await g.files(id)).toEqual({ ...files, [FLOW]: flow(START, 'Pay a bill'), 'agents/new.yaml': 'id: new\n' })
  })

  test('files that are no text are named, and the next push that repairs them is taken with all others', async () => {
    const bytes = new Uint8Array([0x69, 0x64, 0x3a, 0xff, 0xfe])
    const commit = await put({ 'agents/bytes.yaml': bytes, 'agents/link.yaml': { link: '../../somewhere' }, 'agents/huge.yaml': 'x'.repeat(1024 * 1024 + 1), 'agents/fine.yaml': 'id: fine\n' })
    await g.work()
    const { problem, state } = await g.connection(id)
    expect([state, problem]).toMatchObject(['stopped', { code: 'not_readable', commit, version: 1, total: 3 }])
    expect(problem!.files!.map(({ path, message }) => [path, message!.split('.')[0]])).toEqual([['agents/bytes.yaml', 'This is not a text in UTF-8 of at most 1 MB'], ['agents/huge.yaml', 'This is not a text in UTF-8 of at most 1 MB'], ['agents/link.yaml', 'This is a link']])
    expect((await g.versions(id)).length).toBe(1)
    await put({ 'agents/bytes.yaml': 'id: bytes\n', 'agents/link.yaml': null, 'agents/huge.yaml': null })
    await g.work()
    await inStep(2)
    expect(Object.keys(await g.files(id)).sort()).toEqual(['agents/bytes.yaml', 'agents/fine.yaml', SKILL, FLOW])

    // text that is no package is a version: the check says what is wrong with it. Text that no program can join is not.
    await put({ 'agents/fine.yaml': 'id: [broken\n' })
    await g.work()
    const now = await g.connection(id)
    expect([now.state, now.problem?.code, now.problem?.files?.[0]?.path]).toEqual(['stopped', 'not_readable', 'agents/fine.yaml'])
    // Studio's files instead
    await g.decide(id, { take: 'studio' })
    await g.work()
    await inStep(2)
    expect(inGit()['agents/fine.yaml']).toBe('id: fine\n')
  })

  test('lines that end as on Windows are the same places, and the ends of Git do not undo what Studio wrote', async () => {
    const windows = (text: string): string => text.replaceAll('\n', '\r\n')
    // Git changed every line end and one title, Studio another title
    await both([file(FLOW, flow([['read', 'Read the letter'], START[1]!, START[2]!]))], { [FLOW]: windows(flow([START[0]!, START[1]!, ['pay', 'Book it']])) })
    await inStep(3)
    expect((await g.files(id))[FLOW]).toBe(flow([['read', 'Read the letter'], START[1]!, ['pay', 'Book it']]))
    // only the ends of lines, and nobody changed anything else: the version has the bytes of Git, so that both build the same package
    const text = (await g.files(id))[FLOW]!
    await put({ [FLOW]: windows(text) })
    await g.work()
    await inStep(4)
    expect((await g.files(id))[FLOW]).toBe(windows(text))
  })

  test('a push while the job writes is found, and the commit goes on top of it', async () => {
    const { host } = g.env
    let pushed = 0
    g.env.host = (org, repo) => {
      const client = host(org, repo)
      return new Proxy(client, {
        get(target, name) {
          if (name !== 'createCommit') { const value = Reflect.get(target, name, target); return typeof value === 'function' ? value.bind(target) : value }
          return async (...args: Parameters<typeof client.createCommit>) => {
            if (pushed++ < 2) await g.push({ [`beside-${pushed}.md`]: 'Something else\n' }, { told: false })
            return client.createCommit(...args)
          }
        },
      })
    }
    try {
      await g.save(id, [file('agents/new.yaml', 'id: new\n')], { message: 'On top' })
      await g.work()
    } finally {
      g.env.host = host
    }
    await inStep(2)
    expect(pushed).toBe(3)
    expect(g.log(`${first}..main`)).toEqual(['On top', 'A person changes files', 'A person changes files'])
  })

  test('a branch to which others push all the time: the next jobs go on within seconds, and only after many of them the page says so', async () => {
    const { host } = g.env
    let [busy, others] = [true, 0]
    g.env.rest = async () => {}
    g.env.host = (org, repo) => hostWith(host(org, repo), async (when, name) => {
      if (when === 'before' && name === 'createCommit' && busy) await g.push({ [`others-${++others}.md`]: 'Another project\n' }, { told: false })
    })
    try {
      await g.save(id, [file('agents/new.yaml', 'id: new\n')], { message: 'Between the others' })
      expect(await g.run(SYNC_JOB)).toEqual([null])
      expect(others).toBe(5)
      expect(await g.connection(id)).toMatchObject({ state: 'working', problem: null })
      const [next] = await g.w.t.admin<Array<{ wait: number; crowded: number }>>`select extract(epoch from run_at)::float8 * 1000 - ${g.w.clock.now}::float8 as wait, (payload->>'crowded')::int as crowded from jobs where kind = ${SYNC_JOB} and status = 'queued'`
      expect(next!.crowded).toBe(1)
      expect([next!.wait >= 1_999, next!.wait <= 8_001]).toEqual([true, true])
      for (let job = 0; job < 6; job++) expect(await g.run(SYNC_JOB)).toEqual([null])
      expect((await g.connection(id)).problem).toMatchObject({ code: 'not_answering', retryAt: expect.any(String) })
      busy = false
      expect(await g.run(SYNC_JOB)).toEqual([null])
    } finally {
      g.env.host = host
      delete g.env.rest
    }
    await inStep(2)
  })

  test('a job that was stopped right after its commit does not make it again', async () => {
    const { host } = g.env
    let stop = true
    g.env.host = (org, repo) => {
      const client = host(org, repo)
      return new Proxy(client, {
        get(target, name) {
          const value = Reflect.get(target, name, target)
          if (name !== 'updateBranch') return typeof value === 'function' ? value.bind(target) : value
          return async (...args: Parameters<NonNullable<typeof client.updateBranch>>) => {
            const done = await target.updateBranch(...args)
            if (stop) throw new Error('the machine is gone')
            return done
          }
        },
      })
    }
    try {
      await g.save(id, [file('agents/new.yaml', 'id: new\n')], { message: 'Once' })
      await g.save(id, [file('agents/new.yaml', 'id: newer\n')], { message: 'Twice' })
      expect((await g.run('studio.git.sync')).some((err) => err?.message === 'the machine is gone')).toBe(true)
      stop = false
      while ((await g.run('studio.git.sync')).length > 0) { /* until none is left */ }
    } finally {
      g.env.host = host
    }
    await inStep(3)
    expect(g.log(`${first}..main`)).toEqual(['Twice', 'Once'])
  })
})
