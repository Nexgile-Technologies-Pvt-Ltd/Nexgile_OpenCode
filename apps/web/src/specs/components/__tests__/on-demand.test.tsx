/** Code that a page does without at first (`../on-demand.tsx`): asked for once, tried again after a failure, not fetched ahead on a slow line. */
import { describe, expect, test } from 'bun:test'
import { isSlowLine, OnItsWay, partCode } from '../on-demand'
import { en, render, textOf } from '../../__tests__/fixtures'

const gone = () => new TypeError('Failed to fetch dynamically imported module: https://app.example.test/assets/Part-1.js')

describe('partCode', () => {
  test('two who ask at the same time are one request, and afterwards it is there', async () => {
    let asked = 0
    const part = partCode(async () => ({ is: ++asked }))
    expect(part.there).toBeNull()
    expect(await Promise.all([part.fetch(), part.fetch()])).toEqual([{ is: 1 }, { is: 1 }])
    expect(part.there).toEqual({ is: 1 })
    expect(await part.fetch()).toEqual({ is: 1 })
    expect(asked).toBe(1)
  })

  test('one that did not arrive is asked for again', async () => {
    let asked = 0
    const part = partCode(async () => {
      if (++asked === 1) throw gone()
      return 'the part'
    })
    await expect(part.fetch()).rejects.toThrow('dynamically imported module')
    expect(part.there).toBeNull()
    expect(await part.fetch()).toBe('the part')
    expect(asked).toBe(2)
  })
})

test('a slow line is what the browser says is one, or where somebody saves data', () => {
  expect([undefined, {}, { effectiveType: '4g' }, { effectiveType: '4g', saveData: false }].map((line) => isSlowLine(line ?? {}))).toEqual([false, false, false, false])
  expect([{ effectiveType: '3g' }, { effectiveType: '2g' }, { effectiveType: 'slow-2g' }, { effectiveType: '4g', saveData: true }].map((line) => isSlowLine(line))).toEqual([true, true, true, true])
})

describe('what stands there until then', () => {
  const again = async () => {}
  const shown = (problem: 'offline' | 'newBuild' | null) => render(<OnItsWay part={{ problem, again }} />)

  test('rows that say Loading', () => {
    expect(textOf(shown(null))).toContain(en('specs.project.loading'))
  })
  test('without a network: so, and Try again', () => {
    const text = textOf(shown('offline'))
    expect(text).toContain(en('specs.project.errors.offline'))
    expect(text).toContain(en('specs.project.retry'))
    expect(text).not.toContain(en('web.shell.crash.reload'))
  })
  test('after a release, which took the file away: so, and Reload; another try would not help', () => {
    const text = textOf(shown('newBuild'))
    expect(text).toContain(en('specs.project.errors.newBuild'))
    expect(text).toContain(en('web.shell.crash.reload'))
    expect(text).not.toContain(en('specs.project.retry'))
  })
})
