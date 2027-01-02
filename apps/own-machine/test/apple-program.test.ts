/** MCH-11 (#2336): `git`, `make` and `python3` of Apple in a workspace on a Mac, without the programs of /usr/bin that want to keep a file where no command may write. */
import { afterAll, expect, test } from 'bun:test'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { APPLE_PROGRAMS } from '../scripts/runner-package.ts'
import { packageIn } from '../src/native/packages.ts'
import { programsOf } from '../src/native/runners.ts'
import { isWindows } from './folders.ts'

const SCRIPT = resolve(import.meta.dir, '../macos/apple-program')
const work = mkdtempSync(join(tmpdir(), 'apple-program-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

test.skipIf(isWindows)('they come after what is installed on the Mac and before /usr/bin, and only there', () => {
  const runner = packageIn('/p', 'one')
  expect(programsOf('macos', runner).PATH).toBe('/p/helpers:/p/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/p/apple:/usr/bin:/bin:/usr/sbin:/sbin')
  expect(programsOf('macos', { ...runner, apple: null }).PATH).toBe('/p/helpers:/p/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin')
  for (const other of ['windows', null] as const) expect(programsOf(other, runner).PATH).not.toContain('/p/apple')
})

const program = (path: string, text: string) => {
  mkdirSync(resolve(path, '..'), { recursive: true })
  writeFileSync(path, `#!/bin/sh\n${text}\n`, { mode: 0o755 })
}
const says = async (argv: string[], env: Record<string, string>) => {
  const child = Bun.spawn(argv, { env, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { out: out.trimEnd(), err: err.trimEnd(), code }
}

test.skipIf(isWindows)('the one of the chosen Xcode is started with the words as they are; without it, or with another Xcode named, the one of /usr/bin', async () => {
  // a Mac in a folder, whose Xcode has a name with a space
  const [usr, xcode, ours] = [join(work, 'usr-bin'), join(work, 'Xcode 26 beta.app/Contents/Developer'), join(work, 'apple')]
  mkdirSync(ours)
  const text = readFileSync(SCRIPT, 'utf8').replaceAll(/(?<=["( ])\/usr\/bin\//g, `${usr}/`)
  expect(text).not.toContain('"/usr/bin/')
  for (const name of ['git', 'make']) writeFileSync(join(ours, name), text, { mode: 0o755 })
  for (const name of ['git', 'make']) program(join(usr, name), `echo "asked for ${name}: $#" >&2; exit 3`)
  program(join(xcode, 'usr/bin/git'), 'printf "<%s>" "$0" "$@"; exit 7')
  const PATH = `${ours}:${usr}:/usr/bin:/bin`
  const git = (env: Record<string, string> = {}) => says(['/bin/sh', '-c', 'git commit -m "two  words" "" "\\$HOME *"'], { PATH, ...env })

  // no tools of Xcode there: Apple's program says itself what to do
  program(join(usr, 'xcode-select'), 'echo "xcode-select: error: unable to get active developer directory" >&2; exit 2')
  expect(await git()).toEqual({ out: '', err: 'asked for git: 5', code: 3 })
  program(join(usr, 'xcode-select'), `[ "$*" = -p ] && echo '${xcode}'`)
  expect(await git()).toEqual({ out: `<${xcode}/usr/bin/git><commit><-m><two  words><><$HOME *>`, err: '', code: 7 })
  expect(await git({ DEVELOPER_DIR: '/Applications/Other.app' })).toEqual({ out: '', err: 'asked for git: 5', code: 3 })
  // one that this Xcode does not have
  expect(await says([join(ours, 'make'), 'all'], { PATH })).toEqual({ out: '', err: 'asked for make: 1', code: 3 })
})

test.skipIf(process.platform !== 'darwin')('on a Mac each of them is the same program as the one of /usr/bin, and works', async () => {
  const ours = join(work, 'real')
  mkdirSync(ours)
  for (const name of APPLE_PROGRAMS) {
    copyFileSync(SCRIPT, join(ours, name))
    chmodSync(join(ours, name), 0o755)
  }
  const env = { PATH: `${ours}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: work }
  for (const name of APPLE_PROGRAMS) {
    const [mine, apples] = [await says([join(ours, name), '--version'], env), await says([`/usr/bin/${name}`, '--version'], env)]
    console.log(`[apple] ${name}: ${mine.out.split('\n')[0]}`)
    expect([name, mine.out, mine.code]).toEqual([name, apples.out, 0])
  }
  // Git finds its other programs, a file of make calls make again, and Python has its own library
  writeFileSync(join(work, 'Makefile'), 'all:\n\t@$(MAKE) -s inner\ninner:\n\t@echo made\n')
  const tried = await says(['/bin/sh', '-c', `cd '${work}' && git init -q one && git clone -q one two 2>/dev/null; ls -d two/.git; git remote-https 2>&1 | head -1; make -s; python3 -c 'import ssl, venv; print("python", 6 * 7)'`], env)
  console.log(`[apple] ${JSON.stringify(tried)}`)
  expect(tried.out).toContain('two/.git')
  expect(tried.out).not.toContain('is not a git command')
  expect(tried.out).toEndWith('made\npython 42')
}, 120_000)
