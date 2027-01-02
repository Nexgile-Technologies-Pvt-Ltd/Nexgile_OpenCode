/** What leaves a box with a push is read out of it object by object. The real program makes the repositories, and says whether we read them as it does. */
import { afterAll, describe, expect, test } from 'bun:test'
import { between, branchProblem, commitBytes, type Diff, diffOf, fits, fitting, idOfObject, isRepositoryOf, linesOf, packOf, readAdvertised, readBatch, readChange, readLines, readPushed, readTree, treeBytes } from '../index.ts'
import { MadeUpRepository } from './made-up-repository.ts'

const made: MadeUpRepository[] = []
const repository = (options?: { bare?: boolean }): MadeUpRepository => (made.push(new MadeUpRepository(options)), made.at(-1)!)
afterAll(() => made.forEach((one) => one.end()))

const readFrom = (one: MadeUpRepository, head: string, known: string[], most?: { commits: number; files: number; bytes: number }) =>
  readChange({ head, isKnown: (id) => known.includes(id), fresh: one.fresh(head, known), objects: one.objects, wayTo: one.wayTo(known), ...(most && { most }) })
const pathsOf = (change: Awaited<ReturnType<typeof readChange>>) => change.commits.map(({ id, message }) => [message.trim(), change.changes.get(id)!.map(({ path, before, after }) => `${before === null ? '+' : after === null ? '-' : '~'} ${path}`).sort()] as const)

/** How the after text comes out of the one of before with these hunks. */
function applied(before: string, { hunks }: Diff): string[] {
  const lines = linesOf(before)
  const out: string[] = []
  let at = 0
  for (const { before: from, lines: own } of hunks) {
    const begins = from === 0 ? at : from - 1
    out.push(...lines.slice(at, begins))
    at = begins
    for (const { is, text } of own) {
      if (is !== 'new') expect(lines[at++]).toBe(text)
      if (is !== 'gone') out.push(text)
    }
  }
  return [...out, ...lines.slice(at)]
}

describe('the difference of two texts', () => {
  test('is as short as the one of the real program, and leads from the one to the other', () => {
    const one = repository()
    let seed = 7
    const random = (most: number) => ((seed = (seed * 48_271) % 2_147_483_647), seed % most)
    for (let round = 0; round < 60; round++) {
      const lines = Array.from({ length: random(60) }, () => `line ${random(12)}`)
      const other = lines.flatMap((text) => (random(6) === 0 ? [] : random(6) === 0 ? [text, `new ${random(9)}`] : random(8) === 0 ? [`other ${random(9)}`] : [text]))
      const [before, after] = [lines, other].map((all) => all.map((text) => `${text}\n`).join('')) as [string, string]
      const diff = diffOf(before, after)
      expect(applied(before, diff)).toEqual(other)
      one.write({ a: before, b: after })
      const [added = '0', removed = '0'] = one.run(['diff', '--no-index', '--minimal', '--numstat', 'a', 'b']).out.toString().split('\t')
      expect([diff.added, diff.removed]).toEqual([Number(added) || 0, Number(removed) || 0])
      // two of them never touch each other: what stands between is in none
      for (const [at, hunk] of diff.hunks.entries()) if (at > 0) expect(hunk.before - diff.hunks[at - 1]!.before).toBeGreaterThan(diff.hunks[at - 1]!.lines.filter(({ is }) => is !== 'new').length)
    }
  })
  test('has three lines around a change, and says what has no line break at its end', () => {
    const before = Array.from({ length: 20 }, (_, at) => `${at + 1}\n`).join('')
    const { hunks, ...counted } = diffOf(before, before.replace('10\n', 'ten\nand more\n').replace(/20\n$/, '20'))
    expect(counted).toEqual({ added: 2, removed: 1, isEndOther: true })
    expect(hunks).toEqual([{ before: 7, after: 7, lines: [...['7', '8', '9'].map((text) => ({ is: 'same' as const, text })), { is: 'gone', text: '10' }, { is: 'new', text: 'ten' }, { is: 'new', text: 'and more' }, ...['11', '12', '13'].map((text) => ({ is: 'same' as const, text }))] }])
    expect(diffOf('', 'a\nb\n')).toEqual({ added: 2, removed: 0, hunks: [{ before: 0, after: 1, lines: [{ is: 'new', text: 'a' }, { is: 'new', text: 'b' }] }] })
    expect(diffOf('a\n', '').hunks).toEqual([{ before: 1, after: 0, lines: [{ is: 'gone', text: 'a' }] }])
    expect(diffOf('same\n', 'same\n').hunks).toEqual([])
  })
  test('of two long texts with nothing in common is there at once', () => {
    const [a, b] = ['a', 'b'].map((sign) => Array.from({ length: 30_000 }, (_, at) => `${sign}${at}\n`).join('')) as [string, string]
    const from = performance.now()
    const { added, removed, isWhole } = diffOf(a, b)
    expect([added, removed, isWhole]).toEqual([30_000, 30_000, true])
    expect(performance.now() - from).toBeLessThan(2_000)
  })
})

