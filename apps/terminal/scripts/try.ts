/**
 * Tries the archive of this system as a person gets it: installs it with the script of the download page from a made-up host of releases into an
 * empty home, then runs the tests that need the installed program. It needs no network and no model, and leaves nothing behind.
 *
 *   bun apps/terminal/scripts/build.ts
 *   bun apps/terminal/scripts/try.ts [<test>…]        # the names of files in test/e2e, instead of the usual ones
 *
 * The release and .github/workflows/terminal.yml run it on every system (docs/terminal/README.md, "How it is tested").
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { archiveName, isSystem, manifestKey, noteName, programName, type ArchiveNote } from './systems.ts'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const OUT = join(ROOT, 'dist', 'terminal')
const IS_WINDOWS = process.platform === 'win32'

const system = `${process.platform}-${process.arch}`
if (!isSystem(system)) throw new Error(`There is no program for ${system}.`)
const file = archiveName(system)
if (!existsSync(join(OUT, noteName(system)))) throw new Error(`dist/terminal/${file} is not built: bun apps/terminal/scripts/build.ts`)
const note = JSON.parse(readFileSync(join(OUT, noteName(system)), 'utf8')) as ArchiveNote

const host = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  idleTimeout: 0,
  fetch: (request) => {
    switch (new URL(request.url).pathname) {
      case '/latest/manifest.json':
      case `/${note.version}/manifest.json`:
        return Response.json({ version: note.version, binaries: { [manifestKey(system)]: { filename: file, sha256: note.sha256, size: note.size } } })
      case `/${note.version}/SHA256SUMS`: return new Response(`${note.sha256}  ${file}\n`)
      case `/${note.version}/${file}`: return new Response(Bun.file(join(OUT, file)))
      default: return new Response('not here', { status: 404 })
    }
  },
})
const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'nexgile-try-')))
const root = join(home, 'programs', 'nexgile')

async function run(command: string[], env: Record<string, string> = {}, cwd = home): Promise<string> {
  const child = Bun.spawn(command, { cwd, env: { ...process.env, ...env }, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
  let out = ''
  const decoder = new TextDecoder()
  for await (const part of child.stdout) {
    process.stdout.write(part)
    out += decoder.decode(part, { stream: true })
  }
  if (await child.exited !== 0) throw new Error(`${command.join(' ')} ended with ${child.exitCode}.`)
  return out
}

try {
  const place = { NEXGILE_RELEASES_URL: `http://127.0.0.1:${host.port}`, NEXGILE_INSTALL_DIR: root, NEXGILE_BIN_DIR: join(home, 'bin'), HOME: home }
  const script = join(ROOT, 'scripts', IS_WINDOWS ? 'install-terminal.ps1' : 'install-terminal.sh')
  // Only on a machine that is thrown away the PATH of its user is changed too
  if (IS_WINDOWS) await run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { ...place, ...(process.env.CI ? {} : { NEXGILE_NO_PATH: '1' }) })
  else await run(['sh', script], place)

  const program = IS_WINDOWS ? join(root, 'current', 'bin', programName(system)) : join(home, 'bin', programName(system))
  const said = (await run([program, '--version'])).trim()
  if (said !== note.version) throw new Error(`The installed program says that it is version ${said}, and not ${note.version}.`)
  if (IS_WINDOWS && process.env.CI) {
    const path = await run(['powershell', '-NoProfile', '-Command', '[Environment]::GetEnvironmentVariable("Path", "User")'])
    if (!path.includes(join(root, 'current', 'bin'))) throw new Error('The folder of the program is not in the PATH of the user.')
  }

  const wanted = process.argv.slice(2)
  // One process for each file, as each has engines of its own
  const failed: string[] = []
  for (const name of wanted.length ? wanted : ['everywhere', 'packed']) {
    // The others are tried too: a computer of another system is not at hand again soon
    await run([process.execPath, 'test', `./test/e2e/${name}.e2e.ts`], { NEXGILE_TERMINAL: program }, join(ROOT, 'apps', 'terminal')).catch((error: Error) => { console.error(error.message); failed.push(name) })
  }
  if (failed.length) throw new Error(`Not everything works in the installed program: ${failed.join(', ')}.`)
  console.log(`${file}: installed and tried, version ${note.version}`)
} finally {
  await host.stop(true)
  rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
}
