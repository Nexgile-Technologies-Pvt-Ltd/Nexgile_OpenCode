/** The findings of the code editor (STU-6): who asks the worker, what it answers, where a finding stands in the text, and what a save asks. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { forEachDiagnostic } from '@codemirror/lint'
import { EditorState } from '@codemirror/state'
import { NO_APPS } from '@nexgile/agent-spec/apps'
import { bytesOfWords, type PackageFiles, wordsOf } from '@nexgile/agent-spec/files'
import { answerFor, MOST_ANSWERED, type CheckAnswer } from '../checking'
import type { Changes } from '../code-store'
import { appsOf } from '../../project/apps'
import { rangeOf, showFindings } from '../editor-findings'
import { filesAfter, FilesWorker, WorkerStopped, type FilesReply, type FilesRequest, type WorkerLike } from '../files-worker'
import { secretsToSave } from '../secrets'
import { stepAtLine, workflowIn } from '../step-at-line'

const encoder = new TextEncoder()
const bytes = (files: Record<string, string>): Map<string, Uint8Array> => new Map(Object.entries(files).map(([path, text]) => [path, encoder.encode(text)]))
const FIXTURES = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1')
function fixture(name: string): Map<string, Uint8Array> {
  const root = join(FIXTURES, name)
  return new Map(readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
    const path = join(entry.parentPath, entry.name)
    return [relative(root, path).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))]
  }))
}
const textIn = (files: PackageFiles, path: string) => new TextDecoder().decode(files.get(path))
const REFUND = 'workflows/refund.yaml'

describe('asking the worker', () => {
  const ANSWER: CheckAnswer = { findings: [], errors: 0, warnings: 0 }
  class FakeWorker implements WorkerLike<unknown, CheckAnswer> {
    onmessage: ((event: { data: FilesReply<CheckAnswer> }) => void) | null = null
    onerror: ((event: unknown) => void) | null = null
    readonly asked: FilesRequest<unknown>[] = []
    isEnded = false
    /** What a real one would have after all requests. */
    files: PackageFiles = new Map()
    postMessage(request: FilesRequest<unknown>) { this.asked.push(request); this.files = filesAfter(this.files, request) }
    terminate() { this.isEnded = true }
    answer(answer = ANSWER, id = this.asked.at(-1)!.id) { this.onmessage?.({ data: { id, ok: true, answer } }) }
  }
  function setUp(limitMs = 60_000) {
    const workers: FakeWorker[] = []
    const client = new FilesWorker<unknown, CheckAnswer>(() => { workers.push(new FakeWorker()); return workers.at(-1)! }, limitMs)
    return { client, workers }
  }
  const A = bytes({ a: '1', b: '2' })
  const B = new Map(A).set('a', encoder.encode('3'))
  const C = new Map([['a', B.get('a')!], ['c', encoder.encode('4')]])
  const sent = ({ set, gone, isNew }: FilesRequest<unknown>) => [isNew, set.map(([path]) => path), gone]

  test('one worker, one run at a time, and only what is different goes to it', async () => {
    const { client, workers } = setUp()
    const first = client.run(A, undefined)
    expect(client.run(A, undefined)).toBe(first)
    workers[0]!.answer()
    expect(await first).toEqual(ANSWER)
    // The same files are not checked a second time
    expect(client.run(A, undefined)).toBe(first)
    const second = client.run(B, undefined)
    workers[0]!.answer()
    await second
    const third = client.run(C, undefined)
    workers[0]!.answer()
    await third
    expect(workers).toHaveLength(1)
    expect(workers[0]!.asked.map(sent)).toEqual([[true, ['a', 'b'], []], [false, ['a'], []], [false, ['c'], ['b']]])
    expect(workers[0]!.files).toEqual(C)
  })
  test('the newest files win: what waits gives way, and an old answer is nobody’s', async () => {
    const { client, workers } = setUp()
    const [first, second, third] = [client.run(A, undefined), client.run(B, undefined), client.run(C, undefined)]
    expect(await second).toBeNull()
    expect(workers[0]!.asked).toHaveLength(1)
    workers[0]!.answer()
    expect(await first).toEqual(ANSWER)
    // The one in between was never sent, so the difference is counted from the first
    expect(sent(workers[0]!.asked[1]!)).toEqual([false, ['a', 'c'], ['b']])
    workers[0]!.answer({ ...ANSWER, errors: 9 }, 1)
    workers[0]!.answer({ ...ANSWER, errors: 1 }, 2)
    expect(await third).toEqual({ ...ANSWER, errors: 1 })
  })
  test('a pointer that rests on a word takes nobody’s place, and gives way to everybody', async () => {
    const { client, workers } = setUp()
    const [resting, pressed, restingAgain, written] = [{ offset: 1 }, { offset: 2 }, { offset: 3 }, { offset: 4 }]
    const first = client.run(A, resting, true)
    const second = client.run(A, pressed)
    expect(await client.run(A, restingAgain, true)).toBeNull()
    workers[0]!.answer()
    // Now nothing waits, so the pointer may ask, until somebody writes
    const third = client.run(A, restingAgain, true)
    const fourth = client.run(A, written)
    expect(await third).toBeNull()
    workers[0]!.answer()
    workers[0]!.answer()
    expect([await first, await second, await fourth]).toEqual([ANSWER, ANSWER, ANSWER])
    expect(workers[0]!.asked.map(({ question }) => question)).toEqual([resting, pressed, written])
  })
  test('another question about the same files is asked, and the same one is not', async () => {
    const { client, workers } = setUp()
    const [here, there] = [{ offset: 1 }, { offset: 2 }]
    const first = client.run(A, here)
    expect(client.run(A, here)).toBe(first)
    const second = client.run(A, there)
    workers[0]!.answer()
    workers[0]!.answer()
    expect([await first, await second]).toEqual([ANSWER, ANSWER])
    expect(workers[0]!.asked.map(({ question, set }) => [question, set.length])).toEqual([[here, 2], [there, 0]])
  })
  test('a run that fails, breaks or takes too long ends the worker, and the next one starts a new one with all files', async () => {
    const { client, workers } = setUp(30)
    const failed = client.run(A, undefined)
    workers[0]!.onmessage!({ data: { id: 1, ok: false } })
    expect(await failed.catch((error: unknown) => error)).toBeInstanceOf(WorkerStopped)
    expect(workers[0]!.isEnded).toBe(true)
    const [broken, waiting] = [client.run(A, undefined), client.run(B, undefined)]
    workers[1]!.onerror!({})
    expect(await broken.catch((error: unknown) => error)).toBeInstanceOf(WorkerStopped)
    // What waited goes on in the next one
    expect(sent(workers[2]!.asked[0]!)).toEqual([true, ['a', 'b'], []])
    // and that one never answers
    expect(((await waiting.catch((error: unknown) => error)) as Error).message).toBe('The worker took too long.')
    expect(workers.map(({ isEnded }) => isEnded)).toEqual([true, true, true])
    // The same files can be asked for again
    const again = client.run(B, undefined)
    workers[3]!.answer()
    expect(await again).toEqual(ANSWER)
  })
  test('a browser that starts no worker, and a page that is left', async () => {
    const none = new FilesWorker<unknown, CheckAnswer>(() => { throw new Error('SecurityError') }, 1)
    expect(await none.run(A, undefined).catch((error: unknown) => error)).toBeInstanceOf(WorkerStopped)
    const { client, workers } = setUp()
    const [running, waiting] = [client.run(A, undefined), client.run(B, undefined)]
    client.close()
    expect([await running, await waiting, workers[0]!.isEnded]).toEqual([null, null, true])
  })

  test('a worker whose code did not come is told from one that failed, and the next ask starts another', async () => {
    const { client, workers } = setUp()
    for (const [event, isMissing] of [[{ type: 'error' }, true], [{ type: 'error', message: 'Uncaught RangeError' }, false]] as const) {
      const ask = client.run(A, undefined).catch((error: unknown) => error)
      workers.at(-1)!.onerror!(event)
      expect(await ask).toMatchObject({ name: 'WorkerStopped', isMissing })
    }
    const last = client.run(A, undefined)
    workers[2]!.answer()
    expect(await last).not.toBeNull()
  })
})

