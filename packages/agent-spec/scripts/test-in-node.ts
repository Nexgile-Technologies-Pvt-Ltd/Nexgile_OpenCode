/**
 * Runs the tests of a folder in Node.js, with the code as it is built for a program that has no Bun:
 *
 *   bun scripts/test-in-node.ts src/release
 *
 * Exit code 0: every test has passed. A matcher of `bun:test` that `scripts/node/bun-test.ts` does not have is a failed test, not a skipped one.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '..')

export interface NodeRun {
  passed: number
  failed: number
  output: string
}

/** Builds and runs the tests below `folder`. `except` leaves files out, such as the test that calls this. */
export async function testInNode(folder: string, except: string[] = []): Promise<NodeRun> {
  const out = mkdtempSync(join(tmpdir(), 'agent-spec-node-'))
  try {
    const entrypoints = [...new Bun.Glob('**/*.test.ts').scanSync({ cwd: resolve(root, folder), absolute: true })].filter((path) => !except.includes(path)).sort()
    const built = await Bun.build({
      entrypoints,
      outdir: out,
      root,
      target: 'node',
      format: 'esm',
      naming: '[dir]/[name].mjs',
      plugins: [
        {
          name: 'tests of Bun in Node.js',
          setup(build) {
            build.onResolve({ filter: /^bun:test$/ }, () => ({ path: join(root, 'scripts/node/bun-test.ts') }))
            // Tests find their example files beside their source, and not beside the built copy
            build.onLoad({ filter: /[\\/](?:__tests__|scripts)[\\/].*\.ts$/ }, async ({ path }) => ({ contents: (await Bun.file(path).text()).replaceAll('import.meta.dir', JSON.stringify(dirname(path))), loader: 'ts' }))
          },
        },
      ],
    })
    if (!built.success) throw new Error(built.logs.join('\n'))
    const run = Bun.spawn(['node', '--test', '--test-reporter=tap', ...built.outputs.map(({ path }) => path)], { cwd: root, stdout: 'pipe', stderr: 'pipe' })
    const output = (await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()])).join('\n')
    await run.exited
    const count = (word: string) => Number(new RegExp(`^# ${word} (\\d+)$`, 'm').exec(output)?.[1] ?? Number.NaN)
    return { passed: count('pass'), failed: count('fail'), output }
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const { passed, failed, output } = await testInNode(process.argv[2] ?? 'src')
  if (failed !== 0) console.error(output)
  console.log(`${passed} passed, ${failed} failed in Node.js.`)
  process.exit(failed === 0 ? 0 : 1)
}
