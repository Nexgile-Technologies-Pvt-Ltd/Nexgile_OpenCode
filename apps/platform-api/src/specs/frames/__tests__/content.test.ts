/** DSI-5 (#1099): what is kept of a frame, and what counts as a change of it. */
import { describe, expect, test } from 'bun:test'
import type { FrameDifference } from '@nexgile/platform-client'
import { draw, moveBy, type FigmaNode } from '../../../../test/fakes/fake-figma.ts'
import { frameContentOf, frameDifferences, frameOutline, isFrame, isReady, NEAR_PX, PARTS_MAX, sizeOf } from '../content.ts'

/** A made-up page to pay on, at another place of the page than the corner. */
function checkout(): FigmaNode {
  return draw.frame('Pay', [400, 200, 375, 667], [
    draw.text('Pay by card', [424, 224, 200, 24], { name: 'Title' }),
    draw.frame('Card', [424, 264, 327, 200], [
      draw.text('Card number', [440, 280, 120, 20]),
      draw.instance('Field', { State: 'Default' }, [440, 304, 295, 44], [draw.rectangle('Line', [440, 304, 295, 44]), draw.text('1234', [452, 316, 80, 20])]),
      draw.text('Valid until', [440, 360, 120, 20]),
      draw.rectangle('Lock', [700, 380, 16, 16], '#9ca3af'),
    ]),
    draw.instance('Button', { State: 'Enabled', Size: 'L' }, [424, 600, 327, 48], [draw.text('Pay now', [540, 612, 90, 24])]),
  ])
}
const at = (root: FigmaNode, name: string): FigmaNode => {
  const find = (n: FigmaNode): FigmaNode | null => (n.name === name || n.characters === name ? n : ((n.children ?? []) as FigmaNode[]).reduce<FigmaNode | null>((found, c) => found ?? find(c), null))
  const found = find(root)
  if (!found) throw new Error(`no ${name}`)
  return found
}
/** What a change of the frame is told as. */
function told(change: (root: FigmaNode) => void, from = checkout()): Array<Partial<FrameDifference>> {
  const now = structuredClone(from)
  change(now)
  return frameDifferences(frameContentOf(from), frameContentOf(now))
}
const said = (change: (root: FigmaNode) => void) => told(change).map((d) => [d.what, d.part, d.before, d.after])

describe('what is kept', () => {
  test('words, components with their states, and places in what they lie in', () => {
    const root = checkout()
    const content = frameContentOf(root, {
      components: { 'component:Button': { name: 'State=Enabled, Size=L', componentSetId: 's1' } },
      componentSets: { s1: { name: 'Main button' } },
    })
    expect([content.name, content.type, content.cut, sizeOf(content)]).toEqual(['Pay', 'FRAME', false, { width: 375, height: 667 }])
    expect(content.parts.map((p) => [p.kind, p.name, p.in])).toEqual([
      ['part', 'Pay', -1], ['text', 'Title', 0], ['part', 'Card', 0], ['text', 'Card number', 2], ['component', 'Field', 2], ['part', 'Line', 4], ['text', '1234', 4], ['text', 'Valid until', 2], ['part', 'Lock', 2], ['component', 'Button', 0], ['text', 'Pay now', 9],
    ])
    expect(content.parts[9]).toMatchObject({ component: 'Main button', props: { State: 'Enabled', Size: 'L' }, box: [24, 400, 327, 48] })
    expect(content.parts[1]!.text).toBe('Pay by card')
  })

  test('a variant that is named itself has its states; text properties are the text part\'s own', () => {
    const set: FigmaNode = { ...draw.frame('Toggle', [0, 0, 200, 60]), type: 'COMPONENT_SET', children: [{ ...draw.frame('State=On, Size=S', [8, 8, 40, 24]), type: 'COMPONENT' }] }
    expect(frameContentOf(set).parts[1]).toMatchObject({ kind: 'component', component: 'Toggle', props: { State: 'On', Size: 'S' } })
    const button = draw.instance('Button', { State: 'Enabled' }, [0, 0, 10, 10])
    button.componentProperties['Label#12:3'] = { type: 'TEXT', value: 'Pay' }
    button.componentProperties['Has icon#12:4'] = { type: 'BOOLEAN', value: true }
    expect(frameContentOf(draw.frame('F', [0, 0, 20, 20], [button])).parts[1]!.props).toEqual({ State: 'Enabled', 'Has icon': 'true' })
  })

  test('hidden parts are left out, a credential is not kept, and a very large frame is cut and says so', () => {
    const root = draw.frame('F', [0, 0, 100, 100], [draw.text('Seen', [0, 0, 10, 10]), draw.text('Hidden', [0, 0, 10, 10], { visible: false }), draw.text('key AKIAIOSFODNN7EXAMPLE end', [0, 0, 10, 10])])
    const content = frameContentOf(root)
    expect(content.parts.map((p) => p.text)).toEqual([undefined, 'Seen', expect.not.stringContaining('AKIAIOSFODNN7EXAMPLE')])
    const many = draw.frame('Many', [0, 0, 100, 100], Array.from({ length: PARTS_MAX + 10 }, () => draw.rectangle('R', [0, 0, 5, 5])))
    const cut = frameContentOf(many)
    expect([cut.parts.length, cut.cut]).toEqual([PARTS_MAX, true])
    expect(cut.parts.length).toBe(4000)
  })

  test('a frame is one that can be shown, and ready when a designer says so', () => {
    expect(['FRAME', 'SECTION', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'GROUP'].every((type) => isFrame({ type }))).toBe(true)
    expect(['TEXT', 'CANVAS', 'RECTANGLE', 'DOCUMENT'].some((type) => isFrame({ type }))).toBe(false)
    expect([null, undefined, 'FRAME', []].some(isFrame)).toBe(false)
    expect([{}, { devStatus: { type: 'NONE' } }, { devStatus: { type: 'READY_FOR_DEV' } }, { devStatus: { type: 'COMPLETED' } }].map(isReady)).toEqual([false, false, true, true])
    expect(() => frameContentOf('x')).toThrow(TypeError)
  })
})

