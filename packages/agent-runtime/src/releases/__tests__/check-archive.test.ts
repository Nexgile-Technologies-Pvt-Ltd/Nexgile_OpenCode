/** The check of a package in a process of its own: what it says, and what ends it. */
import { packPackage } from '@nexgile/agent-spec/release'
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createArchiveCheck, problemsInArchive, sayProblem } from '../check-archive.ts'
import { openByDigest } from '../releases.ts'
import { refundFiles } from '../testing/index.ts'

// each check starts a program that reads the whole format first: one second alone, and some beside other tests
setDefaultTimeout(30_000)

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

  test('a draft with a mistake is not called damaged: whoever tries it reads which file and line to mend', async () => {
    const card = new TextDecoder().decode(refundFiles().get('agent-package.yaml')).replace(/^description:.*\n(?: .*\n)*/m, '')
    expect(await openByDigest(await archive(['agent-package.yaml', card]))).toEqual({ ok: false, isWhole: true, message: expect.stringMatching(/^The check of the package finds an error: agent-package\.yaml:\d+: The field "description" is missing\./) })
    const damaged = await openByDigest((await archive()).slice(0, 500))
    expect(damaged).toEqual({ ok: false, isWhole: false, message: expect.not.stringContaining('finds an error') })
  })

  test('what only waits for its owner comes behind the mistakes, so that a try can go on without it', async () => {
    const read = new TextDecoder().decode(refundFiles().get('ontology/reads/get-invoice.yaml')).replace(/^state: approved$/m, 'state: draft')
    const waits = { file: 'ontology/reads/get-invoice.yaml', code: expect.stringMatching(/^(?:READ|WRITE)_NOT_APPROVED$/) }
    expect(await problemsInArchive(await archive(['ontology/reads/get-invoice.yaml', read]))).toEqual([expect.objectContaining(waits)])
    // a mistake of the check, and one that only the Runtime finds
    const agent = new TextDecoder().decode([...refundFiles()].find(([path]) => path.startsWith('agents/'))![1])
    const both = await problemsInArchive(await archive(['ontology/reads/get-invoice.yaml', read], ['agents/more.yaml', `${agent.replace(/^id: .*$/m, 'id: more').replace(/^model: .*$/m, 'model: nobody')}`]))
    expect(both.length).toBeGreaterThan(1)
    expect(both[0]!.file).toBe('agents/more.yaml')
    expect(both.at(-1)).toMatchObject(waits)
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

  test.skipIf(process.platform !== 'linux')('a container without memory for it: the sentence says what helps, and nothing is said about the package', async () => {
    const check = createArchiveCheck({ child: child('const all = Array.from({ length: 30 }, () => new Uint8Array(10 * 1024 * 1024).fill(1)); await Bun.sleep(5_000); console.log(all.length)'), room: async () => 50 * 1024 * 1024 })
    expect((await check(bytes('x'))).map(({ file, code, message }) => [file, code, message])).toEqual([['', 'no_memory', 'This Runtime has too little memory for the check of this package, which may be right. Give the container of the Runtime more memory, or make the package smaller.']])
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

  test('an error is found behind any number of warnings (#1716)', async () => {
    const same = Array.from({ length: 5 }, (_, group) => `    g${group}: { type: object, properties: { ${Array.from({ length: 51 }, (_, at) => `f${at}: { type: string, title: Same }`).join(', ')} } }\n`).join('')
    const reader = new TextDecoder().decode(refundFiles().get('agents/letter-reader.yaml')).replace('    amount:', `${same}    amount:`)
    expect(await problemsInArchive(await archive(['agents/letter-reader.yaml', reader]))).toEqual([])
    const workflow = new TextDecoder().decode(refundFiles().get('workflows/refund.yaml'))
    const wrong = workflow.replace(/ {12}on_failure:\n(?: {14}.*\n)+/, '')
    expect(wrong).not.toBe(workflow)
    expect(await problemsInArchive(await archive(['agents/letter-reader.yaml', reader], ['workflows/refund.yaml', wrong]))).toContainEqual(expect.objectContaining({ code: 'WRITE_WITHOUT_FAILURE_PATH', file: 'workflows/refund.yaml', line: expect.any(Number) }))
  })

  test('a package of 12 MB needs less memory than it may have, because its check tidies up on the way and keeps a text that comes again once', async () => {
    const steps = JSON.stringify(Array.from({ length: 200 }, (_, at) => ({ id: `s${at}`, title: 'Wait', kind: 'wait', for: '1m', ...(at > 0 && { after: Array.from({ length: at }, (_, before) => `s${before}`) }) })))
    const workflows = Array.from({ length: 90 }, (_, one): [string, string] => [`workflows/w${one}.yaml`, `{ id: w${one}, title: Large, time_zone: Europe/Berlin, case: { key: "\${run.id}" }, triggers: [], input: { type: object, properties: {} }, deadline: 30d, steps: ${steps} }`])
    // it took 930 MB when it kept until the end what it had used, and 890 MB when each of the 1.8 million names of a step was a text of its own
    expect(await createArchiveCheck({ mostMs: 150_000, mostMemory: 700 * 1024 * 1024 })(await archive(...workflows))).toEqual([])
  }, 180_000)

  test('that breaks down is said too', async () => {
    expect(await createArchiveCheck({ child: child('process.exit(3)') })(bytes('x'))).toMatchObject([{ file: '', code: 'not_checked' }])
  })
})
