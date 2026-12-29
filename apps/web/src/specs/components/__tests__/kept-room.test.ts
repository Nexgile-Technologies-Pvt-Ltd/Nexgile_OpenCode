import { describe, expect, it } from 'bun:test'
import { keepRoom, ROOMS_KEY, roomOf } from '../kept-room'

function storage(kept?: string) {
  const all = new Map<string, string>(kept === undefined ? [] : [[ROOMS_KEY, kept]])
  return { all, getItem: (key: string) => all.get(key) ?? null, setItem: (key: string, value: string) => void all.set(key, value) }
}

describe('the room of a part that is still read', () => {
  it('is as high as the last time at about this width, and unknown at another', () => {
    const own = storage()
    keepRoom('waits:a/B', 640.4, 233.6, own)
    expect(roomOf('waits:a/B', 640, own)).toBe(234)
    expect(roomOf('waits:a/B', 660, own)).toBe(234)
    expect(roomOf('waits:a/B', 700, own)).toBeNull()
    expect(roomOf('waits:a/C', 640, own)).toBeNull()
  })

  it('is what it was last, and a hundred parts are kept at most: the oldest go', () => {
    const own = storage()
    keepRoom('first', 640, 100, own)
    for (let i = 0; i < 99; i++) keepRoom(`part ${i}`, 640, 100, own)
    keepRoom('first', 640, 200, own)
    keepRoom('new', 640, 100, own)
    expect(roomOf('first', 640, own)).toBe(200)
    expect(roomOf('part 0', 640, own)).toBeNull()
    expect(roomOf('part 1', 640, own)).toBe(100)
    expect(JSON.parse(own.all.get(ROOMS_KEY)!)).toHaveLength(100)
  })

  it('is none for a part that had nothing to say, also where it had something before', () => {
    const own = storage()
    keepRoom('empty', 640, 0, own)
    expect(own.all.size).toBe(0)
    keepRoom('other', 640, 50, own)
    keepRoom('empty', 640, 100, own)
    keepRoom('empty', 640, 0, own)
    expect(roomOf('empty', 640, own)).toBeNull()
    expect(roomOf('other', 640, own)).toBe(50)
  })

  it('reads nothing that it did not write itself', () => {
    for (const odd of ['', '{', '{}', '[1]', '[["waits:a/B",640]]', '[["waits:a/B",640,"234"]]', '[["waits:a/B",640,-1]]', '[["waits:a/B",640,null]]']) expect(roomOf('waits:a/B', 640, storage(odd))).toBeNull()
    keepRoom('waits:a/B', 640, 100, storage('{'))
  })

  it('is unknown in a browser that refuses to keep it, and nothing else happens', () => {
    const refuses = { getItem: () => { throw new Error('refused') }, setItem: () => { throw new Error('full') } }
    expect(roomOf('waits:a/B', 640, refuses)).toBeNull()
    expect(() => keepRoom('waits:a/B', 640, 100, refuses)).not.toThrow()
    expect(roomOf('waits:a/B', 640, null)).toBeNull()
  })
})
