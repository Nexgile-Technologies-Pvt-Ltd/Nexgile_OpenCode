/** MCH-2: what a workspace keeps for the machine of a thread, and what that machine keeps for the workspace. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { getProjectThreadsPath } from '@nexgile/shared/threads'
import { NOTE_CHARS_MAX, NotesForMachine } from './notes'
import { GuestState, type GuestRecord } from './state'
import { translated, translator } from './translate'
import type { HomeMessage, NoteBody } from './protocol'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'far-notes-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const person = (text: string): NoteBody => ({ do: 'person', text })

describe('what waits for the machine of a thread', () => {
  it('is on the disk before it is sent, keeps its order and its numbers, and goes when it is done', () => {
    const notes = new NotesForMachine(root, 'shop', 'thr_1')
    expect(notes.before()).toBe(0)
    const all = ['a', 'b', 'c'].map(text => notes.add(person(text)))
    expect(all.map(note => note.n)).toEqual([1, 2, 3])
    expect(new Set(all.map(note => note.id)).size).toBe(3)
    // Another run of the workspace
    const again = new NotesForMachine(root, 'shop', 'thr_1')
    expect(again.waiting).toEqual(all)
    expect(again.done(2)).toBe(true)
    expect(again.done(2)).toBe(false)
    expect([again.waiting.map(note => note.n), again.before()]).toEqual([[3], 2])
    expect(again.drop(all[2]!.id)).toBe(true)
    expect(again.drop(all[2]!.id)).toBe(false)
    // A number is never used twice, also when nothing waits
    expect(new NotesForMachine(root, 'shop', 'thr_1').add(person('d')).n).toBe(4)
  })

  it('knows what the machine told already, after a stop too', () => {
    const notes = new NotesForMachine(root, 'shop', 'thr_1')
    expect(notes.isNew('report:1')).toBe(true)
    notes.happened('report:1')
    expect(new NotesForMachine(root, 'shop', 'thr_1').isNew('report:1')).toBe(false)
    for (let i = 0; i < 400; i++) notes.happened(`event:${i}`)
    expect([notes.isNew('event:399'), notes.isNew('event:100')]).toEqual([false, false])
    expect(readFileSync(join(getProjectThreadsPath(root, 'shop'), 'machines/thr_1.json'), 'utf-8').length).toBeLessThan(10_000)
  })

  it('sends as much as the line takes, and refuses what it never takes', () => {
    const notes = new NotesForMachine(root, 'shop', 'thr_1')
    const large = 'x'.repeat(Math.floor(NOTE_CHARS_MAX * 0.6))
    for (const text of ['small', large, large]) notes.add(person(text))
    expect(notes.first().map(note => note.n)).toEqual([1, 2])
    notes.done(2)
    expect(notes.first().map(note => note.n)).toEqual([3])
    expect(() => notes.add(person('x'.repeat(NOTE_CHARS_MAX)))).toThrow('too large')
    expect(notes.waiting.length).toBe(1)
  })

  it('takes no more than a machine can work off, and goes with the thread', () => {
    const notes = new NotesForMachine(root, 'shop', 'thr_1')
    for (let i = 0; i < 500; i++) notes.add(person(String(i)))
    expect(() => notes.add(person('one more'))).toThrow('Too much waits')
    new NotesForMachine(root, 'shop', 'thr_2').add(person('other'))
    expect(NotesForMachine.threadsOf(root, 'shop').sort()).toEqual(['thr_1', 'thr_2'])
    notes.forget()
    expect([NotesForMachine.threadsOf(root, 'shop'), NotesForMachine.threadsOf(root, 'none')]).toEqual([['thr_2'], []])
  })

  it('a file that cannot be read is as none', () => {
    const notes = new NotesForMachine(root, 'shop', 'thr_1')
    notes.add(person('a'))
    writeFileSync(join(getProjectThreadsPath(root, 'shop'), 'machines/thr_1.json'), '{"next":')
    expect(new NotesForMachine(root, 'shop', 'thr_1').waiting).toEqual([])
  })
})

describe('what the machine keeps', () => {
  it('is there after a stop, and nothing is when it was cut or is of another time', () => {
    const file = join(root, 'deep/guest.json')
    expect(GuestState.read(file)).toBeUndefined()
    const state = GuestState.begin(file, { version: 1, threadId: 'thr_1', done: 0, notes: [], happenings: [] } as unknown as GuestRecord)
    state.change({ done: 4 })
    expect(GuestState.read(file)!.now).toMatchObject({ threadId: 'thr_1', done: 4 })
    for (const text of ['{"version":1,', JSON.stringify({ version: 2, threadId: 'thr_1' }), JSON.stringify({ version: 1 })]) {
      writeFileSync(file, text)
      expect(GuestState.read(file)).toBeUndefined()
    }
    expect(existsSync(file)).toBe(true)
  })
})

describe('the paths of two machines', () => {
  it('are each one\'s own in what they tell each other, and nothing is touched where they are the same', async () => {
    const { toHome, toHere } = translator('/tmp/there "1"', '/data')
    const told = { path: '/tmp/there "1"/workspace/a.txt', list: ['no /tmp/there "1"/b'], none: undefined, count: 3 }
    expect(toHome(told)).toEqual({ path: '/data/workspace/a.txt', list: ['no /data/b'], count: 3 } as typeof told)
    expect(toHere(toHome(told))).toEqual({ path: told.path, list: told.list, count: 3 } as typeof told)
    expect(toHome(undefined)).toBeUndefined()
    const same = translator('/data', '/data')
    expect(same.toHome(told)).toBe(told)

    const sent: HomeMessage[] = []
    const line = translated({ home: async (message) => { sent.push(message); return { at: '/data/x' } } }, { toHome, toHere })
    const options = { wake: false, timeoutMs: 1 }
    expect(await line.home({ kind: 'attachment', path: '/tmp/there "1"/x', part: 0 }, options)).toEqual({ at: '/tmp/there "1"/x' })
    // The bytes of files are not read
    const files: HomeMessage = { kind: 'files', id: 'a', part: 0, parts: 1, digest: '', data: '/tmp/there "1"' }
    await line.home(files, options)
    expect(sent).toEqual([{ kind: 'attachment', path: '/data/x', part: 0 }, files])
  })
})
