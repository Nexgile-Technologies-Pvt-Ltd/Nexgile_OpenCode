/** What a browser keeps of uploads that are not finished (SHW-8): whose they are, for how long, and that a copy never stays alone. */
import { describe, expect, test } from 'bun:test'
import { FILE_UPLOAD_GOES_ON_HOURS } from '@nexgile/platform-client'
import { IDBFactory } from 'fake-indexeddb'
import { clearWorkspaceDataFromBrowser } from '../../../security/clear-browser-data'
import { uploadKeeper, type KeptUpload, type UploadPlace } from '../kept-uploads'

const HOUR = 60 * 60 * 1000
const OLIVIA: UploadPlace = { userId: 'olivia', orgId: 'acme', workspaceId: 'refunds' }
const upload = (id: string, at: number, over: Partial<KeptUpload> = {}) => ({ id, folder: 'data', name: `${id}.bin`, type: '', size: 9, lastModified: 1, job: { key: `key-${id}`, sha256: null, transferId: null, objectId: null }, isPaused: false, at, ...over })

function browser() {
  const databases = new IDBFactory()
  let time = 1000 * HOUR
  return { databases, now: () => time, pass: (ms: number) => { time += ms }, tab: (place: Partial<UploadPlace> = {}) => uploadKeeper({ ...OLIVIA, ...place }, { databases, now: () => time }) }
}

describe('what this browser keeps of an upload', () => {
  test('the same person finds it again in this workspace, the oldest first, as far as it was', async () => {
    const { tab, now } = browser()
    await tab().put(upload('b', now()))
    await tab().put(upload('a', now() - 5))
    await tab().put(upload('b', now(), { isPaused: true, job: { key: 'key-b', sha256: 'x', transferId: 't', objectId: 'o' } }))
    const kept = await tab().list()
    expect(kept.map(({ id }) => id)).toEqual(['a', 'b'])
    expect(kept[1]).toMatchObject({ ...OLIVIA, isPaused: true, job: { transferId: 't', objectId: 'o' } })
    expect(await tab().get('b')).toMatchObject({ id: 'b' })
    await tab().forget('b')
    expect(await tab().get('b')).toBeNull()
  })

  test('nobody else sees it: another person, another organisation, another workspace', async () => {
    const { tab, now } = browser()
    await tab().put(upload('a', now()))
    for (const other of [{ userId: 'eddie' }, { orgId: 'globex' }, { workspaceId: 'orders' }]) {
      expect(await tab(other).list()).toEqual([])
      expect(await tab(other).get('a')).toBeNull()
    }
  })

  test('after a day it is gone with its copy, whoever looks', async () => {
    const { tab, now, pass } = browser()
    await tab().put(upload('a', now()))
    expect(await tab().putFile('a', 'bytes' as unknown as Blob)).toBe(true)
    pass(FILE_UPLOAD_GOES_ON_HOURS * HOUR)
    expect(await tab().list()).toHaveLength(1)
    pass(1)
    expect(await tab({ userId: 'eddie' }).list()).toEqual([])
    expect(await tab().file('a')).toBeNull()
    expect(await tab().get('a')).toBeNull()
  })

  test('a copy goes with its record, and none is made for one that was taken off the list', async () => {
    const { tab, now } = browser()
    const mine = tab()
    await mine.put(upload('a', now()))
    await mine.putFile('a', 'bytes' as unknown as Blob)
    expect(await mine.file('a')).toBe('bytes' as unknown as Blob)
    await mine.forget('a')
    expect(await mine.file('a')).toBeNull()
    expect(await mine.putFile('a', 'late' as unknown as Blob)).toBe(false)
    expect(await mine.file('a')).toBeNull()
  })

  test('a browser that has no room for the copy keeps how far it is', async () => {
    const { tab, now } = browser()
    const mine = tab()
    await mine.put(upload('a', now()))
    // What cannot be stored is refused like a disk without room
    expect(await mine.putFile('a', (() => undefined) as unknown as Blob)).toBe(false)
    expect(await mine.list()).toHaveLength(1)
  })

  test('signing out takes everything, also while a page has it open', async () => {
    const { tab, now, databases } = browser()
    const open = tab()
    await open.put(upload('a', now()))
    await open.putFile('a', 'bytes' as unknown as Blob)
    await clearWorkspaceDataFromBrowser({ local: null, session: null, caches: null, drafts: databases })
    expect(await tab().list()).toEqual([])
    expect(await tab().file('a')).toBeNull()
  })
})
