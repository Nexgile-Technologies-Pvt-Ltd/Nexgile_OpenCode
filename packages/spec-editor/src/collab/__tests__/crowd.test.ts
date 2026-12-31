/** The pace of a crowd: many open pages hear of a change, and do not all ask the server at the same moment. */
import { describe, expect, test } from 'bun:test'
import { CROWD_ELSEWHERE_GAP_MAX_MS, CROWD_ELSEWHERE_GAP_MS, CROWD_GAP_MAX_MS, CROWD_GAP_MS, CROWD_SPREAD_MAX_MS, CROWD_SPREAD_MS, CROWD_TYPING_GAP_MAX_MS, CROWD_TYPING_GAP_MS, crowdPace, type CrowdClock, type Heard } from '../crowd.ts'
import type { ProjectEvent } from '../events.ts'

const event = (id: number, over: Partial<ProjectEvent> = {}): ProjectEvent => ({ id: String(id), type: 'work_item.changed', verb: 'specs.work_item.updated', objectType: 'work_item', objectId: `item-${id}`, at: '2026-12-29T09:00:00.000Z', ...over })
const typed = (id: number, documentId = 'doc-1') => event(id, { type: 'document.changed', verb: 'specs.document.changed', objectType: 'document', objectId: documentId, documentId })

/** A clock that a test moves; `chance` is what `random` answers. */
function world(chance = 0.5, isElsewhere = false) {
  let now = 1_000_000
  const timers = new Set<{ at: number; run: () => void }>()
  const told: Array<{ at: number; what: string }> = []
  const clock: CrowdClock & { chance: number } = {
    chance,
    now: () => now,
    after(ms, run) {
      const timer = { at: now + ms, run }
      timers.add(timer)
      return () => timers.delete(timer)
    },
    random: () => clock.chance,
  }
  const start = now
  const pace = crowdPace((what: Heard) => void told.push({ at: now - start, what: what === null ? 'agents' : what.id }), clock, isElsewhere)
  const pass = (ms: number) => {
    const until = now + ms
    for (;;) {
      const next = [...timers].filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0]
      if (!next) break
      timers.delete(next)
      now = next.at
      next.run()
    }
    now = until
  }
  return { clock, pace, pass, told, timers, ids: () => told.map((t) => t.what) }
}

