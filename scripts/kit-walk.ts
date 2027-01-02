/**
 * `bun scripts/kit-walk.ts [built file]`: the command line of the kit as somebody uses it at their own computer, with Windows, macOS or Linux. It is installed as npm installs
 * it, and called from each shell that the computer has, in a folder whose name has a space and letters with dots.
 *
 * What a tool for developers stumbles over on Windows: `\` in a path, the ends of lines, a mark at the beginning of a file, a file that another program holds, a
 * path that is longer than 260 letters, a link. A package has the same bytes on every system, so its digest stands here.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const IS_WINDOWS = process.platform === 'win32'
/** Of the package that `init my-agent` writes. It changes when the package or the format does, on every system alike. */
const DIGEST = 'f634b1fa5f6683d3d8138e39f301f29668d436e42e5b2a058f83ab9f186e41b1'

const problems: string[] = []
async function part(words: string, work: () => Promise<string | null>): Promise<void> {
  const wrong = await work().catch((error: unknown) => String(error))
  if (wrong !== null) problems.push(words)
  console.log(`${wrong === null ? '✓' : '✗'} ${words}${wrong === null ? '' : `\n    ${wrong.trim().replaceAll('\n', '\n    ').slice(0, 3000)}`}`)
}

const top = realpathSync(mkdtempSync(join(tmpdir(), 'kit walk ü ')))
const tools = join(top, 'tools')
const PATH = `${IS_WINDOWS ? tools : join(tools, 'bin')}${delimiter}${process.env.PATH}`

