/**
 * STU-11: a project and its folder in the customer's repository, through the routes, the webhook and the jobs, against the fake GitHub.
 * Each version is one commit with the same bytes, each push that changes the folder is one version, and nothing beside the package is touched.
 * Run by `bun run test:platform studio-git` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { bytesOfWords, wordsOf } from '@nexgile/agent-spec/files'
import { digestPackage } from '@nexgile/agent-spec/release'
import { StudioGit, StudioVersion, type StudioFileInput } from '@nexgile/platform-client'
import { gitEnv } from '../../../../../../infra/dev/fake-github/repos.ts'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { gitBlobSha } from '../../../specs/repo-sync/git-host.ts'
import { SWEEP_JOB } from '../jobs.ts'
import { makeRoom } from '../../projects/sittings.ts'
import { SYNC_JOB } from '../links.ts'
import { gitWorld, REPO, type GitWorld } from './git-world.ts'

setDefaultTimeout(120_000)
const ROOT = resolve(import.meta.dir, '../../../../../..')
const EXAMPLE = join(ROOT, 'packages/agent-spec/fixtures/v1/refund')

let g: GitWorld
let example: StudioFileInput[]
beforeAll(async () => {
  g = await gitWorld('stu11')
  const names = (await readdir(EXAMPLE, { recursive: true, withFileTypes: true })).filter((file) => file.isFile()).map((file) => join(file.parentPath, file.name).slice(EXAMPLE.length + 1))
  example = await Promise.all(names.sort().map(async (path) => ({ path, content: await Bun.file(join(EXAMPLE, path)).text() })))
}, 180_000)
afterAll(() => g?.close(), 60_000)

const agent = (id: string, title: string, more = ''): string => `# ${id}\nid: ${id}\ntitle: ${title}\n${more}`
const file = (path: string, content: string): StudioFileInput => ({ path, content })
const digestOf = async (files: Record<string, string>): Promise<string> => {
  const digest = await digestPackage(new Map(Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)])))
  if (!digest.ok) throw new Error(JSON.stringify(digest.problems))
  return digest.digest
}
const withoutAttributes = ({ '.gitattributes': _, ...files }: Record<string, string>): Record<string, string> => files

describe('versions are commits', () => {
  test('ten versions are ten commits, byte for byte the same, and another program builds the same digest from a clone', async () => {
    await g.push({ 'docs/readme.md': '# Ours\n', 'agents/other/notes.txt': 'not a package\n' })
    const before = g.head()
    const id = await g.project(example, 'Refund a customer')
    const odd = '\uFEFF# Umlaute äöü, 发票, 🧾 and a tab\t\nid: odd\r\n\ntitle: "no end of line"'
    await g.save(id, [file('agents/odd.yaml', odd)], { message: 'An odd file' })
    await g.save(id, [file('policies/empty.cedar', '')])
    expect((await g.connect(id, { folder: 'agents/refund', history: true })).status).toBe(200)
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 3, problem: null, toldOfPushes: true, repository: { fullName: REPO, provider: 'github', removed: false } })

    // the next ones, each as soon as it is saved
    const head = example.find(({ path }) => path === 'agent-package.yaml')!.content
    for (let n = 4; n <= 10; n++) {
      if (n === 7) await g.save(id, [], { deleted: ['agents/odd.yaml', 'policies/empty.cedar'], message: 'Two files less' })
      else await g.save(id, [file('agent-package.yaml', `${head}# Change ${n}\n`)], { message: `Change ${n}` })
      await g.work()
    }
    expect(g.log(`${before}..main`)).toEqual(['Change 10', 'Change 9', 'Change 8', 'Two files less', 'Change 6', 'Change 5', 'Change 4', 'Version 3', 'An odd file', 'Version 1'])
    const commits = g.git(['log', '--reverse', '--format=%H', `${before}..main`]).trim().split('\n')
    for (const [at, commit] of commits.entries()) {
      const inGit = g.folder('agents/refund', commit)
      expect(inGit['.gitattributes']).toContain('eol=lf')
      expect(withoutAttributes(inGit)).toEqual(await g.files(id, at + 1))
      expect(await digestOf(withoutAttributes(inGit))).toBe(await digestOf(await g.files(id, at + 1)))
    }
    // nothing else in the repository changed
    expect(g.git(['diff', '--name-only', before, 'main']).trim().split('\n').every((path) => path.startsWith('agents/refund/'))).toBe(true)
    // who made the version stands in the text of its commit
    expect(g.git(['log', '-1', '--format=%B', 'main'])).toContain(`Version 10 of "Refund a customer", by ${(await g.versions(id))[0]!.author!.name}, in Nexgile Studio.`)
    const { commits: shown } = await g.connection(id)
    expect(shown.map(({ version, written, read, within }) => [version, written?.commit, read, within])).toEqual(commits.map((commit, at) => [at + 1, commit, null, null]).reverse() as never)
    expect(shown[0]!.written!.url).toBe(`${g.gh.webUrl}/${REPO}/commit/${commits.at(-1)}`)

    // another program: a clone with Git, the folder read and built by the command of the ADK
    const temp = mkdtempSync(join(tmpdir(), 'studio-clone-'))
    try {
      const cloned = Bun.spawnSync(['git', 'clone', '-q', g.gh.state.gitDir(REPO), join(temp, 'clone')], { env: gitEnv() })
      expect(cloned.exitCode).toBe(0)
      cpSync(join(temp, 'clone/agents/refund'), join(temp, 'refund'), { recursive: true })
      const built = Bun.spawnSync(['bun', join(ROOT, 'packages/adk/src/cli/main.ts'), 'build', join(temp, 'refund'), '--json'], { cwd: temp })
      expect([built.exitCode, built.stderr.toString(), built.stdout.toString().slice(0, 600)]).toEqual([0, expect.any(String), expect.any(String)])
      expect(built.stdout.toString()).toContain(await digestOf(await g.files(id)))
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })

  test('a picture and a program of a skill go into Git and come out of it, byte for byte', async () => {
    const [paper, program] = ['skills/letters/assets/paper.png', 'skills/letters/scripts/day.py']
    const picture = (sign: number): Uint8Array => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0xff, 0xfe, sign])
    const utf16 = Uint8Array.from([0xff, 0xfe, 0x4a, 0, 0x61, 0])
    const id = await g.project([
      file('skills/letters/SKILL.md', '---\nname: letters\ndescription: How we write to customers.\n---\n\nBe kind.\n'),
      file(paper, wordsOf(picture(1))), file(program, 'print("monday")\r\n'),
    ])
    const inGit = (path: string): string => g.git(['rev-parse', `main:made/${path}`]).trim()
    const holds = async (path: string) => bytesOfWords((await g.files(id))[path]!)
    await g.connect(id, { folder: 'made' })
    await g.work()
    expect([inGit(paper), inGit(program)]).toEqual([gitBlobSha(picture(1)), gitBlobSha('print("monday")\r\n')])

    await g.save(id, [file(paper, wordsOf(picture(2)))], { message: 'Another paper' })
    await g.work()
    expect(inGit(paper)).toBe(gitBlobSha(picture(2)))

    // somebody changes the picture in the repository, and adds a text that a program on Windows saved
    await g.push({ [`made/${paper}`]: picture(3), 'made/skills/letters/references/old.txt': utf16, [`made/${program}`]: 'print("tuesday")\n' })
    await g.work()
    expect([await holds(paper), await holds('skills/letters/references/old.txt')]).toEqual([picture(3), utf16])
    expect((await g.files(id))[program]).toBe('print("tuesday")\n')
    expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 3, problem: null })

    // Studio and the repository change the same picture: a person chooses one, whole
    const head = g.head()
    await g.save(id, [file(paper, wordsOf(picture(4)))])
    await g.push({ [`made/${paper}`]: picture(5) }, { onto: head })
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'stopped', problem: { code: 'both_changed', conflicts: [{ file: paper }] } })
    await g.decide(id, { take: 'git' })
    await g.work()
    expect([await holds(paper), inGit(paper)]).toEqual([picture(5), gitBlobSha(picture(5))])
  })

  test('a key in a picture never gets into Git either', async () => {
    const id = await g.project([file('skills/letters/SKILL.md', '---\nname: letters\ndescription: How we write.\n---\n\nBe kind.\n')])
    await g.connect(id, { folder: 'sealed' })
    await g.work()
    const before = g.head()
    const key = `AKIA${'IOSFODNN7EXAMPLE'.replace('EXAMPLE', 'QWERTYU')}`
    await g.save(id, [file('skills/letters/assets/paper.png', wordsOf(Uint8Array.from([0x89, 0x50, 0, 0xff, ...new TextEncoder().encode(key), 0])))])
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'stopped', problem: { code: 'secret', files: [{ path: 'skills/letters/assets/paper.png', line: 1 }], total: 1 } })
    expect(g.head()).toBe(before)
  })

  test('a project is connected at its newest version, and a job that has nothing to do writes nothing', async () => {
    const id = await g.project([file('agents/a.yaml', agent('a', 'One'))])
    await g.save(id, [file('agents/a.yaml', agent('a', 'Two'))])
    const before = g.head()
    await g.connect(id, { folder: 'newest' })
    expect(await g.connection(id)).toMatchObject({ state: 'working', version: null, lookedAt: null, commits: [] })
    await g.work()
    expect(g.log(`${before}..main`)).toHaveLength(1)
    const [head, first] = [g.head(), await g.connection(id)]
    expect(first).toMatchObject({ state: 'in_step', version: 2, lookedAt: expect.any(String), others: { total: 0, names: [] } })
    expect((await g.w.call(g.c.members.A.editor, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/git/look`)).status).toBe(200)
    await g.work()
    expect(g.head()).toBe(head)
    await g.push({ 'elsewhere.md': 'no\n' })
    await g.work()
    expect((await g.versions(id)).length).toBe(2)
  })

  test('a version with a key in it never gets into Git, the next one without it does with the rest of it', async () => {
    const id = await g.project([file('connections.yaml', 'connections: []\n')])
    await g.connect(id, { folder: 'secrets' })
    await g.work()
    const before = g.head()
    const key = `AKIA${'IOSFODNN7EXAMPLE'.replace('EXAMPLE', 'QWERTYU')}`
    await g.save(id, [file('connections.yaml', `# mine\nconnections: []\nkey: ${key}\n`), file('agents/new.yaml', agent('new', 'New'))])
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'stopped', version: 1, problem: { code: 'secret', commit: null, version: 2, files: [{ path: 'connections.yaml', line: 3 }], total: 1 } })
    expect(g.head()).toBe(before)
    await g.save(id, [file('connections.yaml', '# mine\nconnections: []\n')], { message: 'Without the key' })
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 3, problem: null, commits: [{ version: 3, within: null }, { version: 2, written: null, within: 3 }, { version: 1 }] })
    expect(g.log(`${before}..main`)).toEqual(['Without the key'])
    expect(withoutAttributes(g.folder('secrets'))).toEqual(await g.files(id))
    expect(g.git(['log', '-1', '--format=%B', 'main'])).toContain('Version 2 is in this commit too:')
    expect(g.git(['log', '-p', '--all', '--', 'secrets'])).not.toContain(key)
    expect(g.lines.join('\n')).not.toContain(key)
  })

  test('100 versions in an hour are 100 commits, written by several jobs in a row', async () => {
    const id = await g.project([file('agents/a.yaml', agent('a', 'Number 1'))])
    for (let n = 2; n <= 100; n++) await g.save(id, [file('agents/a.yaml', agent('a', `Number ${n}`))], { message: `Number ${n}` })
    const before = g.head()
    const { workMs } = g.env
    g.env.workMs = 0
    const now = g.env.now
    let clock = g.w.clock.now
    // each look at the clock is a minute later, so a job has time for a few commits only
    g.env.now = () => (clock += 500)
    g.env.workMs = 20_000
    try {
      await g.connect(id, { folder: 'hundred', history: true })
      await g.work()
    } finally {
      g.env.now = now
      g.env.workMs = workMs
    }
    expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 100 })
    const subjects = g.log(`${before}..main`)
    expect(subjects).toEqual([...Array.from({ length: 99 }, (_, i) => `Number ${100 - i}`), 'Version 1'])
    const jobs = (await g.w.t.admin`select count(*)::int as n from jobs where kind = ${SYNC_JOB} and payload->>'projectId' = ${id}`) as Array<{ n: number }>
    expect(jobs[0]!.n).toBeGreaterThan(3)
    for (const n of [1, 37, 100]) expect(g.git(['show', `main~${100 - n}:hundred/agents/a.yaml`])).toBe(agent('a', `Number ${n}`))
  })
})

describe('versions that were put together', () => {
  /** Everything in the middle of a sitting goes, as if a day had passed and the project was full. */
  const thin = (id: string) => g.w.t.db.withOrg(g.A, (tx) => makeRoom(tx, id, new Date(g.w.clock.now + 1_000), []), { name: 'test' })
  const several = async (id: string, from: number, to: number) => {
    for (let n = from; n <= to; n++) await g.save(id, [file('agents/a.yaml', agent('a', `Number ${n}`))], { message: `Number ${n}`, who: g.c.members.A.admin })
  }

  test('while Git was behind: it gets those that are left, and the one where it stood stays', async () => {
    const id = await g.project([file('agents/a.yaml', agent('a', 'Number 1'))])
    await several(id, 2, 4)
    await g.connect(id, { folder: 'behind' })
    await g.work()
    expect(await g.sittings(id)).toEqual(['4 git', '2-3', '1'])
    await several(id, 5, 9)
    // the job has not run yet
    expect(await g.sittings(id)).toEqual(['5-9', '4 git', '2-3', '1'])
    expect(await thin(id)).toMatchObject({ versions: 3 })
    const before = g.head()
    await g.work()
    expect(g.log(`${before}..main`)).toEqual(['Number 9', 'Number 5'])
    expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 9, commits: [{ version: 9 }, { version: 5 }, { version: 4 }] })
    expect(withoutAttributes(g.folder('behind'))).toEqual(await g.files(id))
    expect(g.git(['log', '-1', '--format=%B', 'main'])).not.toContain('in this commit too')
  })

  test('where the branch and the pull request stand has a line of its own, and one that a join or a problem is about only stays', async () => {
    const id = await g.project([file('agents/a.yaml', agent('a', 'Number 1'))])
    await several(id, 2, 10)
    await g.connect(id, { folder: 'named' })
    const commit = 'c'.repeat(40)
    const link = (place: object, request: object, problem: object | null) => g.w.t.admin`update studio_git_links set place = ${place}::jsonb, request = ${request}::jsonb, problem = ${problem}::jsonb where project_id = ${id}`
    await link({ version: 3, commit, together: null }, { version: 7, commit, together: null }, null)
    expect(await g.sittings(id)).toEqual(['8-10', '7 git', '4-6', '3 git', '2', '1'])
    // nothing is in Git yet, the request holds a state of both sides, and somebody has to decide about version 5
    await link({ version: 3, commit: null, together: null }, { version: 7, commit, together: 8 }, { code: 'both_changed', version: 5 })
    expect(await g.sittings(id)).toEqual(['2-10', '1'])
    expect(await thin(id)).toMatchObject({ versions: 4 })
    expect((await g.versions(id)).map(({ version }) => version)).toEqual([10, 7, 5, 3, 2, 1])
    await g.w.t.admin`delete from studio_git_links where project_id = ${id}`
  })

  test('before a project was connected with its history: each one that is left is a commit', async () => {
    const id = await g.project([file('agents/a.yaml', agent('a', 'Number 1'))])
    await several(id, 2, 8)
    expect(await thin(id)).toMatchObject({ versions: 5 })
    const before = g.head()
    await g.connect(id, { folder: 'thinned', history: true })
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 8, problem: null })
    expect(g.log(`${before}..main`)).toEqual(['Number 8', 'Number 2', 'Version 1'])
    // a push comes on top as always
    await g.push({ 'thinned/agents/b.yaml': agent('b', 'B') }, { message: 'From Git' })
    await g.work()
    expect((await g.versions(id)).map(({ version, madeBy, previous }) => [version, madeBy, previous])).toEqual([[9, 'git', 8], [8, 'person', 2], [2, 'person', 1], [1, 'person', null]])
    expect(await g.sittings(id)).toEqual(['9 git', '2-8', '1'])
  })
})