describe('what the worker answers', () => {
  test('nothing for a good package, and the line of a mistake', () => {
    const files = fixture('refund')
    expect(answerFor(files, null, NO_APPS)).toMatchObject({ errors: 0, findings: [] })
    const text = textIn(files, REFUND)
    const line = text.split('\n').findIndex((one) => one.includes('kind: rule')) + 1
    files.set(REFUND, encoder.encode(text.replace('kind: rule', 'kind: ruel')))
    const { findings, errors } = answerFor(files, null, NO_APPS)
    expect(errors).toBeGreaterThan(0)
    expect(findings[0]).toMatchObject({ file: REFUND, line, severity: 'error' })
  })
  test('the last file has its findings too, when those before it have hundreds', () => {
    const files = fixture('refund')
    for (const id of ['aaa', 'bbb', 'ccc', 'ddd']) files.set(`agents/${id}.yaml`, encoder.encode(`id: ${id}\n${Array.from({ length: 150 }, (_, index) => `wrong_${index}: 1\n`).join('')}`))
    files.set(REFUND, encoder.encode(textIn(files, REFUND).replace('kind: rule', 'kind: ruel')))
    const { findings } = answerFor(files, null, NO_APPS)
    expect(findings.length).toBeGreaterThan(300)
    expect(findings.length).toBeLessThan(MOST_ANSWERED)
    expect(findings.some(({ file }) => file === REFUND)).toBe(true)
  })
})

