import { describe, expect, test } from 'bun:test'
import { Leaving, type LeavingWindow } from '../leaving'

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
