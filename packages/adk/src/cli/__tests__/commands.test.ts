import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { unpackPackage } from '@nexgile/agent-spec/release'
import { TEMPLATE_IDS, TEMPLATES } from '@nexgile/agent-spec/templates'
import { COMMANDS } from '../commands/index.ts'
import { ONE_FILE } from '../../../scripts/build.ts'
import { buildCli, type TestCli } from './cli.ts'
import { broken, refund } from './exit-codes.ts'

// each command starts a program of its own, and some tests need several, which takes seconds on a busy machine
setDefaultTimeout(60_000)

/** Links, rights and signals are other things on Windows. */
const onUnix = test.skipIf(process.platform === 'win32')

let cli: TestCli
let cwd: string
let n = 0
beforeAll(async () => {
  cli = await buildCli()
})
afterAll(() => cli.remove())
beforeEach(() => {
  cwd = join(cli.folder, `test ${++n}`)
  mkdirSync(cwd)
})
const call = (...args: string[]) => cli.call(args, { cwd })
const read = (path: string) => readFileSync(join(cwd, path), 'utf8')

// Node.js 22.0 to 22.14 has no such function. A program that imports a name which is not there does not even begin.
test('the file asks for no name that an earlier Node.js 22 does not have', () => {
  const imports = [...readFileSync(cli.program, 'utf8').matchAll(/import\s*\{([^{}]*)\}\s*from\s*"(?:node:)?tls"/g)].map((match) => match[1])
  expect(imports.join()).not.toContain('getCACertificates')
})

describe('the help', () => {
  test('lists every command, and each has options, exit codes and an example', async () => {
    for (const args of [['--help'], ['-h'], ['help']]) {
      const { exit, out } = await call(...args)
      expect(exit).toBe(0)
      for (const { name } of COMMANDS) expect(out).toContain(`\n  ${name} `)
    }
    await Promise.all(
      COMMANDS.map(async ({ name, examples, exits }) => {
        const [long, short, word] = await Promise.all([call(...name.split(' '), '--help'), call(...name.split(' '), 'something', '-h'), call('help', ...name.split(' '))])
        expect([long.exit, short.exit, word.exit]).toEqual([0, 0, 0])
        expect(short.out).toBe(long.out)
        expect(word.out).toBe(long.out)
        for (const part of [`Use: nexgile-agents ${name}`, '--json', `Exit codes:\n  ${Object.keys(exits)[0]!}  `, 'Example', examples[0]!.line]) expect(long.out).toContain(part)
        // it fits into a terminal of a common width
        expect(Math.max(...long.out.split('\n').map((line) => line.length))).toBeLessThanOrEqual(160)
      }),
    )
    // three programs for each command: 7 s on four cores
  }, 60_000)

  test('wrong use names what is wrong, and never repeats a value that may be a secret', async () => {
    const calls: Array<[string[], string]> = [
      [[], 'Name a command: init, dev, check, build'],
      [['--wrong'], 'Name a command'],
      [['map', 'darft'], 'There is no command "map darft". Did you mean "map draft"? There are: map draft'],
      [['chekc'], 'There is no command "chekc". Did you mean "check"? There are: init, dev'],
      [['zebra'], 'There is no command "zebra". There are: init, dev'],
      [['maps', 'draft'], 'There is no command "maps". Did you mean "map draft"?'],
      [['stops', 'lfit', 'hidden-word'], 'There is no command "stops lfit". Did you mean "stops lift"?'],
      [['map', '--json'], 'Name the whole command: map draft, map check'],
      [['--json', 'map', 'draft'], 'Name a command first, and its options behind it, as in \\"nexgile-agents map draft --json\\": init'],
      [['--key=hidden-word', 'check'], 'as in "nexgile-agents check --key": init'],
      [['check', '--jsno'], 'There is no option --jsno. Did you mean --json? See "nexgile-agents check --help".'],
      [['build', '--otu=hidden-word'], 'There is no option --otu. Did you mean --out?'],
      [['check', '--wrong'], 'There is no option --wrong. See "nexgile-agents check --help".'],
      [['check', '--key', 'hidden-word'], 'A secret is never an argument'],
      [['check', '--password=hidden-word'], 'A secret is never an argument'],
      [['check', 'a', 'hidden-word'], '"check" takes [folder] after its name, and there is more'],
      [['build', '--out'], '--out needs a value: --out <file>'],
      [['build', '--out', '--json'], '--out needs a value'],
      [['build', '--out='], '--out needs a value'],
      [['build', '--out', 'a', '--out', 'b'], '--out is there twice'],
      [['check', '--json=hidden-word'], '--json is a switch and takes no value'],
      [['help', 'chekc'], 'There is no command "chekc"'],
    ]
    for (const [args, says] of calls) {
      const { exit, out, error } = await call(...args)
      const text = out + error
      expect({ args, exit, says: text.includes(says) }).toEqual({ args, exit: 2, says: true })
      expect(text).not.toContain('hidden-word')
    }
    // a program for each call, one after the other
  }, 30_000)
})