describe('pushes are versions', () => {
  test('a push to the folder is a version, with the member who pushed and the name in the commit', async () => {
    const { editor, viewer } = g.c.members.A
    await g.w.t.admin`insert into user_git_identities (user_id, provider, host_user_id, login) values (${editor.userId}, 'github', 5001, 'octo-owner'), (${g.c.members.B.editor.userId}, 'github', 5003, 'of-b') on conflict do nothing`
    const id = await g.project([file('agents/a.yaml', agent('a', 'One')), file('agents/b.yaml', agent('b', 'One'))])
    await g.connect(id, { folder: 'pushes' })
    await g.work()

    const commit = await g.push({ 'pushes/agents/a.yaml': agent('a', 'From Git'), 'pushes/agents/c.yaml': agent('c', 'New'), 'pushes/agents/b.yaml': null, 'pushes/README.md': '# About\n' }, { message: 'Three files at once\n\nand more words', author: 'Robin Repository' })
    await g.work()
    const [newest] = await g.versions(id)
    expect(newest).toMatchObject({ version: 2, madeBy: 'git', message: 'Three files at once', basedOn: 1, joined: false, author: { id: editor.userId }, changedFiles: 3 })
    expect(await g.files(id)).toEqual({ 'agents/a.yaml': agent('a', 'From Git'), 'agents/c.yaml': agent('c', 'New') })
    const now = await g.connection(id)
    expect(now).toMatchObject({ state: 'in_step', version: 2, others: { total: 1, names: ['README.md'] } })
    expect(now.commits[0]).toEqual({ version: 2, read: { commit, url: `${g.gh.webUrl}/${REPO}/commit/${commit}`, author: 'Robin Repository' }, written: null, within: null })
    // the version that came from Git is no commit again
    expect(g.head()).toBe(commit)

    // a push that changes nothing of the folder asks for no look at it
    const asked = async () => (await g.w.t.admin`select asked from studio_git_links where project_id = ${id}`)[0].asked
    const before = await asked()
    await g.push({ 'pushes-of-others/a.md': 'Something else\n', 'pushes.md': 'Something else\n' })
    await g.work()
    expect(await asked()).toEqual(before)

    // several commits in one push are one version, of an account that no member linked, and of one that a stranger linked
    await g.push({ 'pushes/agents/a.yaml': agent('a', 'Again') }, { told: false, sender: 77 })
    await g.push({ 'pushes/agents/c.yaml': agent('c', 'Again') }, { message: '', sender: 77 })
    await g.work()
    expect((await g.versions(id))[0]).toMatchObject({ version: 3, madeBy: 'git', message: '', author: null, changedFiles: 2 })
    await g.push({ 'pushes/agents/c.yaml': agent('c', 'By a stranger') }, { sender: 5003 })
    await g.work()
    expect((await g.versions(id))[0]).toMatchObject({ version: 4, author: null })
    // nor does a member who pushed stand for a commit that somebody put on top before the job looked
    await g.push({ 'pushes/agents/c.yaml': agent('c', 'By the member') }, { sender: 5001 })
    await g.push({ 'pushes/agents/c.yaml': agent('c', 'By nobody knows whom') }, { told: false })
    await g.work()
    expect((await g.versions(id))[0]).toMatchObject({ version: 5, author: null })

    // but a commit on top that is not about this folder changes nothing of who made the version, and with which words
    const by = await g.push({ 'pushes/agents/c.yaml': agent('c', 'By the member again') }, { message: 'A lower limit', author: 'Robin Repository', sender: 5001 })
    await g.push({ 'pushes-of-others/a.md': 'Something newer\n' }, { message: 'Version 3 of others', author: 'Olga Other', sender: 5003 })
    await g.work()
    expect((await g.versions(id))[0]).toMatchObject({ version: 6, message: 'A lower limit', author: { id: editor.userId } })
    expect((await g.connection(id)).commits[0]!.read).toMatchObject({ commit: by, author: 'Robin Repository' })

    // and a version of Studio after it is a commit on top
    await g.save(id, [file('agents/a.yaml', agent('a', 'Studio again'))], { message: 'Back in Studio' })
    await g.work()
    expect(g.log('main~2..main')).toEqual(['Back in Studio', 'Version 3 of others'])
    expect(g.folder('pushes')['README.md']).toBe('# About\n')

    const version = await g.w.call(viewer, 'GET', `/api/v1/orgs/${g.A}/studio/projects/${id}/versions`)
    expect(StudioVersion.array().parse(version.body.versions).map(({ madeBy }) => madeBy)).toEqual(['person', 'git', 'git', 'git', 'git', 'git', 'person'])
    expect((await auditRows(g.w.t.admin, g.A, 'studio.version.saved')).filter((row) => row.target_id === id).map((row) => [row.actor_type, row.details])).toEqual([
      ['user', { version: 2, basedOn: 1, joined: false, madeBy: 'git', changedFiles: 3 }],
      ['webhook', { version: 3, basedOn: 2, joined: false, madeBy: 'git', changedFiles: 2 }],
      ['webhook', { version: 4, basedOn: 3, joined: false, madeBy: 'git', changedFiles: 1 }],
      ['webhook', { version: 5, basedOn: 4, joined: false, madeBy: 'git', changedFiles: 1 }],
      ['user', { version: 6, basedOn: 5, joined: false, madeBy: 'git', changedFiles: 1 }],
      ['user', { version: 7, basedOn: 6, joined: false, madeBy: 'person', changedFiles: 1 }],
    ])
  })

  test('a folder that has a package already becomes the first files of an empty project', async () => {
    await g.push(Object.fromEntries(example.map(({ path, content }) => [`there/${path}`, content])))
    const id = await g.project([], 'From Git')
    await g.connect(id, { folder: 'there' })
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 2 })
    expect(await g.files(id)).toEqual(Object.fromEntries(example.map(({ path, content }) => [path, content])))
    // no file for the ends of lines: the folder is theirs, and they set it up
    expect(g.folder('there')['.gitattributes']).toBeUndefined()

    // a second project with the same files is in step at once
    await g.push(Object.fromEntries(example.map(({ path, content }) => [`twin/${path}`, content])))
    const [twin, head] = [await g.project(example, 'Twin'), g.head()]
    await g.connect(twin, { folder: 'twin' })
    await g.work()
    expect(await g.connection(twin)).toMatchObject({ state: 'in_step', version: 1 })
    expect([g.head(), (await g.versions(twin)).length]).toEqual([head, 1])
  })

  test('the whole repository can be the folder of a package, and its other files stay', async () => {
    const id = await g.project([file('agents/root.yaml', agent('root', 'Root'))], 'Whole')
    // the branch `whole` has only what a repository has at first
    g.git(['update-ref', 'refs/heads/whole', g.git(['rev-list', '--max-parents=0', 'main']).trim()])
    const there = g.folder('', 'whole')
    await g.connect(id, { folder: '', branch: 'whole' })
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 1, folder: '', branch: 'whole' })
    expect(g.folder('', 'whole')).toEqual({ ...there, 'agents/root.yaml': agent('root', 'Root') })
    await g.push({ 'agents/root.yaml': agent('root', 'By hand') }, { branch: 'whole' })
    await g.work()
    expect((await g.files(id))['agents/root.yaml']).toBe(agent('root', 'By hand'))
  })

  test('a push whose message was lost is found by the sweep', async () => {
    const id = await g.project([file('agents/a.yaml', agent('a', 'One'))])
    await g.connect(id, { folder: 'lost' })
    await g.work()
    await g.push({ 'lost/agents/a.yaml': agent('a', 'Nobody heard of it') }, { told: false })
    expect(await g.run(SWEEP_JOB)).toEqual([])
    const sweep = async () => {
      await g.queue.enqueue({ kind: SWEEP_JOB, payload: {} })
      await g.work()
    }
    await sweep()
    expect((await g.versions(id)).length).toBe(1)
    g.w.clock.now += 25 * 3_600_000
    await sweep()
    expect((await g.versions(id)).length).toBe(2)
  })
})

