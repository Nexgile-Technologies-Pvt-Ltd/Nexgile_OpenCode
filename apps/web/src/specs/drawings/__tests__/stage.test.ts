import { describe, expect, test } from 'bun:test'
import { DRAWING_SANDBOX, scaleOf } from '../DrawingStage'
import { DRAWING_SIZES, SLIDE } from '../sizes'

const room = (width: number, window: number, height = 0) => ({ width, height, window })

describe('how large a drawing is drawn (KNW-5)', () => {
  test('a phone beside its criteria is seen whole in the window, and its words stay readable', () => {
    const phone = scaleOf(DRAWING_SIZES.phone, room(520, 900), false, 'clickable')
    expect(phone * DRAWING_SIZES.phone.height).toBeLessThanOrEqual(900 - 200)
    expect(phone).toBeGreaterThanOrEqual(0.75)
    expect(scaleOf(DRAWING_SIZES.phone, room(520, 600), false, 'clickable')).toBe(0.75)
    expect(scaleOf(DRAWING_SIZES.phone, room(520, 1400), false, 'clickable')).toBe(1)
  })

  test('on a phone the drawing takes the width, however high the window is', () => {
    expect(scaleOf(DRAWING_SIZES.phone, room(358, 700), false, 'clickable')).toBeCloseTo(342 / 390, 5)
    expect(scaleOf(DRAWING_SIZES.phone, room(288, 500), false, 'clickable')).toBeCloseTo(272 / 390, 5)
  })

  test('where a little less than the width shows it whole, it is that: 1440 x 900 with the text of a page beside it', () => {
    const phone = scaleOf(DRAWING_SIZES.phone, room(376, 900), false, 'clickable')
    expect(phone).toBeCloseTo(692 / 780, 5)
    // the bar at the side comes and goes with the height: the drawing stays as large as it is
    expect(scaleOf(DRAWING_SIZES.phone, room(366, 900), false, 'clickable')).toBe(phone)
    // more than a little: the width
    expect(scaleOf(DRAWING_SIZES.phone, room(376, 850), false, 'clickable')).toBeCloseTo(360 / 390, 5)
  })

  test('a tablet and a computer are as wide as there is room', () => {
    expect(scaleOf(DRAWING_SIZES.tablet, room(516, 900), false, 'clickable')).toBeCloseTo(500 / DRAWING_SIZES.tablet.width, 5)
    expect(scaleOf(DRAWING_SIZES.computer, room(516, 900), false, 'clickable')).toBeCloseTo(500 / DRAWING_SIZES.computer.width, 5)
    expect(scaleOf(SLIDE, room(516, 900), false, 'slides')).toBeCloseTo(516 / SLIDE.width, 5)
  })

  test('full screen, slides fill the screen and a clickable design is never larger than it is', () => {
    expect(scaleOf(SLIDE, room(SLIDE.width * 2, 0, SLIDE.height * 2), true, 'slides')).toBe(2)
    expect(scaleOf(DRAWING_SIZES.phone, room(2000, 1200, 1100), true, 'clickable')).toBe(1)
    expect(scaleOf(DRAWING_SIZES.phone, room(2000, 700, 616), true, 'clickable')).toBeCloseTo(600 / 780, 5)
  })

  test('before it is measured, and without room, it is drawn as it is', () => {
    expect(scaleOf(SLIDE, null, false, 'slides')).toBe(1)
    expect(scaleOf(SLIDE, room(0, 900), false, 'slides')).toBe(1)
  })
})

test('the frame of a drawing may run scripts and nothing that leads out of it', () => {
  // an origin of ours, a window, a message box, a download or the page around it: e2e/specs/specs-clickable-design.e2e.ts tries each
  expect(DRAWING_SANDBOX.split(' ').sort()).toEqual(['allow-forms', 'allow-scripts'])
})