describe('init', () => {
  test('makes a package without findings, from the name of the folder', async () => {
    for (const [folder, name] of [['mine', 'mine'], ['Mein Ägent 2', 'mein-agent-2'], ['--weird--', 'weird']] as const) {
      const made = await call('init', '--json', '--', folder)
      expect(made.json).toMatchObject({ ok: true, name })
      expect((await call('check', '--json', '--', folder)).json).toEqual({ ok: true, name, version: '0.1.0', files: 5, findings: [] })
      expect(read(`${folder}/agent-package.yaml`)).not.toContain('{{')
    }
  })

  // `name: 2026` is a number in YAML, and `name: true` is no text either
  test.each(['2026', 'true', 'null'])('a folder called %s gives a package without findings too, with and without a template', async (name) => {
    for (const template of [[], ['--template', 'fixed-flow']]) {
      await call('init', '--name', name, ...template, '--', `${name}${template.length}`)
      expect((await call('check', `${name}${template.length}`, '--json')).json).toMatchObject({ ok: true, name, findings: [] })
    }
  })

  test.each([...TEMPLATE_IDS])('with the template %s: a whole process under its own name, without findings, and with tests', async (template) => {
    const made = await call('init', `my ${template}`, '--template', template, '--json')
    expect([made.exit, made.json]).toEqual([0, expect.objectContaining({ ok: true, name: `my-${template}` })])
    expect((await call('check', `my ${template}`, '--json')).json).toMatchObject({ ok: true, name: `my-${template}`, findings: [] })
    expect(made.json.files.filter((path: string) => path.startsWith('tests/')).length).toBeGreaterThanOrEqual(10)
    expect(read(`my ${template}/.gitignore`)).toContain('.nexgile/')
    expect(read(`my ${template}/.gitattributes`)).toContain('eol=lf')
  })

  test('a template that does not exist: says which ones there are, as the help does', async () => {
    const { exit, error } = await call('init', 'other', '--template', 'swarm')
    expect({ exit, error }).toEqual({ exit: 2, error: 'There is no template "swarm". Choose one of these: fixed-flow, supervisor, side-by-side, maker-reviewer, handover.\n' })
    expect(readdirSync(cwd)).not.toContain('other')
    const help = (await call('init', '--help')).out
    for (const { id, when } of TEMPLATES) expect(help).toMatch(new RegExp(`^ +${id} +${when.replaceAll('.', '\\.')}$`, 'm'))
  })

  test('changes nothing when one of the files is there, also far down', async () => {
    mkdirSync(join(cwd, 'tests'))
    writeFileSync(join(cwd, 'tests', 'broken-lamp.yaml'), 'mine')
    const { exit, error } = await call('init', '--name', 'x')
    expect({ exit, error }).toEqual({ exit: 1, error: 'tests/broken-lamp.yaml is there already. Choose an empty folder.\n' })
    expect(readdirSync(cwd)).toEqual(['tests'])
    expect(read('tests/broken-lamp.yaml')).toBe('mine')
  })

  test('a folder whose name gives no name for a package asks for one', async () => {
    const { exit, error } = await call('init', '最大')
    expect(exit).toBe(2)
    expect(error).toContain('Give one with --name.')
    expect((await call('init', '最大', '--name', 'max')).exit).toBe(0)
  })

  test('without a terminal nothing is asked, also when nobody ever closes the input', async () => {
    const { exit, out } = await cli.call(['init', 'x'], { cwd, input: null })
    expect({ exit, first: out.split('\n')[0] }).toEqual({ exit: 0, first: 'x/agent-package.yaml' })
  })

  // `script` gives a program a terminal. The one of macOS takes other arguments
  test.skipIf(process.platform !== 'linux')('in a terminal it asks for the name, and not with --yes', () => {
    const inTerminal = (args: string, typed: string) => spawnSync('script', ['-qec', `node "${cli.program}" init ${args}`, '/dev/null'], { cwd, input: typed, encoding: 'utf8' }).stdout
    expect(inTerminal('one', 'my-name\n')).toContain('Name of the package [one]: ')
    expect(read('one/agent-package.yaml')).toContain('name: my-name\n')
    inTerminal('two', '\n')
    expect(read('two/agent-package.yaml')).toContain('name: two\n')
    expect(inTerminal('three --yes', '')).not.toContain('Name of the package')
    expect(read('three/agent-package.yaml')).toContain('name: three\n')
  })
})

