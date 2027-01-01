import { describe, expect, it } from 'bun:test'
import { readOnce } from '../kept-readings.ts'

describe('readOnce', () => {
  const counting = (options?: Parameters<typeof readOnce>[1]) => {
    const asked: string[] = []
    return { asked, read: readOnce((text) => (asked.push(text), { length: text.length }), options) }
  }

  it('reads each text once, however often it is asked for, and an empty one too', () => {
    const { asked, read } = counting()
    // the same words from another place, as they come from the database
    for (const text of ['abc', ['a', 'bc'].join(''), '', '', 'abd']) expect(read(text)).toEqual({ length: text.length })
    expect(asked).toEqual(['abc', '', 'abd'])
  })

  it('throws out the text that nobody asked for the longest, when there is no more room', () => {
    const { asked, read } = counting({ chars: 6 })
    read('aaa')
    read('bbb')
    read('aaa')
    read('ccc')
    expect(asked).toEqual(['aaa', 'bbb', 'ccc'])
    read('aaa')
    read('bbb')
    expect(asked).toEqual(['aaa', 'bbb', 'ccc', 'bbb'])
  })

  it('does not keep a very long text, and what cannot be read is tried again', () => {
    const { asked, read } = counting({ longest: 3 })
    read('aaaa')
    read('aaaa')
    expect(asked).toEqual(['aaaa', 'aaaa'])
    let tries = 0
    const failing = readOnce(() => {
      if (++tries === 1) throw new Error('not now')
      return tries
    })
    expect(() => failing('a')).toThrow('not now')
    expect(failing('a')).toBe(2)
    expect(failing('a')).toBe(2)
  })
})