describe('the routes', () => {
  const at = (id: string) => `/api/v1/orgs/${g.A}/studio/projects/${id}/git`

  test('who works with projects sees the connection, and only who runs the organisation makes or ends one', async () => {
    const { owner, admin, editor, viewer } = g.c.members.A
    const id = await g.project([file('agents/a.yaml', agent('a', 'One'))])
    expect((await g.w.call(viewer, 'GET', at(id))).body).toEqual({ connection: null })
    for (const who of [editor, viewer]) {
      expect((await g.connect(id, { folder: 'rights' }, who)).status).toBe(403)
      expect((await g.w.call(who, 'DELETE', at(id))).status).toBe(403)
    }
    expect((await g.w.call(editor, 'POST', `${at(id)}/look`)).status).toBe(404)
    const connected = await g.connect(id, { folder: 'rights' }, owner)
    expect(StudioGit.parse(connected.body).connection).toMatchObject({ mode: 'branch', branch: 'main', connectedBy: { id: owner.userId } })
    expect((await g.w.call(viewer, 'POST', `${at(id)}/look`)).status).toBe(403)
    await g.work()

    const head = g.head()
    expect((await g.w.call(admin, 'DELETE', at(id))).status).toBe(204)
    expect((await g.w.call(admin, 'DELETE', at(id))).status).toBe(204)
    expect((await g.w.call(viewer, 'GET', at(id))).body).toEqual({ connection: null })
    await g.save(id, [file('agents/a.yaml', agent('a', 'Two'))])
    await g.push({ 'rights/agents/a.yaml': agent('a', 'Three') })
    await g.work()
    // the folder stays as it was, and neither side hears of the other
    expect([g.log(`${head}..main`).length, (await g.versions(id)).length]).toEqual([1, 2])
    const rows = async (action: string) => (await auditRows(g.w.t.admin, g.A, action)).filter((row) => row.target_id === id).map((row) => [row.actor_id, row.details])
    expect(await rows('studio.git.connected')).toEqual([[owner.userId, { repositoryId: g.repositoryId, mode: 'branch', history: false, again: false }]])
    expect(await rows('studio.git.disconnected')).toEqual([[admin.userId, { repositoryId: g.repositoryId }]])
  })

  test('a folder belongs to one project, with everything in it and around it', async () => {
    const [first, second] = [await g.project([], 'First'), await g.project([], 'Second')]
    expect((await g.connect(first, { folder: 'taken/one' })).status).toBe(200)
    for (const folder of ['taken/one', 'taken', 'taken/one/deeper']) {
      const refused = await g.connect(second, { folder })
      expect([folder, refused.status, refused.body.error.details]).toMatchObject([folder, 409, { reason: 'folder_taken', project: { id: first, title: 'First' }, folder: 'taken/one' }])
    }
    expect((await g.connect(second, { folder: '' })).body.error.details.reason).toBe('folder_taken')
    expect((await g.connect(second, { folder: 'taken/one-more' })).status).toBe(200)
    // of a project that is shut to the person, neither its name nor its folder is said
    const { editor } = g.c.members.A
    const people = `/api/v1/orgs/${g.A}/studio/projects/${first}/access`
    expect((await g.w.call(editor, 'PUT', people, { access: 'people', was: 'everyone' })).status).toBe(200)
    const quiet = await g.connect(second, { folder: 'taken' })
    expect([quiet.status, quiet.body.error.details]).toEqual([409, { reason: 'folder_taken', project: null, folder: null }])
    expect(quiet.text).not.toContain('First')
    expect((await g.w.call(editor, 'PUT', people, { access: 'everyone', was: 'people' })).status).toBe(200)
    // of two at the same moment, one gets it
    const [third, fourth] = [await g.project([], 'Third'), await g.project([], 'Fourth')]
    const both = await Promise.all([g.connect(third, { folder: 'race' }), g.connect(fourth, { folder: 'race/in-it' })])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    // a deleted project lets its folder go
    expect((await g.w.call(g.c.members.A.editor, 'DELETE', `/api/v1/orgs/${g.A}/studio/projects/${first}`)).status).toBe(204)
    expect((await g.connect(second, { folder: 'taken/one' })).status).toBe(200)
    await g.work()
  })

  test('a project that is connected again is looked at at once, although its first jobs had the same numbers', async () => {
    const id = await g.project([file('agents/one.yaml', 'id: one\n')], 'Again')
    await g.connect(id, { folder: 'again' })
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 1 })
    expect((await g.w.call(g.c.members.A.admin, 'DELETE', `/api/v1/orgs/${g.A}/studio/projects/${id}/git`)).status).toBe(204)
    await g.save(id, [file('agents/one.yaml', 'id: one\ntitle: Alone\n')])
    g.w.clock.now += 1_000
    await g.connect(id, { folder: 'again' })
    await g.work()
    expect((await g.connection(id)).problem).toMatchObject({ code: 'both_have_package' })
  })

  test('what cannot be a folder, a branch or a repository is refused with the reason', async () => {
    const id = await g.project()
    for (const folder of ['/a', 'a/', 'a//b', '../a', 'a/../b', '.git', 'a/.GIT/b', 'a\\b', 'a\nb', 'x'.repeat(201)]) expect([folder, (await g.connect(id, { folder })).status]).toEqual([folder, 400])
    for (const branch of ['', 'a b', 'a..b', '-a', 'a.lock', 'refs/~x']) expect([branch, (await g.connect(id, { folder: 'ok', branch })).status]).toEqual([branch, 400])
    expect((await g.connect(id, { folder: 'ok', repositoryId: Bun.randomUUIDv7() })).status).toBe(404)
    const add = async (provider: string, more: { removed?: boolean; branch?: string | null } = {}): Promise<string> => {
      const repo = Bun.randomUUIDv7()
      const [installation] = (await g.w.t.admin`select installation_id as id from repositories where id = ${g.repositoryId}`) as Array<{ id: string }>
      await g.w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at, removed_at)
        values (${repo}, ${g.A}, ${installation!.id}, ${provider}, ${repo}, ${`octo-org/${repo}`}, ${more.branch === undefined ? 'main' : more.branch}, true, 'https://git.test/x', 'https://git.test/x.git', now(), ${more.removed ? new Date() : null})`
      return repo
    }
    const reason = async (repositoryId: string) => ((await g.connect(id, { folder: 'ok', repositoryId })).body as { error: { details: { reason: string } } }).error.details.reason
    expect(await reason(await add('github', { removed: true }))).toBe('repository_removed')
    expect(await reason(await add('github', { branch: null }))).toBe('no_branch')
    expect(await reason(await add('generic'))).toBe('provider_not_supported')
  })

  test('a branch that is not there is said, and another place begins from the start', async () => {
    const id = await g.project([file('agents/a.yaml', agent('a', 'One'))])
    await g.connect(id, { folder: 'moves', branch: 'nowhere' })
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'stopped', version: null, problem: { code: 'branch_gone' } })
    await g.connect(id, { folder: 'moves/here', branch: 'main' })
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'in_step', problem: null, folder: 'moves/here', commits: [{ version: 1 }] })
    await g.save(id, [file('agents/a.yaml', agent('a', 'Two'))])
    await g.work()
    await g.connect(id, { folder: 'moves/there', branch: 'main' })
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 2, commits: [{ version: 2 }] })
    expect(withoutAttributes(g.folder('moves/here'))).toEqual(withoutAttributes(g.folder('moves/there')))
    // connected again with the same: nothing happens
    const [head, rows] = [g.head(), (await auditRows(g.w.t.admin, g.A, 'studio.git.connected')).length]
    await g.connect(id, { folder: 'moves/there', branch: 'main' })
    await g.work()
    expect([g.head(), (await auditRows(g.w.t.admin, g.A, 'studio.git.connected')).length]).toEqual([head, rows])
  })

  test('a project in the bin waits, and goes on when it comes back', async () => {
    const { editor } = g.c.members.A
    const id = await g.project([file('agents/a.yaml', agent('a', 'One'))])
    await g.connect(id, { folder: 'bin' })
    await g.work()
    expect((await g.w.call(editor, 'DELETE', `/api/v1/orgs/${g.A}/studio/projects/${id}`)).status).toBe(204)
    await g.push({ 'bin/agents/a.yaml': agent('a', 'While it was away') })
    await g.work()
    expect((await g.w.call(editor, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/bring-back`)).status).toBe(200)
    await g.work()
    expect((await g.files(id))['agents/a.yaml']).toBe(agent('a', 'While it was away'))
  })
})