describe('check', () => {
  test('signs that move the cursor or turn the writing are written out, and never reach the terminal', async () => {
    refund(join(cwd, 'p'))
    writeFileSync(join(cwd, 'p', 'models.yaml'), 'models:\n  "a\\e[2J\\u202e\\nb": { size: 3 }\n')
    const { out, error } = await call('check', 'p')
    expect(out + error).not.toMatch(/[\u001b\u202e]/)
    expect(out.split('\n')[0]).toBe('p/models.yaml:2:3 UNSEEN_SIGN This line holds 2 signs that nobody sees, or that turn the text around: U+001B, U+202E.')
    expect(out).toContain('\np/models.yaml:2:22 wrong_value models.a\\u001b[2J\\u202e\\nb: ')
  })

  test('says where, as a compiler says it, from the folder in which somebody stands', async () => {
    broken(join(cwd, 'my package'))
    writeFileSync(join(cwd, 'my package', 'notes.txt'), 'x')
    const { exit, out, error } = await call('check', 'my package')
    expect(exit).toBe(1)
    expect(out.split('\n').filter((line) => !line.startsWith(' ')).slice(0, 2).map((line) => line.split(': ')[0])).toEqual(['my package/models.yaml:2:11 unknown_field models.main.size', 'my package/notes.txt wrong_value A package has no file here. Possible are'])
    expect(error).toMatch(/^\d errors\.\n$/)
    // from another place the same file has another path
    expect((await cli.call(['check'], { cwd: join(cwd, 'my package') })).out).toStartWith('models.yaml:2:11 ')
    expect((await cli.call(['check', '..'], { cwd: join(cwd, 'my package', 'agents') })).out).toStartWith(`${join(cwd, 'my package').replaceAll('\\', '/')}/models.yaml:2:11 `)
  })

  test('finds a mistake in an expression, with its line', async () => {
    refund(cwd)
    writeFileSync(join(cwd, 'workflows', 'refund.yaml'), read('workflows/refund.yaml').replace('${steps.invoice.output.status}', '${steps.invoce.output.status}'))
    const { exit, json } = await call('check', '--json')
    expect(exit).toBe(1)
    expect(json.findings).toHaveLength(1)
    expect(json.findings[0]).toMatchObject({ file: 'workflows/refund.yaml', line: expect.any(Number), severity: 'error' })
  })

  test('finds what only shows when all files are read together, and says how it is repaired', async () => {
    refund(cwd)
    writeFileSync(join(cwd, 'policies', 'refund.cedar'), read('policies/refund.cedar').replace('Action::"book-refund"', 'Action::"get-refund"'))
    const { exit, out, error } = await call('check')
    expect({ exit, error }).toEqual({ exit: 1, error: '1 error.\n' })
    expect(out.split('\n')).toEqual([
      'workflows/refund.yaml:56:21 WRITE_WITHOUT_RULE steps[3].branches[0].steps[0].action: No policy allows the action "book-refund" for the workflow "refund", so the Runtime refuses it.',
      '    Write into policies/refund.cedar: permit (principal == Workflow::"refund", action == Action::"book-refund", resource); or take the action out in line 56 of workflows/refund.yaml.',
      '',
    ])
    expect((await call('check', '--json')).json.findings[0]).toMatchObject({ code: 'WRITE_WITHOUT_RULE', place: 'steps[3].branches[0].steps[0].action', fix: expect.stringContaining('Write into policies/refund.cedar') })
    // it does not become an archive, but what changed can be said
    expect((await call('build')).exit).toBe(1)
    const before = join(cwd, '.before')
    refund(before)
    const difference = await call('diff', before, '.')
    expect({ exit: difference.exit, says: difference.out.includes('policies/refund.cedar') }).toEqual({ exit: 0, says: true })
  })

  test('a warning is said and stops nothing', async () => {
    refund(cwd)
    writeFileSync(join(cwd, 'tests', 'small-refund.yaml'), read('tests/small-refund.yaml').replace(/expect:[\s\S]*$/, 'expect:\n  judge: [Is it right?]\n'))
    const { exit, out } = await call('check')
    expect(exit).toBe(0)
    expect(out).toContain('tests/small-refund.yaml:11:1 warning TEST_ONLY_JUDGED expect: ')
    expect(out).toContain('refund 1.0.0: 14 files, 1 warning.\n')
  })

  test('of more than 200 findings it shows the first 200, and how many more there are', async () => {
    refund(cwd)
    const steps = Array.from({ length: 180 }, (_, index) => `  - { id: s-${index}, title: Look, kind: read, read: nothing-${index}, with: { a: "\${input.b}" } }`).join('\n')
    writeFileSync(join(cwd, 'workflows', 'many.yaml'), `id: many\ntitle: Many\ntime_zone: Europe/Berlin\ncase: { key: "\${input.a}" }\ntriggers: []\ninput: { type: object, properties: { a: { type: string } }, required: [a] }\nsteps:\n${steps}\ndeadline: 1d\n`)
    const { exit, out, error } = await call('check')
    expect(exit).toBe(1)
    expect(out).toContain('... and 160 more. Repair the first ones, and many of the others are gone.\n')
    expect(error).toBe('360 errors.\n')
    const { json } = await call('check', '--json')
    expect({ shown: json.findings.length, hidden: json.hidden }).toEqual({ shown: 200, hidden: { errors: 160, warnings: 0 } })
  })

  onUnix('a link, a file that cannot be read and one that is too large are findings, and the rest is checked all the same', async () => {
    broken(cwd)
    symlinkSync('/etc/hostname', join(cwd, 'tests', 'linked.yaml'))
    writeFileSync(join(cwd, 'tests', 'large.yaml'), 'x'.repeat(PACKAGE_LIMITS.fileBytes + 1))
    spawnSync('mkfifo', [join(cwd, 'tests', 'pipe.yaml')])
    const { exit, json } = await call('check', '--json')
    expect(exit).toBe(1)
    expect(json.findings.map(({ file, code }: { file: string; code: string }) => `${file} ${code}`)).toEqual(['models.yaml unknown_field', 'tests/large.yaml too_large', 'tests/linked.yaml not_a_file', 'tests/pipe.yaml not_a_file'])
  })

  test('hidden names are no part of a package; a folder that is no package says so soon', async () => {
    refund(cwd)
    mkdirSync(join(cwd, '.git'))
    writeFileSync(join(cwd, '.git', 'config'), 'x')
    writeFileSync(join(cwd, '.DS_Store'), 'x')
    expect((await call('check')).exit).toBe(0)
    const other = join(cwd, '..', `many ${n}`)
    mkdirSync(join(other, 'node_modules'), { recursive: true })
    for (let i = 0; i <= PACKAGE_LIMITS.files; i++) writeFileSync(join(other, 'node_modules', `${i}`), '')
    const { exit, error } = await call('check', other)
    expect(exit).toBe(1)
    expect(error).toContain('holds more than 2000 files, and a package cannot. Is this the folder of the package?')
    const deep = join(cwd, '..', `deep ${n}`)
    for (let i = 0; i <= PACKAGE_LIMITS.files; i++) mkdirSync(join(deep, `${i % 50}`, `${i}`), { recursive: true })
    expect((await call('check', deep)).error).toContain('holds more than 2000 folders, and a package cannot. Is this the folder of the package?')
    expect((await call('check', join(cwd, 'models.yaml'))).error).toContain('models.yaml is no folder')
  })

  test('a package may have 2,000 files, however many folders they stand in', async () => {
    refund(cwd)
    const { json: before } = await call('check', '--json')
    const room = PACKAGE_LIMITS.files - before.files
    const [folders, inEach] = [80, Math.floor(room / 80)]
    for (let skill = 0; skill < folders; skill++) {
      const path = join(cwd, 'skills', `skill-${skill}`)
      mkdirSync(path, { recursive: true })
      const names = Array.from({ length: inEach + (skill < room % folders ? 1 : 0) }, (_, file) => (file === 0 ? 'SKILL.md' : `more-${file}.md`))
      for (const name of names) writeFileSync(join(path, name), name === 'SKILL.md' ? `---\nname: skill-${skill}\ndescription: More about letters.\n---\nMore.\n` : 'More.\n')
    }
    const { json } = await call('check', '--json')
    expect(json.error).toBeUndefined()
    expect(json.files).toBe(PACKAGE_LIMITS.files)
    writeFileSync(join(cwd, 'skills', 'skill-0', 'one-more.md'), 'More.\n')
    expect((await call('check')).error).toContain('holds more than 2000 files')
  })

  test('the example package is checked in under a second, the start of the program included', async () => {
    refund(cwd)
    const times: number[] = []
    for (let i = 0; i < 3; i++) {
      const start = performance.now()
      expect((await call('check')).exit).toBe(0)
      times.push(performance.now() - start)
    }
    expect(Math.min(...times)).toBeLessThan(1000)
  })

  onUnix('a reader that has seen enough is no error', () => {
    refund(cwd)
    const { stderr } = spawnSync('sh', ['-c', `node "${cli.program}" check --help | true`], { cwd, encoding: 'utf8' })
    expect(stderr).toBe('')
  })
})