describe('a package with a ready connection', () => {
  const files = fixture('tasks')
  const wrong = new Map(files).set('connections.yaml', encoder.encode(textIn(files, 'connections.yaml').replace('app: todoist', 'app: todoits')))
  const noCatalogue = () => Promise.reject(new Error('The network is gone.'))
  test('is right with the catalogue', async () => {
    expect(answerFor(files, null, await appsOf(files))).toEqual({ findings: [], errors: 0, warnings: 0 })
  })
  test('a system that the catalogue does not have is a mistake, and one that nobody could look up is none', async () => {
    const known = answerFor(wrong, null, await appsOf(wrong))
    expect(known.errors).toBe(1)
    expect(known.findings).toMatchObject([{ code: 'UNKNOWN_NAME', file: 'connections.yaml', path: ['connections', 'to-do', 'app'] }])
    expect(await appsOf(wrong, noCatalogue)).toBeNull()
    expect(answerFor(wrong, null, await appsOf(wrong, noCatalogue))).toEqual({ findings: [], errors: 0, warnings: 0 })
  })
  test('other mistakes are said while the catalogue is on its way', () => {
    const two = new Map(files).set('ontology/reads/one-task.yaml', encoder.encode(textIn(files, 'ontology/reads/one-task.yaml').replace('connection: to-do', 'connection: to-doo')))
    const { errors, findings } = answerFor(two, null, null)
    expect(errors).toBe(findings.length)
    expect(findings).toMatchObject([{ code: 'UNKNOWN_NAME', file: 'ontology/reads/one-task.yaml', path: ['connection'] }])
  })
  test('nothing is loaded for a package that names no system', async () => {
    expect(await appsOf(fixture('refund'), () => { throw new Error('Nobody asks.') })).toBe(NO_APPS)
  })
})

describe('where a finding stands', () => {
  const doc = EditorState.create({ doc: 'id: a\n  😀x: wrong  \n\nlast' }).doc
  test.each([
    ['its column, up to the end of the words', { line: 2, column: 3 }, '😀x: wrong'],
    ['a column behind an emoji, which the editor counts as two', { line: 2, column: 4 }, 'x: wrong'],
    ['a line without a column begins with its first word', { line: 2 }, '😀x: wrong'],
    ['the whole file: its first line', {}, 'id: a'],
    ['an empty line', { line: 3, column: 1 }, ''],
    ['a column behind the end', { line: 1, column: 80 }, 'id: a'],
    ['a line behind the end', { line: 99, column: 2 }, 'ast'],
  ])('%s', (_, place, words) => {
    const { from, to } = rangeOf(doc, place)
    expect(doc.sliceString(from, to)).toBe(words)
  })
  test('the marks go with the text that is typed above them', () => {
    let state = EditorState.create({ doc: 'a: 1\nb: 2\n' })
    state = state.update(showFindings(state, [{ code: 'x', severity: 'error', file: 'f', line: 2, column: 1, path: [], message: 'Wrong.', fix: 'Repair it.' }])).state
    state = state.update({ changes: { from: 0, insert: 'new: 0\n' } }).state
    const found: string[] = []
    forEachDiagnostic(state, ({ message, severity }, from, to) => found.push(`${severity} ${message} ${state.sliceDoc(from, to)}`))
    expect(found).toEqual(['error Wrong. Repair it. b: 2'])
    expect([...showFindings(state, []).effects as unknown[]].length).toBeGreaterThan(0)
  })
})

