/** Branches and commits at the made-up GitHub, and the guard: an agent writes only where the area lets it, whatever it is told. (docs/agents/work-systems.md#github) */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { AtGithub, filesOf, SHOP } from './github-world.ts'

const hub = new AtGithub()
const BRANCH = 'agent/price'
const WHERE = { repo: SHOP, branch: BRANCH }
const commit = (files: JsonObject[], more: JsonObject = {}): JsonObject => ({ ...WHERE, message: 'A repair', files, ...more })
const make = () => hub.do('branch', { branch: BRANCH }) as Promise<{ commit: string }>
/** What a branch has now. */
const last = async (branch = BRANCH): Promise<any> => (await hub.done<any[]>('list-commits', { repo: SHOP, branch }))[0]

describe('a branch', () => {
  test('is made at the last commit of the main one, or where somebody says, and stands in the list', async () => {
    const made = await hub.done('make-branch', WHERE)
    const all = await hub.done<any[]>('list-branches', { repo: SHOP })
    expect(all.map(({ branch, isMain, mayWrite }) => [branch, isMain, mayWrite])).toEqual([[BRANCH, false, true], ['main', true, false], ['round', false, false]])
    expect(made).toEqual({ ...WHERE, commit: all[1].commit, link: 'https://github.com/acme/shop/tree/agent/price' })
    await hub.do('tag', { tag: 'v1.0', branch: 'round' })
    for (const from of ['round', 'v1.0', all[2].commit, String(all[2].commit).slice(0, 10)]) expect(await hub.done('make-branch', { repo: SHOP, branch: `agent/from ${from}`.replace(' ', '-'), from })).toMatchObject({ commit: all[2].commit })
    await hub.refused('make-branch', { repo: SHOP, branch: 'agent/x', from: 'nowhere' }, /no branch, tag or commit "nowhere"/)
  })
  test('that is there already is told with its last commit, and stays', async () => {
    const { commit: there } = await make()
    await hub.refused('make-branch', WHERE, new RegExp(`already.*${there}`))
    // the folder of a branch cannot be a branch
    await hub.refused('make-branch', { repo: SHOP, branch: `${BRANCH}/more` }, /Reference update failed/, 'server_refused')
  })
  test('in an empty, an archived and an unknown repository is refused with the reason', async () => {
    await hub.refused('make-branch', { ...WHERE, repo: 'mia/notes' }, /is empty/)
    await hub.do('repository', { repository: SHOP, archived: true })
    await hub.refused('make-branch', WHERE, /is archived/)
    await hub.refused('make-branch', { ...WHERE, repo: 'acme/payroll' }, /./, 'not_found')
    await hub.refused('make-branch', { ...WHERE, repo: 'acme' }, /name of a repository/)
  })
  test('is deleted only when this account has made it and no open pull request needs it, and can be made again', async () => {
    const { commit: there } = await make()
    await hub.do('file', { path: 'a.md', text: 'x', branch: BRANCH })
    await hub.refused('delete-own-branch', { ...WHERE, lastCommit: there }, /Somebody has written to "agent\/price"/, 'version_changed')
    const { pull } = await hub.do('pull', { title: 'Prices', from: BRANCH }) as { pull: string }
    await hub.refused('delete-own-branch', WHERE, new RegExp(`Pull request #${pull.split('#')[1]} is open`))
    await hub.do('merge', { pull })
    const { from } = await hub.done('delete-own-branch', WHERE)
    expect(await hub.done('make-branch', { ...WHERE, from })).toMatchObject({ commit: from })
    await hub.refused('delete-own-branch', { repo: SHOP, branch: 'agent/nothing' }, /has no branch "agent\/nothing"/)

    await hub.do('branch', { branch: 'agent/of-mia', person: 'mia' })
    await hub.refused('delete-own-branch', { repo: SHOP, branch: 'agent/of-mia' }, /"mia" has made the branch/, 'not_allowed')
  })
  test('whose answer was lost is found again, and nothing is made or deleted twice', async () => {
    expect(await hub.lost('make-branch', WHERE, 'POST')).toMatchObject({ kind: 'found', times: 1, output: { branch: BRANCH } })
    expect(await hub.lost('delete-own-branch', WHERE, 'DELETE')).toMatchObject({ kind: 'found', output: { from: expect.stringMatching(/^[0-9a-f]{40}$/) } })
    expect(Object.keys(hub.state().branches[SHOP])).toEqual(['main', 'round'])
    // somebody else has made one with this name, at another commit
    await hub.apps.fault({ fault: 'error_500', service: 'github', method: 'POST', path: '/git/refs' })
    const call = hub.call('make-branch', WHERE)
    expect((await hub.connector.write(call)).kind).toBe('not_known')
    await hub.do('branch', { branch: BRANCH, from: 'round', person: 'mia' })
    expect(await hub.connector.findWrite!(call)).toMatchObject({ kind: 'not_found' })
  })
  test('of a repository with a new name is found under the old one, and the answer says the new one', async () => {
    await hub.do('repository', { repository: SHOP, name: 'store' })
    const outcome = await hub.answered('make-branch', WHERE)
    expect(outcome.output).toMatchObject({ repo: 'acme/store', branch: BRANCH })
    expect(outcome.notes).toContainEqual(expect.stringContaining('"acme/shop" is called "acme/store" now'))
    expect(await hub.done('make-commit', commit([{ path: 'a.md', text: 'x' }]))).toMatchObject({ repo: 'acme/store' })
    expect(await hub.done('write-file', { ...WHERE, path: 'b.md', text: 'x', message: 'x' })).toMatchObject({ isNew: true })
  })
})

