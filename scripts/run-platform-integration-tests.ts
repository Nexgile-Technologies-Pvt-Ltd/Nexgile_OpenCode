/**
 * `bun run test:platform`: the database integration tests (`*.integration.ts`) of the platform packages, one file
 * at a time, against TEST_DATABASE_URL (an admin URL of a PostgreSQL 16 server; docs/cloud/database.md).
 *
 *   TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun run test:platform
 *   bun scripts/run-platform-integration-tests.ts --list      print the files it would run
 *   bun scripts/run-platform-integration-tests.ts <filter>    only files whose path contains <filter>
 *
 * Each file runs as `bun test ./<file>` (the leading `./` is needed: on Bun 1.3.10 a bare path is read as a name
 * filter) with this process's environment. Afterwards the captured output is searched for database passwords
 * (`nexgile-dev` and the password of each database URL in the environment): finding one fails the run.
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { NOT_REACHABLE_MESSAGE, testDatabaseReachable } from '../packages/db/src/testing.ts'
import { databasePassword } from '../packages/db/src/url.ts'

/** Folders searched for `*.integration.ts`; later issues add theirs (OPS-06 adds `infra/dr`). */
export const PLATFORM_TEST_FOLDERS = ['packages/db', 'apps/platform-api']

export const ROOT = resolve(import.meta.dir, '..')

/** Every `*.integration.ts` under the folders, sorted, as paths relative to the repository root. */
export function findIntegrationTests(root = ROOT, folders = PLATFORM_TEST_FOLDERS): string[] {
  const found: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (name.endsWith('.integration.ts')) found.push(relative(root, path))
    }
  }
  for (const folder of folders) {
    const dir = join(root, folder)
    if (existsSync(dir)) walk(dir)
  }
  return found.sort()
}

/** Passwords that must never appear in test output: the local one and each database URL's in `env`. */
export function secretsToFind(env: Record<string, string | undefined>): string[] {
  const secrets = new Set(['nexgile-dev'])
  for (const [name, value] of Object.entries(env)) {
    if (!value || !/DATABASE_.*URL$|^TEST_DATABASE_URL$/.test(name)) continue
    const password = databasePassword(value)
    if (password && password.length >= 4) secrets.add(password)
  }
  return [...secrets]
}

/** The secrets of `secrets` that occur in `text`. */
export function leakedSecrets(text: string, secrets: string[]): string[] {
  return secrets.filter((s) => text.includes(s))
}

interface FileResult {
  file: string
  code: number
  pass: number
  fail: number
  ms: number
}

async function runFile(file: string, sink: string[]): Promise<FileResult> {
  const started = performance.now()
  const proc = Bun.spawn([process.execPath, 'test', `./${file}`], { cwd: ROOT, env: process.env, stdout: 'pipe', stderr: 'pipe' })
  let output = ''
  const pump = async (stream: ReadableStream<Uint8Array>, out: NodeJS.WriteStream) => {
    const decoder = new TextDecoder()
    for await (const chunk of stream) {
      const text = decoder.decode(chunk, { stream: true })
      output += text
      out.write(text)
    }
  }
  await Promise.all([pump(proc.stdout, process.stdout), pump(proc.stderr, process.stderr)])
  const code = await proc.exited
  sink.push(output)
  const count = (word: string) => Number(new RegExp(`^\\s*(\\d+) ${word}$`, 'm').exec(output)?.[1] ?? 0)
  return { file, code, pass: count('pass'), fail: count('fail'), ms: performance.now() - started }
}

export async function main(args: string[], env: Record<string, string | undefined> = process.env): Promise<number> {
  const filter = args.find((a) => !a.startsWith('-'))
  const files = findIntegrationTests().filter((f) => !filter || f.includes(filter))
  if (args.includes('--list')) {
    for (const f of files) console.log(f)
    return 0
  }
  if (!(await testDatabaseReachable(env))) {
    console.error(NOT_REACHABLE_MESSAGE)
    return 1
  }
  if (files.length === 0) {
    console.error(filter ? `no *.integration.ts file matches ${JSON.stringify(filter)}` : 'no *.integration.ts files found')
    return 1
  }
  const outputs: string[] = []
  const results: FileResult[] = []
  for (const file of files) {
    console.log(`\n== ${file}`)
    results.push(await runFile(file, outputs))
  }
  console.log('\n== test:platform summary')
  for (const r of results) console.log(`${r.code === 0 ? 'ok  ' : 'FAIL'} ${r.file}: ${r.pass} pass, ${r.fail} fail (${(r.ms / 1000).toFixed(1)} s)`)
  const pass = results.reduce((n, r) => n + r.pass, 0)
  const fail = results.reduce((n, r) => n + r.fail, 0)
  const failedFiles = results.filter((r) => r.code !== 0)
  console.log(`${results.length} files, ${pass} pass, ${fail} fail`)
  const leaked = leakedSecrets(outputs.join('\n'), secretsToFind(env))
  if (leaked.length > 0) {
    console.error(`error: the test output contains ${leaked.length} database password(s); find and remove what printed it`)
    return 1
  }
  console.log('no database password in the test output')
  return failedFiles.length > 0 ? 1 : 0
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)))
}
