import { describe, expect, test } from 'bun:test'
import { doesNotOpen } from '../damaged-picture'

const file = (type: string) => new File(['x'], 'whiteboard', { type })
const fails = (name: string) => () => Promise.reject(new DOMException('no', name))

describe('a picture that was chosen', () => {
  test('one that the browser cannot draw is damaged; one that it draws is not, and it is let go', async () => {
    let closed = 0
    expect(await doesNotOpen(file('image/jpeg'), fails('InvalidStateError'))).toBe(true)
    expect(await doesNotOpen(file('image/png'), fails('EncodingError'))).toBe(true)
    expect(await doesNotOpen(file('image/png'), async () => ({ close: () => void closed++ }))).toBe(false)
    expect(closed).toBe(1)
  })
  test('nothing is said of what cannot be judged: too little memory, another kind of file, a browser without the function', async () => {
    expect(await doesNotOpen(file('image/png'), fails('QuotaExceededError'))).toBe(false)
    expect(await doesNotOpen(file('image/png'), () => Promise.reject(new Error('no')))).toBe(false)
    expect(await doesNotOpen(file('application/pdf'), fails('InvalidStateError'))).toBe(false)
    expect(await doesNotOpen(file('image/tiff'), fails('InvalidStateError'))).toBe(false)
    expect(await doesNotOpen(file('image/png'), undefined)).toBe(false)
  })
})
