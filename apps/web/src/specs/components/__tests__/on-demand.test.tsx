/** Code that a page does without at first (`../on-demand.tsx`): asked for once, tried again after a failure. */
import { describe, expect, test } from 'bun:test'
import { OnItsWay, partCode } from '../on-demand'
import { en, render, textOf } from '../../__tests__/fixtures'

const gone = () => new TypeError('Failed to fetch dynamically imported module: https://app.example.test/assets/Part-1.js')

describe('partCode', () => {
  test('two who ask at the same time are one request, and afterwards it is there', async () => {
    let asked = 0
    const part = partCode(async () => ({ is: ++asked }))
    expect(part.there).toBeNull()
    expect(await Promise.all([part.load(), part.load()])).toEqual([{ is: 1 }, { is: 1 }])
    expect(part.there).toEqual({ is: 1 })
    expect(await part.load()).toEqual({ is: 1 })
    expect(asked).toBe(1)
  })

  test('one that did not arrive, also when asked for again at once, can be asked for later', async () => {
    let asked = 0
    const part = partCode(async () => {
      if (++asked <= 3) throw gone()
      return 'the part'
    })
    await expect(part.load()).rejects.toThrow('dynamically imported module')
    expect(asked).toBe(3)
    expect(part.there).toBeNull()
    expect(await part.load()).toBe('the part')
    expect(asked).toBe(4)
  })
})

describe('what stands there until then', () => {
  const again = async () => {}
  const shown = (problem: 'offline' | 'newBuild' | 'notLoaded' | null) => render(<OnItsWay part={{ problem, again }} />)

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
  test('where the site answers and the file still does not arrive (Safari keeps a failure): so, and Reload, without a word about an update', () => {
    const text = textOf(shown('notLoaded'))
    expect(text).toContain(en('specs.project.errors.partNotLoaded'))
    expect(text).toContain(en('web.shell.crash.reload'))
    expect(text).not.toContain(en('specs.project.errors.newBuild'))
    expect(text).not.toContain(en('specs.project.retry'))
  })
})