describe('build', () => {
  test('makes the same bytes each time, and the digest of the format', async () => {
    refund(cwd)
    const first = await call('build', '--json')
    expect(first.json).toMatchObject({ ok: true, name: 'refund', version: '1.0.0', archive: '.nexgile/refund-1.0.0.tar.gz' })
    expect(first.json.digest).toMatch(/^[0-9a-f]{64}$/)
    const bytes = readFileSync(join(cwd, first.json.archive))
    expect(first.json.bytes).toBe(bytes.length)
    // the archive of before is no part of the package
    const again = await call('build', '--json', '--out', '../again.tar.gz')
    expect(again.json.digest).toBe(first.json.digest)
    expect(readFileSync(join(cwd, '..', 'again.tar.gz')).equals(bytes)).toBe(true)
    const unpacked = await unpackPackage(new Uint8Array(bytes))
    if (!unpacked.ok) throw new Error('It cannot be unpacked')
    // the digest, made by hand as the page of the format says it
    const list = [...unpacked.files].map(([path, file]) => `${createHash('sha256').update(file).digest('hex')} ${file.length} ${path}\n`).sort((a, b) => (a.split(' ')[2]! < b.split(' ')[2]! ? -1 : 1))
    expect(createHash('sha256').update(list.join('')).digest('hex')).toBe(first.json.digest)
  })

  test('tells a pipe the path alone', async () => {
    refund(cwd)
    const { out, error } = await call('build')
    expect(out).toBe('.nexgile/refund-1.0.0.tar.gz\n')
    expect(error).toContain('refund 1.0.0, 14 files, digest ')
  })

  test('a place in the package is refused, one beside it is made', async () => {
    refund(join(cwd, 'p'))
    for (const out of ['p/x.tar.gz', 'p/tests/x.tar.gz', 'p']) expect({ out, exit: (await call('build', 'p', '--out', out)).exit }).toEqual({ out, exit: 2 })
    for (const out of ['new/folder/x.tar.gz', 'p/.out/x.tar.gz', 'p-2.tar.gz', '..p.tar.gz']) expect({ out, exit: (await call('build', 'p', '--out', out)).exit }).toEqual({ out, exit: 0 })
  })
})