describe('names', () => {
  test('of branches are those that the real program takes', () => {
    const one = repository()
    const names = ['agent/lamp-price', 'a', '', '-a', 'a..b', 'a b', 'a/.b', '.a', 'a.lock', 'a/b.lock/c', 'a~1', 'a^', 'a:b', 'a?', 'a*', 'a[', 'a\\b', 'a/', '/a', 'a//b', 'a.', 'a@{1}', 'grün/ä', 'a\u0007b', 'refs/heads/main', '@a', 'a.b']
    for (const name of names) expect([name, branchProblem(name) === null]).toEqual([name, one.run(['check-ref-format', '--branch', name]).code === 0 && one.run(['check-ref-format', `refs/heads/${name}`]).code === 0])
    expect(branchProblem('a'.repeat(201))).toContain('1 to 200')
  })
  test('of files fit a pattern as in a .gitignore, also in other letters', () => {
    const cases: Array<[pattern: string, fits: string[], not: string[]]> = [
      ['*.pem', ['a.pem', 'x/y/a.pem', 'A.PEM'], ['a.pem2', 'pem']],
      ['.env', ['.env', 'apps/.env', '.env/x'], ['.env.example', 'a.env']],
      ['.github/workflows/', ['.github/workflows/ci.yml', '.GitHub/Workflows/a/b.yml'], ['.github/workflows', 'x/.github/workflows/ci.yml', '.github/other.yml']],
      ['/build.gradle', ['build.gradle'], ['app/build.gradle']],
      ['docs/**', ['docs/a', 'docs/a/b'], ['x/docs/a', 'docs2/a']],
      ['**/secret/*.txt', ['secret/a.txt', 'x/y/secret/a.txt'], ['secret/x/a.txt', 'a.txt']],
      ['Jenkinsfile', ['Jenkinsfile', 'ci/Jenkinsfile'], ['Jenkinsfile2']],
      ['a?c', ['abc', 'x/abc'], ['ac', 'a/c']],
      ['price (new)+.json', ['price (new)+.json'], ['price new.json']],
    ]
    for (const [pattern, yes, no] of cases) {
      for (const path of yes) expect([pattern, path, fits(pattern, path)]).toEqual([pattern, path, true])
      for (const path of no) expect([pattern, path, fits(pattern, path)]).toEqual([pattern, path, false])
    }
    expect(fitting(['*.pem', 'infra/'], 'infra/a.tf')).toBe('infra/')
    expect(fitting(['*.pem', 'infra/'], 'src/a.tf')).toBeNull()
  })
  test('of repositories fit a whole name, everything of an owner, or everything', () => {
    expect(['acme/shop', 'Acme/Shop'].map((name) => isRepositoryOf(name, ['acme/shop']))).toEqual([true, true])
    expect(['acme/shop', 'acme/platform/api', 'acme2/shop', 'acme'].map((name) => isRepositoryOf(name, ['acme/*']))).toEqual([true, true, false, false])
    expect(['acme/../globex/shop', 'acme/./shop', 'acme//shop', 'acme/shop?x', 'acme/%2e%2e/shop', 'acme/shop.git'].map((name) => isRepositoryOf(name, ['acme/*', '*']))).toEqual([false, false, false, false, false, false])
    expect([isRepositoryOf('any/thing', ['*']), isRepositoryOf('acme/shop2', ['acme/shop']), isRepositoryOf('acme/shop', [])]).toEqual([true, false, false])
  })
})

