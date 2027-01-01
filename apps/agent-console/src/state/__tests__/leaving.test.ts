import { describe, expect, test } from 'bun:test'
import { Connection } from '../connection.ts'
import { Leaving, type LeavingWindow } from '../leaving.ts'

const soon = (ms: number) => new Promise((done) => setTimeout(done, ms))

function world(longestMs = 60_000) {
  const window = Object.assign(new EventTarget(), { navigation: new EventTarget() })
  const leaving = new Leaving(window as unknown as LeavingWindow, longestMs)
  return {
    leaving,
    goes: (more: { sameDocument?: boolean; downloadRequest?: string | null } = {}) => {
      const { sameDocument = false, downloadRequest = null } = more
      window.navigation.dispatchEvent(Object.assign(new Event('navigate'), { destination: { sameDocument }, downloadRequest }))
    },
    happens: (name: string, more: object = {}) => window.dispatchEvent(Object.assign(new Event(name), more)),
  }
}

describe('whether a link leads the person away', () => {
  test('another page does; another address of this one and a file to keep do not', () => {
    const { leaving, goes } = world()
    expect(leaving.isNow).toBe(false)
    goes({ sameDocument: true })
    goes({ downloadRequest: 'costs.csv' })
    goes({ downloadRequest: '' })
    expect(leaving.isNow).toBe(false)
    goes()
    expect(leaving.isNow).toBe(true)
    leaving.close()
    goes()
    expect(leaving.isNow).toBe(false)
  })

  test('what waits runs once they stay: after the time, with the key that stops a browser, and when the page is shown again', async () => {
    const heard: string[] = []
    const first = world(20)
    first.leaving.whenHere(() => heard.push('at once'))
    expect(heard).toEqual(['at once'])
    first.goes()
    first.leaving.whenHere(() => heard.push('after the time'))
    first.leaving.whenHere(() => heard.push('taken back'))()
    await soon(5)
    // a second link while the first one is waited for begins the time anew
    first.goes()
    expect(heard).toHaveLength(1)
    await soon(40)
    expect(heard).toEqual(['at once', 'after the time'])

    for (const [name, more, isHere] of [['keydown', { key: 'a' }, false], ['keydown', { key: 'Escape' }, true], ['pageshow', {}, true]] as const) {
      const { leaving, goes, happens } = world()
      goes()
      let ran = 0
      leaving.whenHere(() => ran++)
      happens(name, more)
      happens(name, more)
      expect([name, ran, leaving.isNow]).toEqual([name, isHere ? 1 : 0, !isHere])
      leaving.close()
    }
  })

  test('without a window, and in a browser that does not tell it, nobody ever leaves', () => {
    for (const window of [undefined, new EventTarget() as unknown as LeavingWindow]) {
      const leaving = new Leaving(window)
      expect(leaving.isNow).toBe(false)
      let ran = 0
      leaving.whenHere(() => ran++)
      expect(ran).toBe(1)
      leaving.close()
    }
  })
})

describe('an answer that is broken off because the person leaves', () => {
  const WELL = { reached: true, signedOut: false, build: 'b1' }
  const AWAY = { reached: false, signedOut: false, build: null }

  test('nothing is called away, and it is asked for again: who stays gets it, and who goes does not miss it', async () => {
    let backs = 0
    const connection: Connection = new Connection({ build: 'b1', firstMs: 2, longestMs: 4, isLeaving: () => true, probe: async () => connection.heard(WELL) })
    connection.onBack(() => backs++)
    connection.heard(AWAY)
    connection.heard(AWAY)
    expect(connection.get().awaySince).toBeNull()
    await soon(30)
    expect([connection.get().awaySince, backs]).toEqual([null, 1])
    // and that was all
    await soon(30)
    expect(backs).toBe(1)
    connection.close()
  })

  test('a Runtime that is really away is called so as soon as the person stays', async () => {
    let isLeaving = true
    const connection: Connection = new Connection({ build: 'b1', firstMs: 2, longestMs: 4, now: () => 7, isLeaving: () => isLeaving, probe: async () => connection.heard(AWAY) })
    connection.heard(AWAY)
    await soon(30)
    expect(connection.get().awaySince).toBeNull()
    isLeaving = false
    await soon(30)
    expect(connection.get().awaySince).toBe(7)
    connection.close()
  })

  test('what was away before somebody leaves stays away', () => {
    let isLeaving = false
    const connection = new Connection({ build: 'b1', firstMs: 60_000, now: () => 7, isLeaving: () => isLeaving, probe: async () => undefined })
    connection.heard(AWAY)
    isLeaving = true
    connection.heard(AWAY)
    expect(connection.get().awaySince).toBe(7)
    connection.heard(WELL)
    expect(connection.get().awaySince).toBeNull()
    connection.close()
  })
})
