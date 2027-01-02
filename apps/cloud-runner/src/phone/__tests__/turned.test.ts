import { describe, expect, test } from 'bun:test'
import { asHeld, onGlass } from '../turned.ts'
import type { PhoneScreen } from '../tree.ts'

const GLASS = { width: 720, height: 1280 }

describe('a phone on its side', () => {
  test('each corner of its picture lies on the corner of its glass that is there', () => {
    // Held upright, then turned to the left: what was the right edge is at the top now
    expect(onGlass({ x: 0, y: 0 }, 0, GLASS)).toEqual({ x: 0, y: 0 })
    expect(onGlass({ x: 0, y: 0 }, 1, GLASS)).toEqual({ x: 719, y: 0 })
    expect(onGlass({ x: 1279, y: 0 }, 1, GLASS)).toEqual({ x: 719, y: 1279 })
    expect(onGlass({ x: 0, y: 719 }, 1, GLASS)).toEqual({ x: 0, y: 0 })
    expect(onGlass({ x: 0, y: 0 }, 2, GLASS)).toEqual({ x: 719, y: 1279 })
    expect(onGlass({ x: 0, y: 0 }, 3, GLASS)).toEqual({ x: 0, y: 1279 })
    expect(onGlass({ x: 1279, y: 719 }, 3, GLASS)).toEqual({ x: 719, y: 0 })
  })

  test('every pixel of the picture has one of its own on the glass, whichever way it is held', () => {
    const small = { width: 3, height: 5 }
    for (const quarters of [0, 1, 2, 3]) {
      const [across, down] = quarters % 2 === 0 ? [3, 5] : [5, 3]
      const places = Array.from({ length: across * down }, (_, i) => onGlass({ x: i % across, y: Math.floor(i / across) }, quarters, small))
      expect(new Set(places.map(({ x, y }) => `${x},${y}`)).size).toBe(15)
      expect(places.every(({ x, y }) => x >= 0 && x < 3 && y >= 0 && y < 5)).toBe(true)
    }
  })

  test('an app that does not turn with it: its parts are said where the picture shows them', () => {
    const upright: PhoneScreen = { app: 'com.example.game', quarters: 0, elements: [{ ref: '@e1', role: 'button', name: 'Play', app: 'com.example.game', box: { left: 20, top: 100, right: 220, bottom: 180 } }] }
    expect(asHeld(upright, 0, GLASS)).toBe(upright)
    // The top of the glass is at the left now, and its left edge at the bottom
    const { box } = asHeld(upright, 1, GLASS).elements[0]!
    expect(box).toEqual({ left: 100, top: 500, right: 180, bottom: 700 })
    // A touch in its middle lands in its middle on the glass
    expect(onGlass({ x: 140, y: 600 }, 1, GLASS)).toEqual({ x: 119, y: 140 })
    // A game that lies on its side while the phone is held upright
    const wide: PhoneScreen = { ...upright, quarters: 1, elements: [{ ...upright.elements[0]!, box: { left: 100, top: 500, right: 180, bottom: 700 } }] }
    expect(asHeld(wide, 0, GLASS).elements[0]!.box).toEqual({ left: 20, top: 100, right: 220, bottom: 180 })
    for (const from of [0, 1, 2, 3]) {
      for (const to of [0, 1, 2, 3]) {
        const there = asHeld({ ...upright, quarters: from }, to, GLASS)
        expect(asHeld(there, from, GLASS).elements).toEqual(upright.elements)
      }
    }
  })
})