describe('a commit', () => {
  test('with several files stands there at once, and the rest of the branch stays', async () => {
    const { commit: before } = await make()
    const made = await hub.done('make-commit', commit([{ path: '/src/checkout.ts', text: 'export const total = 1\n' }, { path: 'docs/new/deep/größe & preis.md', text: 'Eins\r\nZwei\r\n' }, { path: 'docs/prices.csv', gone: true }], { message: 'Three at once\n\nSee #2.', lastCommit: before }))
    expect(made).toMatchObject({ ...WHERE, before, files: 3, link: expect.stringContaining('/commit/') })
    const seen = await hub.done('read-commit', { repo: SHOP, commit: made.commit })
    expect(seen).toMatchObject({ message: 'Three at once\n\nSee #2.', by: 'eddie', before: [before] })
    expect(seen.files.map(({ path, change }: any) => [path, change])).toEqual([['docs/new/deep/größe & preis.md', 'added'], ['docs/prices.csv', 'removed'], ['src/checkout.ts', 'changed']])
    expect(await hub.file('docs/new/deep/größe & preis.md', BRANCH)).toBe('Eins\r\nZwei\r\n')
    expect(await hub.file('README.md', BRANCH)).toStartWith('# Shop')
    // the main branch is as it was
    expect(await hub.file('src/checkout.ts', 'main')).toContain('reduce')
    expect(hub.state().branches[SHOP].main).toBe(before)
  })
  test('takes at most 55 requests for 50 files of any kind, and four when they are texts', async () => {
    await make()
    const count = async (files: JsonObject[], bytes: Record<string, Uint8Array> = {}) => {
      hub.asked()
      await hub.done('make-commit', commit(files), filesOf(bytes))
      return hub.asked().length
    }
    const fifty = Array.from({ length: 50 }, (_, n) => n)
    expect(await count(fifty.map((n) => ({ path: `texts/${n % 7}/${n}.md`, text: `# ${n}\n` })))).toBe(4)
    const pictures = Object.fromEntries(fifty.map((n) => [`p${n}`, Uint8Array.from([0x89, 0, n, 255])]))
    expect(await count(fifty.map((n) => ({ path: `pictures/${n}.png`, file: `p${n}` })), pictures)).toBeLessThanOrEqual(55)
    // what stands there like this already is not sent again
    expect(await count([...fifty.map((n) => ({ path: `pictures/${n}.png`, file: `p${n}` })), { path: 'one more.md', text: 'x' }], pictures)).toBe(4)
  })
  test('takes a file of 5 MB, one that is no text, and an empty one', async () => {
    const [large, bytes] = ['x'.repeat(5_000_000), Uint8Array.from({ length: 70_000 }, (_, at) => (at * 7) % 256)]
    await make()
    await hub.done('make-commit', commit([{ path: 'large.txt', file: 'large' }, { path: 'a.bin', file: 'bytes' }, { path: 'empty.txt', text: '' }]), filesOf({ large: new TextEncoder().encode(large), bytes }))
    const read = async (path: string) => (await hub.answered('read-file', { repo: SHOP, path, branch: BRANCH })) as unknown as { files: Array<{ bytes: Uint8Array }> }
    expect((await read('large.txt')).files[0]!.bytes.length).toBe(5_000_000)
    expect(Buffer.compare((await read('a.bin')).files[0]!.bytes, bytes)).toBe(0)
    expect(await hub.file('empty.txt', BRANCH)).toBe('')
  })
  test('that rests on another state is refused, and what somebody has written meanwhile stays', async () => {
    const { commit: before } = await make()
    await hub.do('file', { path: 'README.md', text: 'Theirs', branch: BRANCH, person: 'mia' })
    await hub.refused('make-commit', commit([{ path: 'README.md', text: 'Ours' }], { lastCommit: before }), /Somebody has written to "agent\/price"/, 'version_changed')
    // in the moment between our look and our call
    let isDone = false
    await hub.between(async ({ method, path }) => {
      if (method === 'PATCH' && path.includes('/git/refs/') && !isDone) {
        isDone = true
        await hub.do('file', { path: 'README.md', text: 'Theirs again', branch: BRANCH, person: 'mia' })
      }
      return null
    }, async () => {
      expect(await hub.tried('make-commit', commit([{ path: 'README.md', text: 'Ours' }]))).toMatchObject({ kind: 'refused', code: 'version_changed' })
    })
    expect(await hub.file('README.md', BRANCH)).toBe('Theirs again')
    // once more, it goes
    await hub.done('make-commit', commit([{ path: 'README.md', text: 'Ours' }]))
    expect(await hub.file('README.md', BRANCH)).toBe('Ours')
  })
  test('of a branch that a person has deleted in the middle is refused, and makes none', async () => {
    await make()
    await hub.between(async ({ method, path }) => {
      if (method === 'PATCH' && path.includes('/git/refs/')) await hub.do('branch', { branch: BRANCH, gone: true, person: 'mia' })
      return null
    }, async () => {
      expect(await hub.tried('make-commit', commit([{ path: 'README.md', text: 'Ours' }]))).toMatchObject({ kind: 'refused', message: expect.stringContaining('Reference does not exist') })
    })
    expect(Object.keys(hub.state().branches[SHOP])).toEqual(['main', 'round'])
    await hub.refused('make-commit', commit([{ path: 'README.md', text: 'x' }]), /has no branch "agent\/price"/)
  })
  test('whose answer was lost is there once, also when somebody has gone on from it', async () => {
    await make()
    expect(await hub.lost('make-commit', commit([{ path: 'a.md', text: 'One' }]), 'PATCH')).toMatchObject({ kind: 'found', times: 1, output: { files: 1, commit: (await last()).commit } })
    await hub.apps.fault({ fault: 'lost_answer', service: 'github', method: 'PATCH', path: '/repos/' })
    const call = hub.call('make-commit', commit([{ path: 'a.md', text: 'Two' }]))
    expect((await hub.connector.write(call)).kind).toBe('not_known')
    await hub.do('file', { path: 'b.md', text: 'Theirs', branch: BRANCH, person: 'mia' })
    expect(await hub.connector.findWrite!(call)).toMatchObject({ kind: 'found', times: 1 })
    // one that never arrived is not there
    await hub.apps.fault({ fault: 'error_500', service: 'github', method: 'PATCH', path: '/repos/' })
    const another = hub.call('make-commit', commit([{ path: 'a.md', text: 'Three' }]))
    expect((await hub.connector.write(another)).kind).toBe('not_known')
    expect(await hub.connector.findWrite!(another)).toMatchObject({ kind: 'not_found' })
    expect((await hub.done<any[]>('list-commits', { repo: SHOP, branch: BRANCH, path: 'a.md' })).length).toBe(2)
  })
  test('that GitHub stops in the middle, because there were too many, goes on from where it was', async () => {
    await make()
    const bytes = Object.fromEntries(Array.from({ length: 95 }, (_, n) => [`p${n}`, Uint8Array.from([0, n, 7])]))
    const call = hub.call('make-commit', commit(Object.keys(bytes).map((file) => ({ path: `pictures/${file}`, file }))), { ...filesOf(bytes), timeoutMs: 4_000 })
    hub.asked()
    expect(await hub.connector.write(call)).toMatchObject({ code: 'too_many_calls' })
    hub.later(60_000)
    hub.asked()
    expect((await hub.connector.write(call)).kind).toBe('done')
    expect(hub.asked().filter((one) => one.includes('/git/blobs')).length).toBeLessThan(30)
    expect((await hub.done('read-commit', { repo: SHOP, commit: BRANCH })).files.length).toBe(95)
  })
  test('that cannot be is refused before anything is made', async () => {
    await make()
    for (const [files, words] of [
      [[{ path: 'docs', text: 'x' }], /"docs" is a folder/], [[{ path: 'README.md/a.md', text: 'x' }], /"README.md" is a file .* not a folder/], [[{ path: 'nothing.md', gone: true }], /no file "nothing.md"/],
      [[{ path: 'a.md', text: 'x' }, { path: '/a.md', text: 'y' }], /names "a.md" twice/], [[{ path: 'a', text: 'x' }, { path: 'a/b', text: 'y' }], /"a" as a file, and as the folder/], [[{ path: 'a.md', text: 'x', gone: true }], /one of the two/],
      [[{ path: 'a.md' }], /one of the two/], [[{ path: '../a.md', text: 'x' }], /the way to a file/], [[{ path: 'docs/../../x', text: 'x' }], /the way to a file/],
    ] as Array<[JsonObject[], RegExp]>) await hub.refused('make-commit', commit(files), words)
    const same = await hub.file('README.md', BRANCH)
    await hub.refused('make-commit', commit([{ path: 'README.md', text: same! }]), /nothing to write/)
    await hub.refused('make-commit', commit([{ path: 'a.md', text: 'x' }], { lastCommit: 'abc' }), /40 signs/)
  })
  test('over a link, another repository or a program', async () => {
    await hub.do('place', { path: 'docs/shown.csv', what: 'link', to: 'prices.csv' })
    await hub.do('place', { path: 'vendor/theme', what: 'repository' })
    await hub.do('place', { path: 'src/index.ts', what: 'program' })
    await make()
    await hub.refused('make-commit', commit([{ path: 'docs/shown.csv', text: 'x' }]), /is a link/)
    await hub.refused('make-commit', commit([{ path: 'docs/shown.csv/a', text: 'x' }]), /is a link .* not a folder/)
    await hub.refused('make-commit', commit([{ path: 'vendor/theme', gone: true }]), /another repository/)
    await hub.refused('make-commit', commit([{ path: 'vendor/theme/a.md', text: 'x' }]), /another repository/)
    await hub.done('make-commit', commit([{ path: 'src/index.ts', text: 'run()\n' }, { path: 'docs/shown.csv', gone: true }]))
    const { tree } = await (await hub.direct(`/repos/${SHOP}/git/trees/${encodeURIComponent(BRANCH)}?recursive=1`)).json() as { tree: Array<{ path: string; mode: string }> }
    expect(tree.find(({ path }) => path === 'src/index.ts')?.mode).toBe('100755')
    expect(await hub.file('docs/shown.csv', BRANCH)).toBeNull()
  })
})