describe('files are written whole or not at all', () => {
  const root = process.getuid?.() === 0

  onUnix('a pipe or a device is no place for a file, and stays what it is', async () => {
    refund(join(cwd, 'p'))
    const pipe = join(cwd, 'pipe')
    expect(spawnSync('mkfifo', [pipe]).status).toBe(0)
    const { exit, error } = await call('build', 'p', '--out', 'pipe')
    expect({ exit, error }).toEqual({ exit: 1, error: 'Cannot write pipe: this is a device or a pipe, and no file. Name a file.\n' })
    expect(statSync(pipe).isFIFO()).toBe(true)
  })

  onUnix('a folder in which nobody may write', async () => {
    refund(join(cwd, 'p'))
    mkdirSync(join(cwd, 'locked'))
    chmodSync(join(cwd, 'locked'), 0o555)
    chmodSync(cwd, 0o777)
    // root may write everywhere, so the command runs as somebody else then
    const run = (...args: string[]) => (root ? spawnSync('setpriv', ['--reuid=65534', '--regid=65534', '--clear-groups', 'node', cli.program, ...args], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH } }) : spawnSync('node', [cli.program, ...args], { cwd, encoding: 'utf8' }))
    if (root) for (const path of [cli.folder, join(cli.folder, '.bin')]) chmodSync(path, 0o755)
    const built = run('build', 'p', '--out', 'locked/x.tar.gz')
    expect({ exit: built.status, error: built.stderr }).toEqual({ exit: 1, error: 'Cannot write locked/x.tar.gz: you may not do that there (EACCES).\n' })
    const begun = run('init', 'locked/new')
    expect({ exit: begun.status, error: begun.stderr }).toEqual({ exit: 1, error: expect.stringContaining('you may not do that there (EACCES)') })
    chmodSync(join(cwd, 'locked'), 0o755)
    expect(readdirSync(join(cwd, 'locked'))).toEqual([])
    // a file that nobody may read is a finding
    chmodSync(join(cwd, 'p', 'models.yaml'), 0o000)
    const checked = run('check', 'p')
    expect({ exit: checked.status, out: checked.stdout }).toEqual({ exit: 1, out: expect.stringContaining('p/models.yaml cannot_read Cannot read p/models.yaml: you may not do that there (EACCES).') })
  })

  onUnix('a disk that is full: the old file is whole, and nothing is left beside it', async () => {
    refund(join(cwd, 'p'))
    mkdirSync(join(cwd, 'small'))
    // a disk of its own with 16 KB. Only root can make one; else the limit for one file stands in for it
    const mounted = root && spawnSync('mount', ['-t', 'tmpfs', '-o', 'size=16k', 'tmpfs', join(cwd, 'small')]).status === 0
    try {
      writeFileSync(join(cwd, 'small', 'x.tar.gz'), 'the old file')
      if (mounted) writeFileSync(join(cwd, 'small', 'fills'), new Uint8Array(12 * 1024))
      const { status, stderr } = mounted
        ? spawnSync('node', [cli.program, 'build', 'p', '--out', 'small/x.tar.gz'], { cwd, encoding: 'utf8' })
        : spawnSync('sh', ['-c', `trap '' XFSZ; ulimit -f 1; exec node "${cli.program}" build p --out small/x.tar.gz`], { cwd, encoding: 'utf8' })
      expect({ status, stderr }).toEqual({ status: 1, stderr: expect.stringMatching(/^Cannot write small\/x\.tar\.gz: .*\((?:ENOSPC|EFBIG)\)\.\n$/) })
      expect(read('small/x.tar.gz')).toBe('the old file')
      expect(readdirSync(join(cwd, 'small')).sort()).toEqual(mounted ? ['fills', 'x.tar.gz'] : ['x.tar.gz'])
    } finally {
      if (mounted) spawnSync('umount', [join(cwd, 'small')])
    }
  })

  onUnix('Ctrl+C while a large file is written: the old one or the new one is there, whole, and nothing beside it', async () => {
    const size = 40 * 1024 * 1024
    const ends: string[] = []
    // one after the other, so that the disk is not what takes the time
    for (const wait of [0, 1, 3, 6, 10, 20, 40, 80]) {
      const folder = join(cwd, `${wait}`)
      mkdirSync(folder)
      writeFileSync(join(folder, 'x'), 'o'.repeat(1000))
      const child = Bun.spawn([process.execPath, join(import.meta.dir, 'write-large.ts'), join(folder, 'x')], { stdout: 'pipe', stderr: 'inherit' })
      await child.stdout.getReader().read()
      await Bun.sleep(wait)
      child.kill('SIGINT')
      const exit = await child.exited
      const found = readFileSync(join(folder, 'x'))
      const whole = (found.length === 1000 && found.every((byte) => byte === 111)) || (found.length === size && found[size - 1] === 110)
      expect({ wait, whole, beside: readdirSync(folder) }).toEqual({ wait, whole: true, beside: ['x'] })
      ends.push(`${exit} ${found.length === size ? 'new' : 'old'}`)
    }
    // the signal came in the middle at least once: the file was written to its end, and the command says that it was stopped
    expect(ends).toContain('130 new')
  }, 30_000)

  onUnix('Ctrl+C at any moment of a command', async () => {
    refund(cwd)
    await call('build')
    const whole = readFileSync(join(cwd, '.nexgile/refund-1.0.0.tar.gz'))
    const old = Buffer.from('the old file')
    const ends = await Promise.all(
      Array.from({ length: 16 }, async (_, i) => {
        const folder = join(cwd, '.nexgile', `${i}`)
        mkdirSync(folder)
        writeFileSync(join(folder, 'x.tar.gz'), old)
        const { exit } = await cli.call(['build', '--out', join(folder, 'x.tar.gz')], { cwd, started: (child) => setTimeout(() => child.kill('SIGINT'), 40 + i * 20) })
        const found = readFileSync(join(folder, 'x.tar.gz'))
        expect(found.equals(old) || found.equals(whole)).toBe(true)
        expect(readdirSync(folder)).toEqual(['x.tar.gz'])
        // null: the signal ended it before it wrote anything
        return exit === null ? 'ended by the signal' : `${exit} ${found.equals(old) ? 'old' : 'new'}`
      }),
    )
    for (const end of ends) expect(['ended by the signal', '0 new', '130 new']).toContain(end)
    expect(ends).toContain('ended by the signal')
  })
})

