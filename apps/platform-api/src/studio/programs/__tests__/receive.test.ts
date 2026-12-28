/** What the check says about an archive (OPN-1), without a database: `receive` runs in a process of its own (`../../reading`). */
import { describe, expect, test } from 'bun:test'
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { checkPackage } from '@nexgile/agent-spec/check'
import { STUDIO_PIPELINE_LIMITS, StudioPackageCheck, StudioPackageLeft, StudioPackageMistakes } from '@nexgile/platform-client'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { receive, type Received } from '../receive.ts'

const FILES = Object.fromEntries(REFUND.map(({ path, content }) => [path, content]))
const pack = async (files: Record<string, string | Uint8Array>, options: ConstructorParameters<typeof Bun.Archive>[1] = { compress: 'gzip' }) => receive({ archive: await new Bun.Archive(files as never, options).bytes() })
const mistakesOf = (received: Received) => {
  if (received.ok) throw new Error('nothing is wrong with it')
  return StudioPackageMistakes.parse({ reason: 'package', mistakes: received.mistakes, total: received.total })
}

describe('receive', () => {
  test('gives the texts of the package, the number of its tests, and what the answer says', async () => {
    const received = await pack({ ...FILES, 'README.md': 'x' })
    if (!received.ok) throw new Error(received.mistakes[0]!.message)
    expect(Object.fromEntries(received.files)).toEqual(FILES)
    expect(received.tests).toBe(Object.keys(FILES).filter((path) => path.startsWith('tests/')).length)
    expect(StudioPackageCheck.parse(received.check).warnings).toBe(received.check.findings.length)
    expect(StudioPackageLeft.parse(received.left)).toEqual({ total: 1, files: [{ file: 'README.md', why: 'no_part' }] })
  })

  test('an entry that no person approved is no mistake: only a person in Studio can repair it', async () => {
    const path = 'ontology/actions/book-refund.yaml'
    const draft = { ...FILES, [path]: FILES[path]!.replace(/^state: approved$/m, 'state: draft') }
    // the check of a release says it
    const said = checkPackage(new Map(Object.entries(draft).map(([name, text]) => [name, new TextEncoder().encode(text)])), { cedar }).findings.filter(({ severity }) => severity === 'error')
    expect(said.map(({ code }) => code)).toEqual(['WRITE_NOT_APPROVED'])
    expect((await pack(draft)).ok).toBe(true)
    // but a mistake beside it is one
    const { mistakes, total } = mistakesOf(await pack({ ...draft, 'workflows/refund.yaml': `${FILES['workflows/refund.yaml']}surprise: 1\n` }))
    expect([total, mistakes.map(({ code }) => code).includes('WRITE_NOT_APPROVED')]).toEqual([mistakes.length, false])
  })

  test('every mistake names a file of the archive, and has a code and words', async () => {
    const { mistakes, total } = mistakesOf(await pack({ ...FILES, 'connections.yaml': 'connections:\n  - id: books\n    app: nothing-like-that\n', 'agents/letter-reader.yaml': 'id: [\n' }))
    expect(total).toBe(mistakes.length)
    for (const { code, file, message } of mistakes) expect([code, code.length > 0, FILES[file] !== undefined, message.length > 5]).toEqual([code, true, true, true])
    expect(mistakes.map(({ file }) => file)).toContain('agents/letter-reader.yaml')
  })

  test('more of them than an answer holds are counted', async () => {
    const many = Object.fromEntries(Array.from({ length: STUDIO_PIPELINE_LIMITS.findings + 30 }, (_, n) => [`ontology/rules/r-${n}.yaml`, `id: r-${n}\nsurprise: 1\n`]))
    const { mistakes, total } = mistakesOf(await pack({ ...FILES, ...many }))
    expect(mistakes).toHaveLength(STUDIO_PIPELINE_LIMITS.findings)
    expect(total).toBeGreaterThan(STUDIO_PIPELINE_LIMITS.findings)
  })

  test('what is no package says so once, without the name of a file, and how to make one', async () => {
    const cases: Array<[Received, string]> = [
      [receive({ archive: new TextEncoder().encode('not an archive') }), 'no_archive'],
      [receive({ archive: new Uint8Array(2_000) }), 'no_archive'],
      [await pack({ 'README.md': 'x' }), 'no_package'],
      [await pack({ 'a/agent-package.yaml': 'format: 1\n', 'b/agent-package.yaml': 'format: 1\n' }), 'several_packages'],
    ]
    for (const [received, code] of cases) {
      const { mistakes, total } = mistakesOf(received)
      expect([total, mistakes.length, mistakes[0]!.code, mistakes[0]!.file, mistakes[0]!.fix.length > 0]).toEqual([1, 1, code, '', true])
    }
  })
})