describe('what is no change', () => {
  const cases: Array<[string, (root: FigmaNode) => void]> = [
    ['the frame was moved on the page', (r) => moveBy(r, 3000, -120)],
    ['a part moved by a few pixels', (r) => moveBy(at(r, 'Lock'), NEAR_PX, -NEAR_PX)],
    ['layers were put in another order', (r) => at(r, 'Card').children.reverse()],
    ['a layer was given another name', (r) => Object.assign(at(r, 'Lock'), { name: 'Rectangle 12' })],
    ['a hidden part was added, or changed', (r) => at(r, 'Card').children.push(draw.text('Draft', [430, 400, 10, 10], { visible: false }))],
    ['a note for developers, a status or a reaction', (r) => Object.assign(r, { annotations: [{ label: 'x' }], devStatus: { type: 'READY_FOR_DEV' }, interactions: [{}] })],
    ['parts were put into a group', (r) => {
      const card = at(r, 'Card')
      const inside = card.children.splice(0, 2)
      card.children.push({ ...draw.frame('Group 3', [440, 280, 295, 68], inside, { fills: [] }), type: 'GROUP' })
    }],
    ['a part was deleted and drawn again the same way', (r) => {
      const card = at(r, 'Card')
      const lock = card.children.pop() as FigmaNode
      card.children.push({ ...lock, id: '99:9' })
    }],
    ['a paint that is not seen', (r) => at(r, 'Lock').fills.push({ type: 'SOLID', visible: false, color: { r: 1, g: 0, b: 0, a: 1 } })],
    ['numbers that differ far behind the point', (r) => Object.assign(at(r, 'Lock').fills[0].color, { r: at(r, 'Lock').fills[0].color.r + 0.00001 })],
  ]
  test.each(cases)('%s', (_what, change) => {
    expect(told(change)).toEqual([])
  })
})