test('the built file compares the policies with the package: a field with a wrong name is found', async () => {
  refund(cwd)
  writeFileSync(join(cwd, 'policies/large.cedar'), 'forbid (principal, action == Action::"book-refund", resource)\nwhen { context.input has amuont };\n')
  const { exit, out } = await call('check')
  expect(exit).toBe(1)
  expect(out).toStartWith('policies/large.cedar:2:26 POLICY_DOES_NOT_FIT The input of "book-refund" has no field "amuont". Did you mean "amount"?')
})

test('the built file needs nothing beside it', () => {
  const alone = join(cwd, 'alone.mjs')
  cpSync(cli.program, alone)
  expect(spawnSync('node', [alone, 'version'], { cwd: '/', encoding: 'utf8' }).stdout).toContain('nexgile-agents')
  // 1.5 MB of it are the engine of Cedar, which reads the policies, 4 MB the packages from outside, and 4 MB are ours, 0.6 MB of them what `check` needs to
  // hold the questions of a map against it. Beside that
  // stand the descriptions of the ready connections, packed, with less than 0.02 MB for each on average, and there will be many more
  const most = 9_600_000 + 20_000 * SUMMARIES.length
  // Git on Windows writes one more sign at the end of each line of the texts in it
  expect(statSync(alone).size).toBeLessThan(process.platform === 'win32' ? most * 1.02 : most)
})

