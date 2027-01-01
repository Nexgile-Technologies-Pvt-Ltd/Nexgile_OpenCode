import { describe, expect, test } from 'bun:test'
import { BOX } from '../arrange.ts'
import { aroundOf } from '../near.ts'
import { type MapBox, type MapLine, sceneOf } from '../scene.ts'
import { alongAt, wayOf } from '../shapes.ts'

const keys = (count: number): string[] => Array.from({ length: count }, (_, i) => `b${i}`)
const boxOf = (key: string): MapBox => ({ key, icon: 'box', title: key, under: '', state: 'plain' })
/** Every second line goes to the middle, the others come from it. */
const lineOf = (key: string, at: number): MapLine => ({ key: `l${at}`, ...(at % 2 === 0 ? { from: 'a', to: key } : { from: key, to: 'a' }), state: 'plain', nth: 0, of: 1 })
function seen(count: number) {
  const others = keys(count)
  const { places, gates, first } = aroundOf('a', others)
  return { first, scene: sceneOf({ boxes: ['a', ...others].map(boxOf), lines: others.map(lineOf), places, gates }) }
}

describe('one box with what is around it', () => {
  test('the middle stays where it is, and the first four stand beside it', () => {
    const { scene, first } = seen(9)
    expect(first).toEqual(['a', 'b0', 'b1', 'b2', 'b3'])
    expect(scene.box.get('a')).toMatchObject({ x: 0, y: 0 })
    const far = (key: string): number => Math.abs(scene.box.get(key)!.y)
    for (const key of first.slice(1)) expect(far(key)).toBe(Math.min(...keys(9).map(far)))
    expect(seen(0).scene.boxes.length).toBe(1)
    expect(seen(0).first).toEqual(['a'])
  })
  test('none lies on another one, and two beside each other are all that is wide', () => {
    for (const count of [1, 2, 3, 4, 5, 7, 12, 61]) {
      const { boxes, edges } = seen(count).scene
      boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(Math.abs(a.x - b.x) >= BOX.width + 20 || Math.abs(a.y - b.y) >= BOX.height + 20, `${count}: ${a.key} ${b.key}`).toBe(true)))
      expect(edges.right - edges.left).toBeLessThan(400)
    }
  })
  test('each line goes from the middle to its box, and lies under no other one', () => {
    for (const count of [1, 2, 3, 4, 5, 6, 7, 13, 40]) {
      const { scene } = seen(count)
      expect(scene.lines.length).toBe(count)
      for (const line of scene.lines) {
        const way = wayOf(line, 1)
        expect(way, `${count}: ${line.key}`).not.toBeNull()
        const own = line.from === 'a' ? line.b : line.a
        for (let part = 0; part <= 1; part += 0.05) {
          const { x, y } = alongAt(way!, part)
          const under = scene.boxes.filter((box) => box !== own && box.key !== 'a' && Math.abs(box.x - x) < BOX.width / 2 + 2 && Math.abs(box.y - y) < BOX.height / 2 + 2)
          expect(under.map(({ key }) => key), `${count}: ${line.key}`).toEqual([])
        }
        const end = line.from === 'a' ? way![2] : way![0]
        expect(Math.abs(end.x - own.x) <= BOX.width / 2 && Math.abs(end.y - own.y) <= BOX.height / 2).toBe(true)
      }
    }
  })
})