describe('a change', () => {
  test('has every new commit with its files, and only the objects that are new', async () => {
    const one = repository()
    const base = one.commit('Begin', { 'price.ts': 'a\nb\n', 'src/deep/lamp.ts': 'lamp\n', 'src/other.ts': 'other\n', old: 'old\n', 'docs/x.md': 'x\n' })
    const first = one.commit('Repair', { 'price.ts': 'a\nc\n', 'src/deep/new.sh': { program: 'echo\n' }, old: null })
    const second = one.commit('More', { 'src/deep/lamp.ts': 'lamps\n', 'src/link': { link: 'other.ts' }, 'docs': null })
    const change = await readFrom(one, second, [base])
    expect(change.rests).toEqual([base])
    expect(pathsOf(change)).toEqual([['Repair', ['+ src/deep/new.sh', '- old', '~ price.ts']], ['More', ['+ src/link', '- docs/x.md', '~ src/deep/lamp.ts']]])
    const wanted = one.git('rev-list', '--objects', '--no-object-names', second, `^${base}`).split('\n').sort()
    expect(change.objects.map(({ id }) => id).sort()).toEqual(wanted)
    expect((await readFrom(one, second, [base, first])).commits.map(({ id }) => id)).toEqual([second])
  })
  test('of a branch that took in the main one holds nothing that others have done there', async () => {
    const one = repository()
    const base = one.commit('Begin', { a: '1\n2\n3\n4\n5\n', '.github/workflows/ci.yml': 'old\n', gone: 'x\n' })
    one.git('switch', '-qc', 'agent/x')
    const mine = one.commit('Mine', { a: 'one\n2\n3\n4\n5\n' })
    one.git('switch', '-q', 'main')
    const main = one.commit('Theirs', { a: '1\n2\n3\n4\nfive\n', '.github/workflows/ci.yml': 'new\n', gone: null, more: 'more\n' })
    one.git('switch', '-q', 'agent/x')
    one.git('merge', '-q', '-m', 'Take in main', 'main')
    const change = await readFrom(one, one.git('rev-parse', 'HEAD'), [base, main])
    expect(pathsOf(change)).toEqual([['Mine', ['~ a']], ['Take in main', ['~ a']]])
    expect(change.rests.sort()).toEqual([base, main].sort())
    expect(mine).toBe(change.commits[0]!.id)
    expect((await between(main, change.commits[1]!.id, one.objects)).map(({ path }) => path)).toEqual(['a'])
  })
  test('begins at an older commit of the server when the box shows the way there, and not on the word of the box', async () => {
    const one = repository()
    const old = one.commit('Old', { a: '1\n' })
    one.commit('Between', { a: '2\n' })
    const main = one.commit('Main', { a: '3\n' })
    one.git('switch', '-qc', 'agent/x', old)
    const mine = one.commit('Mine', { b: 'b\n' })
    const change = await readFrom(one, mine, [main])
    expect([change.rests, pathsOf(change)]).toEqual([[old], [['Mine', ['+ b']]]])
    // a way that does not lead there is none, so that commit is a new one, and it has nothing before it
    const asked = { head: mine, isKnown: (id: string) => id === main, fresh: new Set([mine]), objects: one.objects }
    await expect(readChange({ ...asked, wayTo: () => Promise.resolve([main]) })).rejects.toThrow('nothing in common')
    await expect(readChange({ ...asked, wayTo: () => Promise.resolve([]) })).rejects.toThrow('nothing in common')
  })
  test('is refused when it stands on nothing that the server knows', async () => {
    const one = repository()
    const base = one.commit('Begin', { a: '1\n' })
    one.git('switch', '-q', '--orphan', 'other')
    const alone = one.commit('Alone', { b: 'b\n' })
    await expect(readFrom(one, alone, [base])).rejects.toThrow('nothing in common')
    // of a short copy, the commit before is not there
    const short = repository()
    short.git('fetch', '-q', '--depth=1', `file://${one.dir}`, 'other')
    short.git('switch', '-qc', 'x', 'FETCH_HEAD')
    const head = short.commit('Mine', { c: 'c\n' })
    await expect(readChange({ head, isKnown: () => false, fresh: new Set([head]), objects: (ids) => short.objects(ids.filter((id) => id !== alone)), wayTo: () => Promise.resolve([]) })).rejects.toThrow('rests on a commit')
  })
  test('has an end: too many commits, files or bytes are refused with a word on what to do', async () => {
    const one = repository()
    const base = one.commit('Begin', { a: '1\n' })
    for (let at = 0; at < 5; at++) one.commit(`${at}`, { [`f${at}`]: `${'x'.repeat(1_000)}${at}` })
    const head = one.git('rev-parse', 'HEAD')
    const most = { commits: 5, files: 5, bytes: 100_000 }
    expect((await readFrom(one, head, [base], most)).commits).toHaveLength(5)
    await expect(readFrom(one, head, [base], { ...most, commits: 4 })).rejects.toThrow('more than 4 new commits')
    await expect(readFrom(one, head, [base], { ...most, files: 4 })).rejects.toThrow('more than 4 files')
    await expect(readFrom(one, head, [base], { ...most, bytes: 5_000 })).rejects.toThrow('may go out at a time')
  })
  test('does not take an object that is not what its name says', async () => {
    const one = repository()
    const base = one.commit('Begin', { a: '1\n' })
    const head = one.commit('Mine', { a: '2\n' })
    const blob = one.git('rev-parse', `${head}:a`)
    const other = Buffer.from(`${blob} blob 2\nx\n\n`)
    expect(() => readBatch(other)).toThrow('is not what its name says')
    expect(readBatch(Buffer.from(`${blob} missing\n`)).get(blob)).toBeNull()
    for (const text of ['', 'x', `${blob} blob 99\nx\n`, `${blob} thing 1\nx\n`, 'fatal: not a git repository\n'].slice(1)) expect(() => readBatch(Buffer.from(text))).toThrow('nobody can read')
    const without = { head, isKnown: (id: string) => id === base, fresh: new Set([head]), wayTo: () => Promise.resolve([]) }
    await expect(readChange({ ...without, objects: (ids) => one.objects(ids.filter((id) => id !== blob)) })).rejects.toThrow('The content of a file is missing')
  })
  test('names a file that only has another name once', async () => {
    const one = repository()
    const before = one.commit('Begin', { 'src/a.ts': 'the same\n', b: 'b\n', c: 'c\n' })
    const after = one.commit('Move', { 'src/a.ts': null, 'lib/a.ts': 'the same\n', b: null, c: 'd\n' })
    expect((await between(before, after, one.objects)).map(({ path, from, before: was, after: is }) => [path, from ?? null, was !== null, is !== null])).toEqual([['b', null, true, false], ['c', null, true, true], ['lib/a.ts', 'src/a.ts', true, true]])
  })
})

