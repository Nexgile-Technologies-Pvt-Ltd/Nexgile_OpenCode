/** The mark "Requirement changed" in a list, a table and on a card (QAL-1). */
import { expect, test } from 'bun:test'
import { render, textOf } from '../../__tests__/fixtures'
import { RewordedMark } from '../RewordedMark'

test('the mark says that a requirement changed, and its title which ones', () => {
  const one = render(<RewordedMark criteria={['1.1']} className="mark" />)
  expect([textOf(one), one.includes('title="Requirement 1.1 changed after the work began"')]).toEqual(['Requirement changed', true])
  const several = render(<RewordedMark criteria={['1.1', '2.3']} className="mark" />)
  expect([textOf(several), several.includes('title="Requirements 1.1, 2.3 changed after the work began"')]).toEqual(['Requirements changed', true])
})
