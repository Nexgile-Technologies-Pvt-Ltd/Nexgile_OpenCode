/** The check of a package in a process of its own: what it says, and what ends it. */
import { packPackage } from '@nexgile/agent-spec/release'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createArchiveCheck, problemsInArchive, sayProblem } from '../check-archive.ts'
import { refundFiles } from '../testing/index.ts'

const bytes = (text: string) => new TextEncoder().encode(text)

async function archive(...more: Array<[path: string, text: string]>): Promise<Uint8Array> {
  const packed = await packPackage(new Map([...refundFiles(), ...more.map(([path, text]) => [path, bytes(text)] as const)]))
  if (!packed.ok) throw new Error(packed.problems[0]!.message)
  return packed.archive
}

const folder = mkdtempSync(join(tmpdir(), 'check-archive-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
let count = 0
/** A process that does something else. */
function child(code: string): string {
  const path = join(folder, `child-${++count}.ts`)
  writeFileSync(path, `${code}\nexport {}\n`)
  return path
}

describe('the check of a package beside the Runtime', () => {
  test('a package that can run here has no problem', async () => {
    expect(await problemsInArchive(await archive())).toEqual([])
  })

  test('a mistake comes with its place and its repair', async () => {
    const [problem, ...others] = await problemsInArchive(await archive(['workflows/more.yaml', `id: more
title: More
time_zone: Europe/Berlin
case: { key: "\${run.id}" }
triggers: []
input: { type: object, properties: {} }
steps:
  - { id: wait, title: Wait, kind: wait, for: 1m, when: "\${input.amount} > 1" }
deadline: 1d
`]))
    expect(others).toEqual([])
    expect(problem).toMatchObject({ file: 'workflows/more.yaml', line: 8, code: 'unknown_field', fix: expect.any(String) })
    expect(sayProblem(problem!)).toStartWith('workflows/more.yaml:8: ')
  })

  test('what is no package, or a damaged one, is a problem and no error', async () => {
    for (const wrong of [bytes(''), bytes('no archive'), (await archive()).slice(0, 500)]) expect((await problemsInArchive(wrong)).length).toBeGreaterThan(0)
  })

  test('is ended when it takes too long, and the Runtime goes on meanwhile', async () => {
    const check = createArchiveCheck({ mostMs: 1_000, child: child('for (;;) {}') })
    let turns = 0
    const turning = setInterval(() => turns++, 10)
    const [problem, ...others] = await check(bytes('x'))
    clearInterval(turning)
    expect(others).toEqual([])
    expect(problem).toMatchObject({ file: '', code: 'takes_too_long' })
    expect(sayProblem(problem!)).toStartWith('The check of this package was ended, because it took more than 1 seconds or too much memory.')
    expect(turns).toBeGreaterThan(20)
  })

  test('the same package is checked once, and again when it was not done', async () => {
    const [ran, fails] = [join(folder, 'ran'), join(folder, 'fails')]
    const count = () => readFileSync(ran, 'utf8').length
    writeFileSync(ran, '')
    writeFileSync(fails, '')
    const check = createArchiveCheck({ child: child(`import { appendFileSync, existsSync } from 'node:fs'; appendFileSync(${JSON.stringify(ran)}, 'x'); if (existsSync(${JSON.stringify(fails)})) process.exit(3); console.log('[]')`) })
    expect(await check(bytes('one'))).toMatchObject([{ code: 'not_checked' }])
    rmSync(fails)
    expect(await Promise.all([check(bytes('one')), check(bytes('one')), check(bytes('one'))])).toEqual([[], [], []])
    expect([await check(bytes('one')), count()]).toEqual([[], 2])
    expect([await check(bytes('two')), count()]).toEqual([[], 3])
  })

  test('that breaks down is said too', async () => {
    expect(await createArchiveCheck({ child: child('process.exit(3)') })(bytes('x'))).toMatchObject([{ file: '', code: 'not_checked' }])
  })
})