describe('crowdPace', () => {
  test('while few pages are open everything is told at once, however fast it comes', () => {
    const w = world()
    for (let i = 1; i <= 20; i++) w.pace.hear(typed(i, `doc-${i}`), undefined)
    w.pace.hear(null, undefined)
    expect(w.ids()).toEqual([...Array.from({ length: 20 }, (_, i) => String(i + 1)), 'agents'])
    expect(w.timers.size).toBe(0)
  })

  test('in a crowd each page tells the first change at its own moment, the last one after 80 ms for each page', () => {
    for (const [chance, at] of [[0, 0], [0.25, 1000], [0.999, 3996]] as const) {
      const w = world(chance)
      w.pace.hear(event(1), 50)
      w.pass(50 * CROWD_SPREAD_MS)
      expect(w.told).toEqual([{ at, what: '1' }])
    }
    // a page of a company of five hundred waits five seconds at most
    const many = world(1)
    many.pace.hear(event(1), 500)
    many.pass(CROWD_SPREAD_MAX_MS - 1)
    expect(many.told).toEqual([])
    many.pass(1)
    expect(many.ids()).toEqual(['1'])
  })

  test('what comes while a change waits is told with it, in its order, the same change of the same thing once', () => {
    const w = world(0.5)
    w.pace.hear(event(1), 50)
    w.pace.hear(event(2), 50)
    w.pass(100)
    w.pace.hear(event(3, { objectId: 'item-1' }), 50)
    // another change of the same item is another matter
    w.pace.hear(event(4, { objectId: 'item-2', verb: 'specs.work_item.deleted' }), 50)
    w.pass(10_000)
    expect(w.told.map((t) => t.at)).toEqual([2000, 2000, 2000])
    expect(w.ids()).toEqual(['2', '3', '4'])
  })

  test('after it has told something a page keeps the next for 150 ms for each page, ten seconds at most, however much happens', () => {
    for (const [pages, gap] of [[10, 10 * CROWD_GAP_MS], [50, 50 * CROWD_GAP_MS], [100, CROWD_GAP_MAX_MS], [500, CROWD_GAP_MAX_MS]] as const) {
      const w = world(0)
      for (let i = 1; i <= 600; i++) {
        w.pace.hear(event(i), pages)
        w.pass(100)
      }
      w.pass(60_000)
      const moments = [...new Set(w.told.map((t) => t.at))]
      expect(moments.length).toBe(Math.floor(59_900 / gap) + 2)
      for (const [i, at] of moments.entries()) if (i > 0) expect(at - moments[i - 1]!).toBe(gap)
      // and nothing is lost
      expect(w.ids()).toEqual(Array.from({ length: 600 }, (_, i) => String(i + 1)))
    }
  })

  test('after a quiet time the next change waits only for its own moment again', () => {
    const w = world(0)
    w.pace.hear(event(1), 50)
    w.pass(60_000)
    w.pace.hear(event(2), 50)
    w.pass(0)
    expect(w.told).toEqual([{ at: 0, what: '1' }, { at: 60_000, what: '2' }])
  })

  test('text that is typed waits longer, and is told with whatever else comes earlier', () => {
    const w = world(0)
    w.pace.hear(typed(1), 20)
    w.pass(0)
    expect(w.ids()).toEqual(['1'])
    w.pass(1000)
    w.pace.hear(typed(2), 20)
    w.pace.hear(typed(3, 'doc-2'), 20)
    w.pass(20 * CROWD_TYPING_GAP_MS - 1001)
    expect(w.ids()).toEqual(['1'])
    w.pass(1)
    expect(w.ids()).toEqual(['1', '2', '3'])
    // an approval does not wait for the text; the text goes with it
    w.pace.hear(typed(4), 20)
    w.pass(3000)
    w.pace.hear(event(5), 20)
    w.pass(20 * CROWD_GAP_MS - 3000)
    expect(w.ids()).toEqual(['1', '2', '3', '4', '5'])
    const many = world(0)
    many.pace.hear(typed(1), 1000)
    many.pass(0)
    many.pace.hear(typed(2), 1000)
    many.pass(CROWD_TYPING_GAP_MAX_MS - 1)
    expect(many.ids()).toEqual(['1'])
    many.pass(1)
    expect(many.ids()).toEqual(['1', '2'])
  })

  test('text does not put off what waited for less', () => {
    const w = world(0)
    w.pace.hear(event(1), 100)
    w.pass(0)
    w.pace.hear(event(2), 100)
    w.pace.hear(typed(3), 100)
    w.pass(CROWD_GAP_MAX_MS)
    expect(w.told.map((t) => [t.what, t.at])).toEqual([['1', 0], ['2', CROWD_GAP_MAX_MS], ['3', CROWD_GAP_MAX_MS]])
    expect(w.timers.size).toBe(0)
  })

  test('what happens elsewhere waits three times as long, also the first of it: the page has just read everything', () => {
    for (const [pages, gap] of [[10, 10 * CROWD_ELSEWHERE_GAP_MS], [40, 40 * CROWD_ELSEWHERE_GAP_MS], [200, CROWD_ELSEWHERE_GAP_MAX_MS]] as const) {
      const w = world(0, true)
      for (let i = 1; i <= 100; i++) {
        w.pace.hear(event(i), pages)
        w.pass(1000)
      }
      w.pass(60_000)
      const moments = [...new Set(w.told.map((t) => t.at))]
      expect(moments).toEqual(Array.from({ length: Math.ceil(100_000 / gap) }, (_, i) => (i + 1) * gap))
      expect(w.ids()).toEqual(Array.from({ length: 100 }, (_, i) => String(i + 1)))
    }
    // while few pages are open there is no difference
    const few = world(0, true)
    few.pace.hear(event(1), undefined)
    expect(few.ids()).toEqual(['1'])
  })

  test('a change of the person\'s own is told at once, with all that waited before it', () => {
    const w = world(0.5)
    w.pace.hear(event(1), 50)
    w.pace.hear(event(2), undefined)
    expect(w.told).toEqual([{ at: 0, what: '1' }, { at: 0, what: '2' }])
    w.pass(60_000)
    expect(w.told.length).toBe(2)
  })

  test('what agents do waits like any other change, and once however often it changed', () => {
    const w = world(0)
    for (let i = 0; i < 100; i++) {
      w.pace.hear(null, 100)
      w.pass(1000)
    }
    w.pass(60_000)
    expect(w.told.length).toBe(11)
  })

  test('nothing is told after the end', () => {
    const w = world(0.5)
    w.pace.hear(event(1), 50)
    w.pace.close()
    w.pass(60_000)
    expect(w.told).toEqual([])
    expect(w.timers.size).toBe(0)
  })

  test('all pages together ask about as often, however many they are', () => {
    // a minute in which something happens each second
    const perSecond = (pages: number) => {
      let tells = 0
      for (let page = 0; page < pages; page++) {
        const w = world((page + 0.5) / pages)
        for (let second = 0; second < 60; second++) {
          w.pace.hear(event(second), pages)
          w.pass(1000)
        }
        tells += new Set(w.told.map((t) => t.at)).size
      }
      return tells / 60
    }
    for (const pages of [10, 25, 50]) {
      expect(perSecond(pages)).toBeGreaterThan(3)
      expect(perSecond(pages)).toBeLessThan(8)
    }
  })
})
