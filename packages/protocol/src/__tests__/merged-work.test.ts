import { describe, expect, test } from 'bun:test'
import { requestNumberIn } from '../merged-work'

describe('the number of the pull request in a commit\'s text (PAS-1)', () => {
  test('as each host writes it', () => {
    expect(requestNumberIn('Merge pull request #12 from acme/basket\n\nBasket')).toBe(12)
    expect(requestNumberIn('Basket with a sum (#7)\n\n* wip')).toBe(7)
    expect(requestNumberIn("Merge branch 'mail' into 'main'\n\nSend a mail\n\nSee merge request acme/shop!31")).toBe(31)
    expect(requestNumberIn('Merged PR 41: Search by colour')).toBe(41)
    expect(requestNumberIn('Merged in feature/ship (pull request #5)\n\nShip abroad')).toBe(5)
    expect(requestNumberIn('Ship abroad (pull request #6)')).toBe(6)
    expect(requestNumberIn('Pull request #8: Ship abroad\n\nMerge in SHOP/web from ship to main')).toBe(8)
  })

  test('none where a number stands for something else', () => {
    for (const text of ['', 'fix', 'Fixes #12', 'See (#12) for more', 'Raise the limit to 500', "Merge branch 'main'", 'Text\n\nMerge pull request #12 from x']) expect(requestNumberIn(text)).toBeNull()
  })
})
