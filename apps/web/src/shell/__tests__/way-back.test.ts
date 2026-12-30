/** HLP: from the settings of an organisation back to the project that somebody came from (`way-back.ts`). */
import { describe, expect, test } from 'bun:test'
import { noteWayBack, WAY_BACK_KEY, WAY_BACK_MAX_AGE_MS, wayBackTo, wayBackWords } from '../way-back'

const kept = () => {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) }
}
const REPOSITORIES = '/o/acme/specs/SHOP/settings/repositories'
const GIT = '/o/acme/settings/git'

describe('the way back to a project', () => {
  test('it is the page they left, also from one page of the settings to the next and after the trip to GitHub', () => {
    const store = kept()
    noteWayBack('/o/acme/specs/SHOP/new?chat=1', '/o/acme/settings/ai', store, 0)
    expect(wayBackTo('acme', store, 1)).toBe('/o/acme/specs/SHOP/new?chat=1')
    noteWayBack('/o/acme/settings/ai', `${GIT}?tab=1`, store, 2)
    expect(wayBackTo('acme', store, 3)).toBe('/o/acme/specs/SHOP/new?chat=1')
  })

  test('the project itself is one, and the newest page counts', () => {
    const store = kept()
    noteWayBack(REPOSITORIES, GIT, store, 0)
    noteWayBack('/o/acme/specs/A1', GIT, store, 1)
    expect(wayBackTo('acme', store, 2)).toBe('/o/acme/specs/A1')
  })

  test.each(['/o/acme/specs', '/o/acme/specs/new', '/o/acme/specs/results', '/o/acme/home', '/account', '/o/other/specs/SHOP', '/o/acme/agents/w/SHOP'])('from %s there is none, and an older one is gone', (from) => {
    const store = kept()
    noteWayBack(REPOSITORIES, GIT, store, 0)
    noteWayBack(from, GIT, store, 1)
    expect(wayBackTo('acme', store, 2)).toBeNull()
  })

  test('a spec that is only begun is one too, and the button says what waits there (QAL-1)', () => {
    const store = kept()
    noteWayBack('/o/acme/specs/start?project=SHOP', GIT, store, 0)
    expect(wayBackTo('acme', store, 1)).toBe('/o/acme/specs/start?project=SHOP')
    for (const path of ['/o/acme/specs/start', '/o/acme/specs/start?project=SHOP']) expect(wayBackWords(path)).toEqual({ back: 'specs.start.wayBack', installed: 'specs.start.installed' })
    for (const path of [REPOSITORIES, '/o/acme/specs/START', '/o/acme/specs/SHOP/start']) expect(wayBackWords(path)).toEqual({ back: 'specs.firstSteps.wayBack', installed: 'specs.firstSteps.installed' })
  })

  test('a chat of Cowork is one too: what stands in its box waits there (QAL-1)', () => {
    const store = kept()
    for (const path of ['/o/acme/agents/open', '/o/acme/agents/open?route=allSessions']) {
      noteWayBack(path, '/o/acme/settings/ai#connect', store, 0)
      expect(wayBackTo('acme', store, 1)).toBe(path)
      expect(wayBackWords(path)).toEqual({ back: 'specs.start.wayBack', installed: 'specs.start.installed' })
    }
    for (const path of ['/o/acme/agents', '/o/acme/agents/opened', '/o/acme/agents/new', '/o/other/agents/open']) {
      noteWayBack(path, GIT, store, 2)
      expect(wayBackTo('acme', store, 3)).toBeNull()
    }
  })

  test('it goes with the first page outside the settings', () => {
    const store = kept()
    noteWayBack(REPOSITORIES, GIT, store, 0)
    noteWayBack(GIT, '/o/acme/specs', store, 1)
    expect(store.getItem(WAY_BACK_KEY)).toBeNull()
  })

  test('another organisation has none, nor does somebody after an hour, with broken words or without a storage', () => {
    const store = kept()
    noteWayBack(REPOSITORIES, GIT, store, 0)
    expect(wayBackTo('acme2', store, 1)).toBeNull()
    expect(wayBackTo('acme', store, WAY_BACK_MAX_AGE_MS)).toBe(REPOSITORIES)
    expect(wayBackTo('acme', store, WAY_BACK_MAX_AGE_MS + 1)).toBeNull()
    for (const words of ['{', '7', '{"path":7,"at":0}', '{"path":"https://elsewhere.test/o/acme/specs/SHOP","at":0}', '{"path":"//elsewhere.test/o/acme/specs/SHOP","at":0}']) {
      store.setItem(WAY_BACK_KEY, words)
      expect(wayBackTo('acme', store, 1)).toBeNull()
    }
    noteWayBack(REPOSITORIES, GIT, null)
    expect(wayBackTo('acme', null)).toBeNull()
    const full = { ...kept(), setItem: () => { throw new Error('QuotaExceededError') } }
    expect(() => noteWayBack(REPOSITORIES, GIT, full)).not.toThrow()
  })
})
