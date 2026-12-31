/** What a function hears when the Runtime does not give it a file, or does not want one of it. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type CallFiles, defineFunction, startWorker, type RunningWorker } from '../index.ts'
import { type Mode, type PlayedCall, PlayedRuntime } from './played-runtime.ts'

let played: PlayedRuntime
let worker: RunningWorker
let does: (files: CallFiles, letter: string) => Promise<unknown>
const lines: string[] = []

beforeAll(async () => {
  played = await PlayedRuntime.start()
  const functions = (['read', 'action'] as const).map((kind) =>
    defineFunction({ name: `does-${kind}`, version: '1', kind, input: { letter: 'file' }, output: { said: 'text' }, run: async ({ letter }, { files }) => ({ said: JSON.stringify((await does(files, letter)) ?? null) }) }),
  )
  worker = startWorker({ address: played.address, key: played.key, connection: 'probe', functions, stopsAtSignals: false, log: (line) => void lines.push(JSON.stringify(line)) })
})
afterAll(async () => {
  await worker.stop({ withinSeconds: 1 })
  await played.close()
})

async function hears(work: typeof does, { kind = 'read' as 'read' | 'action', name = 'letter.txt', mode = 'good' as Mode } = {}): Promise<PlayedCall> {
  does = async (files, letter) => {
    played.mode = mode
    return work(files, letter).finally(() => (played.mode = 'good'))
  }
  return played.when(played.add({ function: `does-${kind}`, kind, input: { letter: played.putFile({ name, type: 'text/plain', bytes: Buffer.from('Dear all') }) } }).id)
}
const give = (bytes: Uint8Array, name = 'answer.txt') => (files: CallFiles) => files.give({ name, bytes })

test('each refusal has a word of its own, and none is tried again', async () => {
  const all: Array<[typeof does, Parameters<typeof hears>[1], object]> = [
    [(files, letter) => files.read(letter), { name: 'held.txt' }, { code: 'file_held', message: 'This file holds something that must not leave.' }],
    [(files) => files.read('file-of-somebody-else'), {}, { code: 'file_not_there' }],
    [give(Buffer.from('MZ'), 'setup.exe'), {}, { code: 'file_not_taken', message: 'This is a program, and none is taken here.' }],
    [give(new Uint8Array(100 * 1024 * 1024 + 1)), {}, { code: 'too_large', message: 'The file "answer.txt" is larger than 100 MB, and the Runtime takes none that is.' }],
    [give(new Uint8Array(200_000)), { mode: 'small' }, { code: 'too_large', message: expect.stringContaining('proxy') }],
    [(files, letter) => files.read(letter), { mode: 'noFiles' }, { code: 'no_files', message: expect.stringContaining('older than this worker') }],
  ]
  for (const [work, how, error] of all) expect(await hears(work, how)).toMatchObject({ state: 'failed', begun: 1, error: { again: false, ...error } })
})

test('a function can go on without a file, and an action whose file was refused may have done something', async () => {
  const goesOn = await hears((files) => files.read('file-x').catch((error: { code: string }) => error.code))
  expect(goesOn).toMatchObject({ state: 'done', output: { said: '"file_not_there"' } })
  expect(await hears((files) => files.read('file-x'), { kind: 'action' })).toMatchObject({ state: 'unknown', error: { code: 'file_not_there' } })
})

test('a mistake in the code of a function is said in words', async () => {
  for (const [work, says] of [
    [(files: CallFiles) => files.read(undefined as never), 'files.read takes the text'],
    [(files: CallFiles) => files.give({ name: '', bytes: new Uint8Array(1) }), 'name of a file has 1 to 1000 characters'],
    [(files: CallFiles) => files.give({ name: 'a.txt', bytes: 'Dear all' as never }), '"bytes" is a Uint8Array'],
  ] as const) expect((await hears(work)).error).toMatchObject({ code: 'failed', message: expect.stringContaining(says) })
})

test('a function that asks for a file after its run was ended ends too, and nobody gets a file any more', async () => {
  const asked: unknown[] = []
  let call: PlayedCall | undefined
  does = async (files, letter) => {
    played.cancel(call!.id)
    return files.read(letter).catch((error: Error) => {
      asked.push(error.name)
      throw error
    })
  }
  call = played.add({ function: 'does-read', input: { letter: played.putFile({ name: 'a.txt', type: 'text/plain', bytes: Buffer.from('a') }) } })
  await played.when(call.id)
  while (asked.length === 0) await Bun.sleep(10)
  expect([call.state, asked]).toEqual(['canceled', ['AbortError']])
})

test('the key and the letters of a file are in no line of the log', () => {
  const log = lines.join('\n')
  expect(log).not.toContain(played.key)
  expect(log).not.toContain('Dear all')
})