describe('a key in a file', () => {
  // made up, and put together here so that nobody takes it for a real one
  const key = ['ghp', '_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('')
  test('stops the commit and the single file, and the answer says in which line, and not the key', async () => {
    await make()
    const text = `const a = 1\nconst token = '${key}'\n`
    for (const [action, input] of [['make-commit', commit([{ path: 'ok.md', text: 'x' }, { path: 'src/config.ts', text }])], ['write-file', { ...WHERE, path: 'src/config.ts', text, message: 'x' }]] as Array<[string, JsonObject]>) {
      await hub.refused(action, input, /line 2 of "src\/config.ts"/)
      const outcome = await hub.tried(action, input)
      expect(JSON.stringify(outcome)).not.toContain(key.slice(4, 20))
    }
    // also in a file that is no text, and in one of the case
    await hub.refused('make-commit', commit([{ path: 'a.bin', file: 'a' }]), /In "a.bin" stands a key/, 'bad_input', filesOf({ a: new TextEncoder().encode(`\0\0${key}\0`) }))
    await hub.refused('make-commit', commit([{ path: 'a.txt', file: 'a' }]), /line 1 of "a.txt"/, 'bad_input', filesOf({ a: new TextEncoder().encode(key) }))
    expect(hub.asked().some((one) => one.includes('/git/'))).toBeFalse()
  })
})

describe('reading', () => {
  test('commits come the newest first, of a branch, a file, a person and a time', async () => {
    const all = await hub.done<any[]>('list-commits', { repo: SHOP, branch: 'round' })
    expect(all.map(({ by }) => by)).toEqual(['eddie', 'mia', 'olivia'])
    expect(all[0]).toMatchObject({ message: 'Round the total', at: expect.stringMatching(/Z$/) })
    expect((await hub.done<any[]>('list-commits', { repo: SHOP, branch: 'round', path: 'docs' })).map(({ by }) => by)).toEqual(['mia', 'olivia'])
    expect((await hub.done<any[]>('list-commits', { repo: SHOP, author: '@Mia' })).length).toBe(1)
    expect(await hub.done<any[]>('list-commits', { repo: SHOP, from: '2027-03-30T00:00:00Z' })).toEqual([])
    await hub.refused('list-commits', { repo: SHOP, branch: 'nothing' }, /./, 'not_found')
  })
  test('two branches are compared from where both were the same', async () => {
    await hub.do('file', { path: 'NEWS.md', text: 'x' })
    const between = await hub.done('compare', { repo: SHOP, from: 'main', to: 'round' })
    expect(between).toMatchObject({ isSame: false, ahead: 1, behind: 1 })
    expect(between.commits.map(({ message }: any) => message)).toEqual(['Round the total'])
    expect(between.files.map(({ path }: any) => path)).toEqual(['src/checkout.test.ts', 'src/checkout.ts'])
    expect(await hub.done('compare', { repo: SHOP, from: 'main', to: 'main' })).toMatchObject({ isSame: true, ahead: 0, behind: 0, commits: [], files: [] })
    await hub.refused('compare', { repo: SHOP, from: 'main', to: 'nothing' }, /./, 'not_found')
  })
  test('a list goes on over many pages, and says that there are more', async () => {
    for (let n = 0; n < 130; n++) await hub.do('branch', { branch: `agent/many-${String(n).padStart(3, '0')}` })
    expect((await hub.done<any[]>('list-branches', { repo: SHOP })).length).toBe(132)
    const some = await hub.answered('list-branches', { repo: SHOP, words: 'MANY 1' }, { limit: 20 })
    expect([(some.output as any[]).length, some.more]).toEqual([20, true])
  })
})
