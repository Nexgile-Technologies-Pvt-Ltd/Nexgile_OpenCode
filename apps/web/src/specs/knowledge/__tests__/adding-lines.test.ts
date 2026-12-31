/** EAS-4: the line of one place: what a page that was loaded anew finds again, what another tab does, and what went with a tab that was closed. */
import { describe, expect, test } from 'bun:test'
import { filesWait } from '../../../shell/unsent-files'
import { KEPT_PREFIX, ownLine, PlaceLine, type PlaceLineDeps } from '../adding/lines'
import { AddingServer, many, offline, ORG, PROJECT, until } from './fixtures/adding-server'

const INTO = { projectId: PROJECT, folderId: null }
const memory = () => {
  const kept = new Map<string, string>()
  return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }
}
function browser() {
  const server = new AddingServer()
  const storage = memory()
  const there = new Set<string>()
  let time = Date.parse('2026-12-30T10:00:00.000Z')
  const tab = (name: string, deps: Partial<PlaceLineDeps> = {}) => new PlaceLine(server.client as never, ORG, 'who:org:project', { ...server.deps, storage, tab: name, sayHere: (one) => void there.add(one), tabsThere: async () => there, now: () => time, ...deps })
  const states = (place: PlaceLine) => place.line.snapshot().entries.map((e) => e.state)
  return { server, storage, there, tab, states, later: (ms: number) => void (time += ms) }
}

describe('a page that was loaded anew', () => {
  test('finds what was sent, and no names were kept in the browser for it', async () => {
    const { server, storage, tab, states } = browser()
    const first = tab('one')
    first.line.add(many(20, ['Old']), INTO, { recordings: false })
    await until(() => states(first).filter((s) => s === 'sent').length === 20)
    const [[key, kept]] = [...storage.kept] as [[string, string]]
    expect(key).toStartWith(KEPT_PREFIX)
    expect(kept).not.toContain('file 0')
    expect(kept).not.toContain('Old')
    const again = tab('one, loaded anew')
    await until(() => states(again).length === 20)
    expect(again.line.snapshot().entries.map((e) => e.name)).toEqual(server.stored.map((s) => s.file.name))
    expect(again.line.isUnsent()).toBe(false)
  })

  test('says which files were ready by then: the page has read them itself and does not ask for its lists again', async () => {
    const { server, tab, states } = browser()
    const first = tab('one')
    first.line.add(many(8), INTO, { recordings: false })
    await until(() => states(first).filter((s) => s === 'sent').length === 8)
    expect(first.line.snapshot().entries.some((e) => e.isEarlier)).toBe(false)
    server.stored.forEach(({ file }, i) => (file.status = i < 6 ? 'ready' : 'processing'))
    const again = tab('one, loaded anew')
    await until(() => states(again).length === 8)
    expect(again.line.snapshot().entries.filter((e) => e.isEarlier).map((e) => e.name)).toEqual(server.stored.slice(0, 6).map((s) => s.file.name))
    // what another tab adds from now on is news, and so is a change of one that was there
    first.line.add(many(1, ['New']), INTO, { recordings: false })
    await until(() => states(first).filter((s) => s === 'sent').length === 9)
    server.stored[0]!.file.updatedAt = '2026-12-31T10:00:00.000Z'
    await again.look()
    expect(again.line.snapshot().entries.filter((e) => e.isEarlier).map((e) => e.name)).toEqual(server.stored.slice(1, 6).map((s) => s.file.name))
  })

  test('after a day it is news no more', async () => {
    const { tab, states, later } = browser()
    const first = tab('one')
    first.line.add(many(6), INTO, { recordings: false })
    await until(() => states(first).filter((s) => s === 'sent').length === 6)
    later(25 * 60 * 60 * 1000)
    const again = tab('two')
    await again.look()
    expect(states(again)).toEqual([])
  })

  test('nothing is kept once the person has closed the list', async () => {
    const { server, storage, tab, states } = browser()
    const place = tab('one')
    place.line.add(many(6), INTO, { recordings: false })
    await until(() => states(place).filter((s) => s === 'sent').length === 6)
    for (const { file } of server.stored) file.status = 'ready'
    place.line.clear()
    expect(storage.kept.size).toBe(0)
  })
})

describe('files that are in the hands of a tab', () => {
  test('that is there are being sent by it; of one that was closed they are lost, until the person has read it', async () => {
    const { server, there, tab, states } = browser()
    const one = tab('one')
    let isHeld = true
    server.hold = async () => until(() => !isHeld, 'the end of the wait')
    one.line.add(many(30), INTO, { recordings: false })
    await until(() => states(one).includes('sending'))
    expect(there.has('one')).toBe(true)
    const two = tab('two')
    await two.look()
    expect(two.snapshot()).toEqual({ sending: 30, lost: 0 })
    // the first is closed: its lock goes with it
    there.delete('one')
    await two.look()
    expect(two.snapshot()).toEqual({ sending: 0, lost: 30 })
    await two.forgetLost()
    expect(two.snapshot()).toEqual({ sending: 0, lost: 0 })
    isHeld = false
  })

  test('adding the same folder again after that sends only what is missing', async () => {
    const { server, there, tab, states } = browser()
    const one = tab('one')
    let left = 12
    server.before = (what) => {
      if (what === 'put' && left-- <= 0) throw offline()
    }
    one.line.add(many(30, ['Old']), INTO, { recordings: false })
    await until(() => one.line.snapshot().pause === 'away' && server.here.length === 12)
    there.delete('one')
    // the tab is gone with everything in it
    one.line.stop()
    server.before = () => {}
    server.puts.length = 0
    const two = tab('two')
    await until(() => states(two).length >= 12)
    two.line.add(many(30, ['Old']), INTO, { recordings: false })
    await until(() => !two.line.isUnsent() && server.here.length === 30)
    expect(server.puts).toHaveLength(18)
    expect(server.stored).toHaveLength(30)
  })
})

test('a browser without room or without storage loses nothing but this', async () => {
  const { server } = browser()
  const broken = { getItem: () => 'not json', setItem: () => {}, removeItem: () => {} }
  const place = new PlaceLine(server.client as never, ORG, 'k', { ...server.deps, storage: broken, tab: 'one', sayHere: () => {}, tabsThere: async () => null })
  place.line.add(many(3), INTO, { recordings: false })
  await until(() => server.here.length === 3)
})

test('the sign-in page can say that files wait in this tab, as long as they do', async () => {
  const server = new AddingServer()
  const line = ownLine(server.client as never, ORG, server.deps)
  expect(filesWait()).toBe(false)
  line.add(many(6), INTO, { recordings: false })
  await until(() => filesWait())
  await until(() => line.snapshot().entries.every((e) => e.state === 'sent'))
  expect(filesWait()).toBe(false)
})