test('no new package from outside is in the built file without a word', async () => {
  const { metafile } = await Bun.build({ ...ONE_FILE, entrypoints: [...ONE_FILE.entrypoints], plugins: [...ONE_FILE.plugins], metafile: true })
  const outside = new Map<string, number>()
  for (const [path, { bytesInOutput }] of Object.values(metafile!.outputs).flatMap(({ inputs }) => Object.entries(inputs))) {
    const name = /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(path)?.[1]
    if (name) outside.set(name, (outside.get(name) ?? 0) + bytesInOutput)
  }
  // 0.7 MB of them come with the driver for SQL Server, with every character set and without its ways to sign in at Azure. 1.4 MB are the drivers for
  // Oracle, MySQL and MariaDB, with which `map` reads what is in such a database (DAT-1), and 0.1 MB reads the Python of a step with
  // code of its own (SBX-2), and 0.1 MB the Markdown and the HTML of the files that an agent writes from a template, which `check` holds
  // against its fields. The limit is a little above what there is, so whoever brings something larger decides here that it is worth it
  expect([...outside.keys()]).toContain('tedious')
  expect([...outside.keys()]).not.toContain('@azure/identity')
  expect([...outside.values()].reduce((sum, size) => sum + size, 0)).toBeLessThan(3_200_000)
})
