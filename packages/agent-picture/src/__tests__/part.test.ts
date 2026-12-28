import { describe, expect, test } from 'bun:test'
import { arrange } from '../arrange.ts'
import { partOfPicture } from '../part.ts'
import { pictureOf } from '../picture.ts'

const step = (id: string, more: object = {}) => ({ id, title: id, kind: 'data', ...more })
const picture = pictureOf('', {
  id: 'w', title: 'W',
  steps: [
    step('a'), step('b'), step('c'),
    step('which', { kind: 'choose', branches: [{ id: 'left', title: 'Left', steps: [step('l1', { on_failure: { steps: [step('sorry')], then: 'stop' } }), step('l2')] }, { id: 'right', title: 'Right', steps: [step('r1')] }], otherwise: { steps: [] } }),
    step('d', { after: ['b', 'which'] }),
  ],
  on_failure: { steps: [step('last-words')] },
})
const partWith = (...ids: string[]) => partOfPicture(picture, ({ id }) => ids.includes(id))
const linksOf = ({ main }: typeof picture) => main.links.map(({ from, to }) => `${from} ${to}`).sort()

describe('a part of a picture', () => {
  test('with every step it is the whole one, but for a branch without a step', () => {
    const all = partOfPicture(picture, () => true)
    expect(all.steps.map(({ key }) => key)).toEqual(picture.steps.map(({ key }) => key))
    expect([all.main.links, all.failure?.steps.length]).toEqual([picture.main.links, 1])
    expect(all.steps.find(({ id }) => id === 'which')!.lanes.map(({ title }) => title)).toEqual(['Left', 'Right'])
  })

  test('has the steps that are asked for in the order of the file, with those around them', () => {
    expect(partWith('l1', 'd').steps.map(({ id }) => id)).toEqual(['which', 'l1', 'd'])
    expect(partWith('sorry').steps.map(({ id }) => id)).toEqual(['which', 'l1', 'sorry'])
    const [which] = partWith('r1').main.steps
    expect([which!.lanes.map(({ title }) => title), which!.key, partWith('r1').failure]).toEqual([['Right'], 'steps.3', null])
  })

  test('has lines past what is left out', () => {
    // b and c are gone: a leads to the choice, and to d, which came after b
    expect(linksOf(partWith('a', 'l1', 'd'))).toEqual(['steps.0 steps.3', 'steps.0 steps.4', 'steps.3 steps.4'])
    expect(linksOf(partWith('a'))).toEqual([])
    expect(partWith()).toMatchObject({ steps: [], failure: null })
  })

  test('is arranged like any other, and is smaller', () => {
    const [whole, part] = [arrange(picture), arrange(partWith('a', 'l1', 'd'))]
    expect(part.steps.map(({ step: { id } }) => id).sort()).toEqual(['a', 'd', 'l1', 'which'])
    expect(part.width).toBeLessThan(whole.width)
    expect(arrange(partWith()).steps).toEqual([])
  })

  test('leaves the picture as it was', () => {
    const before = JSON.stringify(picture)
    partWith('l1')
    expect(JSON.stringify(picture)).toBe(before)
  })
})
