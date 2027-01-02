/**
 * No library reports to its maker what runs here (docs/cloud/single-customer.md#nothing-goes-home). The walk over an installation in a closed network found one that did: the one that runs the
 * small models which read pages and search by meaning.
 */
import { describe, expect, test } from 'bun:test'
import { readerHere } from '../../packages/agent-runtime/src/recognition/pieces/here.ts'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Lane } from '../../packages/text-vectors/src/lane.ts'
import { NO_REPORTS } from '../../packages/text-vectors/src/no-reports.ts'

const ROOT = resolve(import.meta.dir, '../..')
const LIBRARY = 'onnxruntime-node'
/** Who loads it, and who starts it with `NO_REPORTS`. */
const LOADS_IT = {
  'packages/text-recognition/src/pieces/here/nets.ts': 'packages/agent-runtime/src/recognition/pieces/here.ts',
  'packages/text-vectors/src/rank-worker.ts': 'packages/text-vectors/src/lane.ts',
  'packages/text-vectors/src/worker.ts': 'packages/text-vectors/src/lane.ts',
  'scripts/knowledge-search-eval/embed.ts': 'nobody: a developer runs it by hand, to compare models',
}

const scratch = async (work: (folder: string) => Promise<void>) => {
  const folder = mkdtempSync(join(tmpdir(), 'no-reports-'))
  try {
    await work(folder)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

describe(`${LIBRARY} tells nobody anything`, () => {
  test('everybody who loads it is known, and so is who starts that', () => {
    const found = Bun.spawnSync(['git', 'grep', '-l', '--untracked', '-E', `(from|import|require\\()[[:space:]]*\\(?['"]${LIBRARY}['"]`, '--', 'apps', 'packages', 'scripts', 'infra'], { cwd: ROOT })
    expect(found.stdout.toString().trim().split('\n').toSorted()).toEqual(Object.keys(LOADS_IT))
  }, 60_000) // it reads every file of the repository

  test('the program that search by meaning starts gets the switch', () =>
    scratch(async (folder) => {
      const child = join(folder, 'child.ts')
      writeFileSync(child, `console.log(JSON.stringify({ ready: true }))\nfor await (const line of console) console.log(JSON.stringify({ id: JSON.parse(line).id, env: process.env }))`)
      const lane = new Lane<object, Record<string, string>>({ command: [process.execPath, child], isLow: false, idleMs: null, triesTwice: false, maxRssMb: 500, needsBytes: 0, read: (answer) => answer.env as Record<string, string> })
      try {
        expect(await lane.add({}, undefined)).toMatchObject(NO_REPORTS)
      } finally {
        await lane.close()
      }
    }))

  test('the program that reads a page here gets it too', () =>
    scratch(async (folder) => {
      const child = join(folder, 'child.ts')
      writeFileSync(child, `console.log(JSON.stringify(process.env))`)
      const answer = await readerHere(folder, { child }).read({ bytes: new Uint8Array([1]), form: 'png', page: 1, first: null } as never)
      expect(answer).toMatchObject({ kind: 'read', found: NO_REPORTS })
    }))

  // it writes the id of this computer before it sends the first report. A model that is none is enough for that
  test.skipIf(process.platform !== 'linux').each([{ env: {}, tells: true }, { env: NO_REPORTS, tells: false }])('with $env the library tells: $tells', ({ env, tells }) =>
    scratch(async (folder) => {
      const source = `import * as ort from '${LIBRARY}'\nawait ort.InferenceSession.create(new Uint8Array([1])).catch(() => console.log('refused'))\n`
      const child = Bun.spawnSync([process.execPath, '-e', source], { cwd: join(ROOT, 'packages/text-vectors'), env: { PATH: process.env.PATH ?? '', HOME: folder, ...(tells ? { HTTPS_PROXY: 'http://127.0.0.1:9' } : {}), ...env } })
      expect(child.stdout.toString().trim()).toBe('refused')
      expect(existsSync(join(folder, '.cache/Microsoft'))).toBe(tells)
    }),
  )
})
