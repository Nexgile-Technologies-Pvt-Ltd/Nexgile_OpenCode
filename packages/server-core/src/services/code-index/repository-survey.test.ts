/**
 * SCN-2: what a repository holds, against real Git repositories: the newest commit and an exact one, what changed since an older one, also when the branch was
 * written anew, and that nothing of the checkout is left.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { checkReadCodeRequest, READ_CODE_LIMITS } from '@nexgile/shared/security-scan/survey'
import { AGENT_JOB_CHECKOUT_FOLDER, codeOf, prepareAgentJobCheckout, removeAgentJobCheckout, spawnCodeIndexGit, surveyOf, type AgentJobCheckoutDeps, type CodeIndexGit } from './index'

setDefaultTimeout(30_000)
let tmp: string
beforeAll(() => { tmp = mkdtempSync(join(tmpdir(), 'nx-survey-')) })
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

function git(cwd: string, ...args: string[]): string {
  const run = Bun.spawnSync(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'init.defaultBranch=main', ...args], { cwd, stderr: 'pipe' })
  if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString()}`)
  return run.stdout.toString().trim()
}

let n = 0
function world() {
  const base = join(tmp, `w${++n}`)
  const [remote, work, root] = [join(base, 'remote.git'), join(base, 'work'), join(base, 'workspace')]
  const clone = join(root, 'acme', 'shop')
  mkdirSync(base, { recursive: true })
  git(base, 'init', '--bare', '-q', '-b', 'main', remote)
  git(remote, 'config', 'uploadpack.allowAnySHA1InWant', 'true')
  git(base, 'clone', '-q', remote, work)
  const write = (path: string, text: string | Uint8Array) => {
    mkdirSync(dirname(join(work, path)), { recursive: true })
    writeFileSync(join(work, path), text)
  }
  const push = (message: string, ...how: string[]) => {
    git(work, 'add', '-A')
    git(work, 'commit', '-q', '--allow-empty', '-m', message, ...how)
    git(work, 'push', '-q', '-f', 'origin', 'HEAD:refs/heads/main')
    return git(work, 'rev-parse', 'HEAD')
  }
  write('src/orders.ts', "import { find } from './store'\napp.get('/orders/:id', (c) => find(c.req.param('id')))\n")
  write('src/store.ts', 'export const find = (id: string) => db.query(`select * from orders where id = ${id}`)\n')
  write('src/words.ts', "export const hello = 'hello'\n")
  write('old/a.php', '<?php echo $_GET["a"];\n')
  write('.nexgileignore', 'old/\n')
  write('logo.ts', new Uint8Array([0, 1, 2]))
  symlinkSync('/etc/passwd', join(work, 'link.ts'))
  const first = push('first')
  mkdirSync(dirname(clone), { recursive: true })
  git(base, 'clone', '-q', remote, clone)
  const calls: string[][] = []
  const inner = spawnCodeIndexGit()
  const counting: CodeIndexGit = (args, options) => (calls.push([...args]), inner(args, options))
  const deps: AgentJobCheckoutDeps = { workspaceRoot: root, repositories: () => [{ path: clone }], git: counting }
  const ask = (more: { ref?: string; commit?: string; since?: string } = {}) => surveyOf(deps, { jobId: `job-${++n}`, repositoryPath: clone, ref: 'refs/heads/main', ...more })
  return { write, push, first, clone, root, deps, calls, ask, work }
}

describe('what a repository holds', () => {
  it('reads the newest commit, not a link, and leaves nothing behind', async () => {
    const w = world()
    w.write('src/pay.ts', "app.post('/pay', pay)\n")
    const commit = w.push('second')
    const answer = await w.ask()
    if (answer.state !== 'done') throw new Error(JSON.stringify(answer))
    expect(answer.survey).toMatchObject({ commit, code: { files: 4 }, since: null, leftOut: [{ why: 'ignored', files: 1, examples: ['old/a.php'] }, { why: 'not_read', files: 1, examples: ['logo.ts'] }] })
    expect(answer.survey.files.map((f) => f.path).sort()).toEqual(['src/orders.ts', 'src/pay.ts', 'src/store.ts'])
    expect(JSON.stringify(answer)).not.toContain('link.ts')
    expect(readdirSync(join(w.root, AGENT_JOB_CHECKOUT_FOLDER))).toEqual([])
    expect(git(w.clone, 'for-each-ref', 'refs/nexgile')).toBe('')
  })

  it('reads an exact commit, without a word to the Git host when it is there', async () => {
    const w = world()
    w.push('second')
    const answer = await w.ask({ commit: w.first })
    expect(answer).toMatchObject({ state: 'done', survey: { commit: w.first } })
    expect(w.calls.some((args) => args.includes('fetch'))).toBe(false)
  })

  it('says what changed since then, and what uses it', async () => {
    const w = world()
    w.write('src/store.ts', 'export const find = (id: string) => db.query("select * from orders where id = $1", [id])\n')
    rmSync(join(w.work, 'src/words.ts'))
    const second = w.push('second')
    expect(await w.ask({ since: w.first })).toMatchObject({ survey: { commit: second, since: { commit: w.first, changed: ['src/store.ts'], gone: ['src/words.ts'], users: ['src/orders.ts'], isAll: true } } })
    expect(await w.ask({ since: second })).toMatchObject({ survey: { since: { changed: [], gone: [], users: [] } } })
  })

  it('a branch that was written anew: the older commit is fetched by itself, and one that is nowhere is said', async () => {
    const w = world()
    const lost = (w.write('src/words.ts', 'eval(x)\n'), w.push('to be lost'))
    git(w.work, 'reset', '-q', '--hard', w.first)
    w.write('src/words.ts', 'eval(y)\n')
    w.push('anew')
    expect(await w.ask({ since: lost })).toMatchObject({ survey: { since: { commit: lost, changed: ['src/words.ts'] } } })
    expect(await w.ask({ commit: lost })).toMatchObject({ state: 'done', survey: { commit: lost } })
    expect(await w.ask({ since: 'f'.repeat(40) })).toMatchObject({ state: 'done', survey: { since: null } })
    expect(await w.ask({ commit: 'f'.repeat(40) })).toEqual({ state: 'failed', error: 'ref_not_found' })
    expect(await w.ask({ ref: 'refs/heads/none' })).toEqual({ state: 'failed', error: 'ref_not_found' })
    expect(await w.ask({ ref: '--upload-pack=evil' })).toEqual({ state: 'failed', error: 'ref_not_found' })
  })

  it('an agent job reads the exact commit too, and a wrong one is refused before Git is asked', async () => {
    const w = world()
    w.push('second')
    const made = await prepareAgentJobCheckout(w.deps, 'job-x', { repositoryPath: w.clone, ref: 'refs/heads/main', commit: w.first })
    expect(made).toMatchObject({ ok: true, commit: w.first })
    await removeAgentJobCheckout(w.deps, 'job-x', w.clone)
    expect(existsSync(join(w.root, AGENT_JOB_CHECKOUT_FOLDER, 'job-x'))).toBe(false)
    w.calls.length = 0
    for (const commit of ['main', '-x', w.first.slice(0, 12)]) expect(await prepareAgentJobCheckout(w.deps, 'job-y', { repositoryPath: w.clone, ref: 'refs/heads/main', commit })).toMatchObject({ ok: false, error: 'ref_not_found', detail: 'invalid_commit' })
    expect(w.calls).toEqual([])
  })
})

describe('files of a commit', () => {
  const read = (w: ReturnType<typeof world>, commit: string, ...paths: string[]) => codeOf(w.deps, { repositoryPath: w.clone, ref: 'refs/heads/main', commit, paths }, `read-${++n}`)

  it('are as they were at that commit, whatever the clone has checked out', async () => {
    const w = world()
    w.write('src/orders.ts', 'other\n')
    const second = w.push('second')
    expect(await read(w, w.first, 'src/words.ts', 'src/away.ts', 'logo.ts', 'link.ts')).toEqual({
      state: 'done',
      files: [{ path: 'src/words.ts', text: "export const hello = 'hello'\n" }, { path: 'src/away.ts', why: 'absent' }, { path: 'logo.ts', why: 'no_text' }, { path: 'link.ts', text: expect.stringMatching(/^([A-Z]:)?\/etc\/passwd$/) }],
    })
    // a commit that the clone does not have yet is fetched, once
    expect(w.calls.filter((args) => args.includes('fetch'))).toHaveLength(0)
    expect(await read(w, second, 'src/orders.ts')).toEqual({ state: 'done', files: [{ path: 'src/orders.ts', text: 'other\n' }] })
    await read(w, second, 'src/words.ts')
    expect(w.calls.filter((args) => args.includes('fetch'))).toHaveLength(1)
    expect(git(w.clone, 'for-each-ref', 'refs/nexgile')).toBe('')
  })
  it('give no more than fits, and name what does not', async () => {
    const w = world()
    w.write('big.ts', 'x'.repeat(READ_CODE_LIMITS.fileBytes + 1))
    for (let i = 0; i < 5; i++) w.write(`part${i}.ts`, 'y'.repeat(900_000))
    const commit = w.push('large')
    const answer = await read(w, commit, 'big.ts', ...Array.from({ length: 5 }, (_, i) => `part${i}.ts`))
    if (answer.state !== 'done') throw new Error(answer.error)
    expect(answer.files.map((f) => ('text' in f ? f.text.length : f.why))).toEqual(['no_text', 900_000, 900_000, 900_000, 900_000, 'no_room'])
    expect(await read(w, 'e'.repeat(40), 'a.ts')).toEqual({ state: 'failed', error: 'ref_not_found' })
    expect(await codeOf(w.deps, { repositoryPath: '/etc', ref: 'refs/heads/main', commit, paths: ['passwd'] }, 'r')).toEqual({ state: 'failed', error: 'ref_not_found' })
    // a path is one of the commit and nothing else
    expect(await read(w, commit, '../remote.git/config', '-h', 'src')).toEqual({ state: 'done', files: [{ path: '../remote.git/config', why: 'absent' }, { path: '-h', why: 'absent' }, { path: 'src', why: 'absent' }] })
  })
})

it('a request for files names one commit and at most sixty paths', () => {
  const good = { repositoryPath: '/r', ref: 'refs/heads/main', commit: 'a'.repeat(40), paths: ['a.ts', 'a.ts'] }
  expect(checkReadCodeRequest(good)).toEqual({ ...good, paths: ['a.ts'] })
  for (const bad of [null, [], { ...good, commit: undefined }, { ...good, commit: 'main' }, { ...good, paths: [] }, { ...good, paths: 'a' }, { ...good, paths: Array.from({ length: 61 }, (_, i) => `${i}`) }, { ...good, paths: ['a\0'] }, { ...good, since: 'b'.repeat(40) }, { ...good, more: 1 }]) {
    expect(() => checkReadCodeRequest(bad)).toThrow(TypeError)
  }
})