describe('what no server should get', () => {
  const id = '1'.repeat(40)
  const raw = (...entries: Array<[mode: string, name: string | Uint8Array]>) => Buffer.concat(entries.flatMap(([mode, name]) => [Buffer.from(`${mode} `), Buffer.from(name as string), Buffer.from([0]), Buffer.from(id, 'hex')]))
  test.each([['.git'], ['.GIT'], ['.g\u200cit'], ['git~1'], ['.git.'], ['.git::$INDEX_ALLOCATION'], ['..'], ['.'], ['a/b']])('a file that is called %j', (name) => {
    expect(() => readTree(raw(['100644', name]))).toThrow(/called|no file can have/)
  })
  test('a name twice, a name that is no text, and a kind that Git does not know', () => {
    expect(() => readTree(raw(['100644', 'a'], ['40000', 'a']))).toThrow('twice')
    expect(() => readTree(raw(['100644', Uint8Array.from([0x61, 0xff])]))).toThrow('UTF-8')
    expect(() => readTree(raw(['010644', 'a']))).toThrow('neither')
    expect(() => readTree(raw(['100644', 'a']).subarray(0, 12))).toThrow('cannot be read')
    expect(readTree(raw(['100644', '.gitignore'], ['40000', '.github'], ['160000', 'lib'])).map(({ name, is }) => [name, is])).toEqual([['.gitignore', 'file'], ['.github', 'folder'], ['lib', 'other']])
  })
})