describe('keys and passwords before a save', () => {
  // Made here, so that no scanner takes this file for a leak
  const KEY = `sk-ant-api03-${'aB3dE5gH7jK9'.repeat(8)}-aB3dE5AA`
  const OLD = bytes({ 'a.yaml': `one: 1\nkey: ${KEY}\n`, 'b.yaml': 'two: 2\n' })
  const code = (changes: Record<string, string | null>) => {
    const files = new Map(OLD)
    for (const [path, text] of Object.entries(changes)) if (text === null) files.delete(path); else files.set(path, encoder.encode(text))
    return { base: { version: 1, files: OLD }, files, changes: new Map(Object.entries(changes)) as Changes }
  }
  const found = (file: string, line?: number, kind = 'SECRET_IN_PACKAGE') => ({ code: kind, severity: 'error' as const, file, line, path: [], message: '', fix: '' })

  test('the line of a new one, and not of one that the version has already', () => {
    const now = code({ 'a.yaml': `zero: 0\none: 1\n  key: ${KEY}\nother: ${KEY}\n`, 'b.yaml': 'two: 2\npassword: hunter2hunter2\n' })
    expect(secretsToSave(now, [found('a.yaml', 3), found('a.yaml', 4), found('a.yaml', 4), found('b.yaml', 2), found('b.yaml', 1, 'unknown_field')])).toEqual([{ file: 'a.yaml', line: 4 }, { file: 'b.yaml', line: 2 }])
  })
  test('a file that was not changed and one that is deleted ask nothing', () => {
    expect(secretsToSave(code({ 'a.yaml': null, 'b.yaml': 'two: 3\n' }), [found('a.yaml', 2)])).toEqual([])
  })
  test('without the check, a key is found by its look', () => {
    expect(secretsToSave(code({ 'b.yaml': `two: 2\nkey: ${KEY}\n` }), null)).toEqual([{ file: 'b.yaml', line: 2 }])
    expect(secretsToSave(code({ 'b.yaml': 'two: 2\n' }), null)).toEqual([])
  })
  test('in a file that is no text it has no line, and is asked about once', () => {
    const picture = (more: string) => wordsOf(Uint8Array.from([0x89, 0x50, 0xff, 0, ...encoder.encode(more), 0]))
    const now = (words: string, before?: string) => {
      const files = new Map([[PAPER, bytesOfWords(words)]])
      return { base: { version: 1, files: new Map(before === undefined ? [] : [[PAPER, bytesOfWords(before)]]) }, files, changes: new Map([[PAPER, words]]) as Changes }
    }
    const PAPER = 'skills/letters/assets/paper.png'
    expect(secretsToSave(now(picture(KEY)), null)).toEqual([{ file: PAPER, line: 1 }])
    expect(secretsToSave(now(picture(KEY)), [found(PAPER)])).toEqual([{ file: PAPER, line: 1 }])
    expect(secretsToSave(now(picture('')), null)).toEqual([])
    expect(secretsToSave(now(picture('')), [])).toEqual([])
    // the version has a key in this file already
    expect(secretsToSave(now(picture(`${KEY}x`), picture(KEY)), [found(PAPER)])).toEqual([])
  })
})

describe('from a line to the step in the picture', () => {
  const files = bytes({
    'workflows/w.yaml': `id: w
title: W
steps:
  # Reads it
  - id: look
    title: Look
    kind: read
  - id: which
    title: Which
    kind: choose
    branches:
      - id: yes
        title: Yes
        steps:
          - id: inner
            title: Inner
            kind: wait
            on_failure:
              steps:
                - { id: rescue, title: Rescue, kind: ask }
      - id: other
        title: Other
        steps: [{ title: Nameless, kind: wait }]
  - id: look
    title: Twice
on_failure:
  steps:
    - id: tell
      title: Tell
deadline: 1d
`,
    'workflows/broken.yaml': 'steps: [\n',
    'agents/a.yaml': 'id: a\n',
  })
  const at = (words: string, path = 'workflows/w.yaml') => stepAtLine(files, path, textIn(files, path).split('\n').findIndex((line) => line.includes(words)) + 1)
  test('the innermost one, also behind a failure, and its place when it has no name of its own', () => {
    expect(['title: W', 'title: Which', 'id: yes', 'title: Inner', 'title: Rescue', 'title: Tell', 'deadline'].map((words) => at(words))).toEqual([null, 'which', 'which', 'inner', 'rescue', 'tell', null])
    const [first, last, nameless] = [at('# Reads it'), at('title: Twice'), at('Nameless')]
    expect(new Set([first, last, nameless]).size).toBe(3)
    for (const name of [first, last, nameless]) expect(['look', '', null]).not.toContain(name)
  })
  test('nothing for a file that nobody can read, or that is no workflow', () => {
    expect([at('steps', 'workflows/broken.yaml'), stepAtLine(files, 'gone', 1), at('id', 'agents/a.yaml')]).toEqual([null, null, null])
    expect([workflowIn('workflows/w.yaml'), workflowIn('workflows/a/b.yaml'), workflowIn('agents/w.yaml')]).toEqual(['w', null, null])
  })
})