interface Ran { code: number; out: string; err: string; all: string }
async function ran(command: string[], cwd: string, more: { verbatim?: boolean } = {}): Promise<Ran> {
  const child = Bun.spawn(command, { cwd, env: { ...process.env, PATH, Path: PATH }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', timeout: 60_000, ...(more.verbatim && { windowsVerbatimArguments: true }) })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { code, out, err, all: `${command.at(-1)}\nended with ${code}\n${out}${err}` }
}

type Shell = (line: string, cwd: string) => Promise<Ran>
const SHELLS: Record<string, Shell> = IS_WINDOWS
  ? {
      'the command prompt': (line, cwd) => ran(['cmd.exe', '/d', '/s', '/c', `"${line}"`], cwd, { verbatim: true }),
      'Windows PowerShell': (line, cwd) => ran(['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-Command', `${line}; exit $LASTEXITCODE`], cwd),
      'PowerShell 7': (line, cwd) => ran(['pwsh.exe', '-NoProfile', '-Command', `${line}; exit $LASTEXITCODE`], cwd),
    }
  : { sh: (line, cwd) => ran(['sh', '-c', line], cwd) }
/** Without a shell between. */
const cli = async (args: string[], cwd: string): Promise<Ran> => await ran(['node', join(tools, 'nexgile-agents.mjs'), ...args], cwd)

const filesOf = (folder: string): string[] => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile() && !`${one.parentPath}/`.includes('.nexgile')).map((one) => join(one.parentPath, one.name))
const good = ({ code, all }: Ran, ...says: string[]): string | null => (code !== 0 ? all : says.find((text) => !all.includes(text)) ? `it does not say ${says.filter((text) => !all.includes(text)).join(', ')}:\n${all}` : null)

try {
  mkdirSync(tools, { recursive: true })
  const [built] = process.argv.slice(2)
  if (built !== undefined) writeFileSync(join(tools, 'nexgile-agents.mjs'), readFileSync(built))
  else {
    const made = await ran([process.execPath, 'packages/adk/scripts/build.ts', tools], ROOT)
    if (made.code !== 0) throw new Error(made.all)
  }
  const box = join(top, 'box')
  mkdirSync(box)
  writeFileSync(join(box, 'package.json'), JSON.stringify({ name: 'kit-walk', version: '0.0.0', bin: { 'nexgile-agents': 'nexgile-agents.mjs' } }))
  writeFileSync(join(box, 'nexgile-agents.mjs'), readFileSync(join(tools, 'nexgile-agents.mjs')))
  const npm = IS_WINDOWS ? ['cmd.exe', '/d', '/c', 'npm'] : ['npm']
  const installed = await ran([...npm, 'install', '--global', '--install-links', '--no-audit', '--no-fund', '--prefix', tools, box], top)
  if (installed.code !== 0) throw new Error(installed.all)

  for (const [name, shell] of Object.entries(SHELLS)) {
    const desk = join(top, `Meine Grüße ${Object.keys(SHELLS).indexOf(name)}`)
    mkdirSync(desk)
    const at = IS_WINDOWS ? '.\\my-agent' : './my-agent'
    const inside = (file: string): string => (IS_WINDOWS ? `.\\my-agent\\.nexgile\\${file}` : `./my-agent/.nexgile/${file}`)
    await part(`${name}: the steps of the guide, from "init" to "verify"`, async () => {
      for (const [line, ...says] of [
        ['nexgile-agents version'],
        ['nexgile-agents init my-agent', 'is ready'],
        [`nexgile-agents check ${at}`, 'no findings'],
        [`nexgile-agents build ${at}`, DIGEST],
        ['nexgile-agents keygen mine.pem', 'mine.pem.pub'],
        [`nexgile-agents sign ${at} --released-by person:mia@acme.test --key-file mine.pem`, DIGEST],
        [`nexgile-agents verify ${inside('my-agent-0.1.0.release.tar.gz')} --public-key mine.pem.pub`, 'person:mia@acme.test'],
        [`nexgile-agents build ${at} --out "${join(desk, 'for you.tar.gz')}"`, DIGEST],
        [`nexgile-agents diff "${join(desk, 'for you.tar.gz')}" my-agent`],
      ] as string[][]) {
        const wrong = good(await shell(line!, desk), ...says)
        if (wrong !== null) return wrong
      }
      return null
    })
    await part(`${name}: nothing is left beside the files that it wrote, above all no copy of the private key`, () => {
      const left = filesOf(desk).map((path) => path.slice(desk.length + 1)).filter((path) => /(?:^|[\\/])\.(?!gitignore$|gitattributes$)[^\\/]+$/.test(path))
      return Promise.resolve(left.length === 0 ? null : left.join('\n'))
    })
    await part(`${name}: a mistake ends with 1, and the line says where`, async () => {
      const file = join(desk, 'my-agent', 'agent-package.yaml')
      const before = readFileSync(file, 'utf8')
      writeFileSync(file, before.replace('0.1.0', 'new'))
      const answer = await shell(`nexgile-agents check ${at}`, desk)
      writeFileSync(file, before)
      return answer.code === 1 && /agent-package\.yaml:\d+:\d+/.test(answer.all) ? null : answer.all
    })
  }

  const desk = join(top, 'Werkstatt')
  const folder = join(desk, 'my-agent')
  mkdirSync(desk)
  const begun = await cli(['init', 'my-agent'], desk)
  if (begun.code !== 0) throw new Error(begun.all)
  const texts = new Map(filesOf(folder).map((file) => [file, readFileSync(file)]))
  const asBefore = (): void => { for (const [file, bytes] of texts) writeFileSync(file, bytes) }

  await part('a copy from Git on Windows, which changes the ends of lines elsewhere, has the same digest', async () => {
    const git = async (...args: string[]): Promise<void> => {
      const { code, all } = await ran(['git', '-c', 'user.name=Mia', '-c', 'user.email=mia@acme.test', '-c', 'core.autocrlf=true', '-c', 'commit.gpgsign=false', ...args], desk)
      if (code !== 0) throw new Error(all)
    }
    await git('init', '-q', 'my-agent')
    await git('-C', 'my-agent', 'add', '-A')
    await git('-C', 'my-agent', 'commit', '-q', '-m', 'first')
    await git('clone', '-q', 'my-agent', 'copy')
    const answer = await cli(['build', 'copy'], desk)
    return good(answer, DIGEST)
  })
  await part('files with the ends of lines of Windows, and with the mark that Notepad writes, have no findings', async () => {
    for (const [file, bytes] of texts) if (file.endsWith('.yaml')) writeFileSync(file, `\uFEFF${bytes.toString('utf8').replaceAll('\n', '\r\n')}`)
    const answer = await cli(['check', 'my-agent'], desk)
    asBefore()
    return good(answer, 'no findings')
  })
  await part('a file in UTF-16, as ">" of Windows PowerShell writes it, is named', async () => {
    const file = join(folder, 'agents', 'reader.yaml')
    writeFileSync(file, Buffer.from(`\uFEFF${texts.get(file)!.toString('utf8')}`, 'utf16le'))
    const answer = await cli(['check', 'my-agent'], desk)
    asBefore()
    return answer.code === 1 && answer.all.includes('reader.yaml') && /UTF-8/.test(answer.all) ? null : answer.all
  })
  await part('a path that is longer than 260 letters', async () => {
    const deep = join(desk, ...Array.from({ length: 12 }, (_, at) => `a folder with a long name ${at}`))
    mkdirSync(deep, { recursive: true })
    for (const args of [['init', 'my-agent'], ['check', 'my-agent'], ['build', 'my-agent']]) {
      const answer = await cli(args, deep)
      if (answer.code !== 0) return answer.all
    }
    return null
  })
  await part('a folder that is a link to another one is refused with its name', async () => {
    const link = join(folder, 'knowledge')
    mkdirSync(join(desk, 'elsewhere'), { recursive: true })
    writeFileSync(join(desk, 'elsewhere', 'notes.md'), 'Notes')
    symlinkSync(join(desk, 'elsewhere'), link, 'junction')
    const answer = await cli(['check', 'my-agent'], desk)
    rmSync(link, { recursive: false, force: true })
    return answer.code === 1 && answer.all.includes('knowledge') ? null : answer.all
  })
  if (IS_WINDOWS) {
    /** Another program has the file, and lets nobody read or write it meanwhile. */
    const held = async (file: string, work: () => Promise<string | null>): Promise<string | null> => {
      const child = Bun.spawn(['pwsh.exe', '-NoProfile', '-Command', `$f = [IO.File]::Open('${file.replaceAll("'", "''")}', 'Open', 'ReadWrite', 'None'); 'held'; Start-Sleep 40`], { stdout: 'pipe', stderr: 'inherit' })
      const reader = child.stdout.getReader()
      await reader.read()
      try {
        return await work()
      } finally {
        child.kill()
        await child.exited
      }
    }
    await part('a file of the package that another program holds is named', async () => await held(join(folder, 'models.yaml'), async () => {
      const answer = await cli(['check', 'my-agent'], desk)
      return answer.code !== 0 && answer.all.includes('models.yaml') && !/\n\s+at /.test(answer.all) ? null : answer.all
    }))
    await part('an archive that another program holds is named, and the next try works', async () => {
      const archive = join(folder, '.nexgile', 'my-agent-0.1.0.tar.gz')
      const first = await cli(['build', 'my-agent'], desk)
      if (first.code !== 0) return first.all
      const wrong = await held(archive, async () => {
        const answer = await cli(['build', 'my-agent'], desk)
        return answer.code !== 0 && answer.all.includes('my-agent-0.1.0.tar.gz') && !/\n\s+at /.test(answer.all) ? null : answer.all
      })
      if (wrong !== null) return wrong
      const left = readdirSync(join(folder, '.nexgile'))
      if (left.length !== 1) return `beside the archive there is something: ${left.join(', ')}`
      return good(await cli(['build', 'my-agent'], desk), DIGEST)
    })
  }
  await part('the description of a service and the types for the code, with a path of this system', async () => {
    const file = join(desk, 'the shop.json')
    writeFileSync(file, JSON.stringify({ openapi: '3.0.3', info: { title: 'Shop', version: '1' }, servers: [{ url: 'https://shop.example.com' }], paths: { '/orders/{number}': { get: { operationId: 'getOrder', summary: 'An order', parameters: [{ name: 'number', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'The order', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } } } } } }, components: { schemas: { Order: { type: 'object', required: ['number'], properties: { number: { type: 'string' }, total: { type: 'string' } } } } } }))
    const drafted = await cli(['map', 'draft', 'my-agent', '--from-openapi', file], desk)
    if (drafted.code !== 0) return drafted.all
    const types = join(desk, 'types', 'map.ts')
    const wrong = good(await cli(['map', 'types', 'my-agent', '--typescript', types, '--drafts'], desk))
    return wrong ?? (existsSync(types) && statSync(types).size > 0 ? null : 'there is no file with types')
  })
} finally {
  rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
console.log(problems.length === 0 ? 'every one of them is good' : `${problems.length} are not good:\n  ${problems.join('\n  ')}`)
process.exit(problems.length === 0 ? 0 : 1)