describe('what we make', () => {
  test('the real program takes: a commit with its folders in a pack', () => {
    const at = new Date('2027-01-04T08:00:00Z')
    const who = { name: 'Repair clerk', email: 'agent@runtime.invalid', at }
    const blob = Buffer.from('größe\n')
    const long = Buffer.alloc(70_000, 'long line\n')
    const [a, b] = [idOfObject('blob', blob), idOfObject('blob', long)]
    const inner = treeBytes([{ name: 'long.txt', is: 'file', id: b }])
    const tree = treeBytes([{ name: 'src', is: 'folder', id: idOfObject('tree', inner) }, { name: 'src.txt', is: 'program', id: a }, { name: 'a', is: 'file', id: a }])
    const commit = commitBytes({ tree: idOfObject('tree', tree), parents: [], author: who, committer: who, message: 'Begin\n' })
    const one = repository({ bare: true })
    const { code, err } = one.run(['index-pack', '--stdin', '--strict'], packOf([{ kind: 'commit', content: commit }, { kind: 'tree', content: tree }, { kind: 'tree', content: inner }, { kind: 'blob', content: blob }, { kind: 'blob', content: long }]))
    expect([code, err]).toEqual([0, ''])
    const id = idOfObject('commit', commit)
    expect(one.git('ls-tree', '-r', '--name-only', id).split('\n')).toEqual(['a', 'src.txt', 'src/long.txt'])
    // Git 2.45 and later say "Z" for UTC
    expect(one.git('show', '-s', '--format=%an %ae %cI %s', id).replace('+00:00', 'Z')).toBe('Repair clerk agent@runtime.invalid 2027-01-04T08:00:00Z Begin')
    expect(one.run(['fsck', '--strict']).code).toBe(0)
  })
})

describe('the lines of a server', () => {
  const said = (...lines: Array<string | null>) => Buffer.concat(lines.map((one) => (one === null ? Buffer.from('0000') : Buffer.from(`${(Buffer.byteLength(one) + 4).toString(16).padStart(4, '0')}${one}`))))
  const [a, b] = ['a', 'b'].map((sign) => sign.repeat(40)) as [string, string]
  test('say which branches there are, and where it begins', () => {
    const body = said('# service=git-upload-pack\n', null, `${a} HEAD\0multi_ack symref=HEAD:refs/heads/trunk object-format=sha1\n`, `${a} refs/heads/trunk\n`, `${b} refs/heads/größe\n`, null)
    expect(readAdvertised(body, 'git-upload-pack')).toEqual({ refs: new Map([['HEAD', a], ['refs/heads/trunk', a], ['refs/heads/größe', b]]), can: ['multi_ack', 'symref=HEAD:refs/heads/trunk', 'object-format=sha1'], mainBranch: 'trunk' })
    const empty = said('# service=git-receive-pack\n', null, `${'0'.repeat(40)} capabilities^{}\0report-status\n`, null)
    expect(readAdvertised(empty, 'git-receive-pack')).toEqual({ refs: new Map(), can: ['report-status'], mainBranch: null })
    expect(() => readAdvertised(Buffer.from('<!DOCTYPE html>'), 'git-upload-pack')).toThrow('not what a Git server says')
    expect(() => readAdvertised(said('# service=git-upload-pack\n', null, `${'a'.repeat(64)} HEAD\0x\n`), 'git-upload-pack')).toThrow('SHA-256')
  })
  test('say what became of a push, with and without words beside it', () => {
    const ref = 'refs/heads/agent/x'
    expect(readPushed(said('unpack ok\n', `ok ${ref}\n`, null), ref)).toEqual({ kind: 'done' })
    expect(readPushed(said('unpack ok\n', `ng ${ref} pre-receive hook declined\n`, null), ref)).toEqual({ kind: 'refused', why: 'pre-receive hook declined' })
    expect(readPushed(said('unpack index-pack abnormal exit\n', `ng ${ref} unpacker error\n`, null), ref)).toEqual({ kind: 'refused', why: 'index-pack abnormal exit' })
    const inner = said('unpack ok\n', `ng ${ref} protected branch hook declined\n`, null).toString()
    expect(readPushed(said(`\u0002error: GH006: Protected branch update failed.\n`, `\u0001${inner}`, null), ref)).toEqual({ kind: 'refused', why: 'protected branch hook declined. error: GH006: Protected branch update failed.' })
    expect(readPushed(said(`\u0001${said('unpack ok\n', `ok ${ref}\n`, null).toString()}`, null), ref)).toEqual({ kind: 'done' })
    expect(readPushed(said('unpack ok\n', null), ref)).toBeNull()
    expect(readPushed(new Uint8Array(0), ref)).toBeNull()
  })
  test('are read as far as they are there', () => {
    const whole = said('one', null, 'two')
    expect(readLines(whole.subarray(0, whole.length - 1))).toEqual({ lines: [Buffer.from('one'), null], read: 11 })
    expect(() => readLines(Buffer.from('0003'))).toThrow()
  })
})