describe('what is a change', () => {
  test('the words, with what they were', () => {
    expect(said((r) => Object.assign(at(r, 'Pay now'), { characters: 'Buy now' }))).toEqual([['text', 'Buy now', 'Pay now', 'Buy now']])
    expect(said((r) => Object.assign(at(r, 'Card number'), { characters: '' }))).toEqual([['text', 'Card number', 'Card number', '']])
  })

  test('a state of a component is one change, not one for each part in it', () => {
    expect(
      said((r) => {
        const field = at(r, 'Field')
        field.componentProperties.State.value = 'Error'
        field.fills[0].color.r = 1
        field.children[0].fills[0].color.g = 0
        field.children.push(draw.rectangle('Warning', [700, 310, 10, 10]))
      }),
    ).toEqual([['state', 'Field', 'State: Default', 'State: Error']])
    // the words in it are said all the same
    expect(
      said((r) => {
        at(r, 'Field').componentProperties.State.value = 'Error'
        at(r, '1234').characters = 'Wrong number'
      }),
    ).toEqual([['text', 'Wrong number', '1234', 'Wrong number'], ['state', 'Field', 'State: Default', 'State: Error']])
  })

  test('a component in a component that changes with it is no second change; alone it is one', () => {
    const from = checkout()
    at(from, 'Button').children.push(draw.instance('Spinner', { Shown: 'No' }, [440, 612, 24, 24]))
    const spin = (r: FigmaNode) => (at(r, 'Spinner').componentProperties.Shown.value = 'Yes')
    const of = (change: (r: FigmaNode) => void) => told(change, from).map((d) => [d.what, d.part])
    expect(of(spin)).toEqual([['state', 'Spinner']])
    expect(of((r) => {
      at(r, 'Button').componentProperties.State.value = 'Loading'
      spin(r)
    })).toEqual([['state', 'Button']])
  })

  test('another component, a new part with its words, and one that is gone', () => {
    expect(said((r) => Object.assign(at(r, 'Field'), { componentId: 'component:Select', name: 'Select' }))).toEqual([['component', 'Select', 'Field', 'Select']])
    expect(said((r) => at(r, 'Card').children.push(draw.frame('Security code', [440, 400, 200, 40], [draw.text('CVC', [440, 400, 40, 20]), draw.text('3 digits', [440, 420, 40, 20])])))).toEqual([['added', 'Security code', null, 'CVC · 3 digits']])
    expect(said((r) => at(r, 'Card').children.splice(1, 1))).toEqual([['removed', 'Field', '1234', null]])
  })

  test('colours, letters, sizes and places', () => {
    expect(said((r) => Object.assign(at(r, 'Lock').fills[0].color, { r: 1 }))).toEqual([['look', 'Lock', null, null]])
    expect(said((r) => Object.assign(at(r, 'Title').style, { fontWeight: 700 }))).toEqual([['look', 'Pay by card', null, null]])
    expect(said((r) => Object.assign(at(r, 'Lock').absoluteBoundingBox, { width: 40 }))).toEqual([['size', 'Lock', '16 × 16', '40 × 16']])
    expect(said((r) => Object.assign(r.absoluteBoundingBox, { width: 1440 }))).toEqual([['size', 'Pay', '375 × 667', '1440 × 667']])
    expect(said((r) => moveBy(at(r, 'Lock'), -200, 0))).toEqual([['place', 'Lock', null, null]])
    // what moved with the part it lies in is told once, for the part
    expect(said((r) => moveBy(at(r, 'Card'), 0, 80))).toEqual([['place', 'Card', null, null]])
  })

  test('small steps add up, since each is compared with what the source rests on', () => {
    const first = checkout()
    const step = structuredClone(first)
    moveBy(at(step, 'Lock'), 3, 0)
    const second = structuredClone(step)
    moveBy(at(second, 'Lock'), 3, 0)
    expect(frameDifferences(frameContentOf(step), frameContentOf(second))).toEqual([])
    expect(frameDifferences(frameContentOf(first), frameContentOf(second)).map((d) => d.what)).toEqual(['place'])
  })

  test('the most telling first', () => {
    const kinds = told((r) => {
      moveBy(at(r, 'Lock'), -200, 0)
      at(r, 'Card').children.push(draw.rectangle('New', [440, 420, 30, 30], '#ff0000'))
      at(r, 'Button').componentProperties.State.value = 'Disabled'
      at(r, 'Pay by card').characters = 'Pay'
    }).map((d) => d.what)
    expect(kinds).toEqual(['text', 'state', 'added', 'place'])
  })
})

describe('in words', () => {
  test('an outline of what a person reads', () => {
    const { text, cut } = frameOutline(frameContentOf(checkout()), 2000)
    expect(cut).toBe(false)
    expect(text).toBe(
      ['- "Pay by card"', '- Card', '  - "Card number"', '  - component Field (State: Default)', '    - "1234"', '  - "Valid until"', '- component Button (State: Enabled, Size: L)', '  - "Pay now"'].join('\n'),
    )
  })

  test('ends at the limit, and says that it was cut', () => {
    const { text, cut } = frameOutline(frameContentOf(checkout()), 60)
    expect([text.length <= 60, cut]).toEqual([true, true])
  })
})
