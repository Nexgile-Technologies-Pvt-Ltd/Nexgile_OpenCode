import { expect, test } from 'bun:test'
import { withoutUnused } from '../../scripts/unused-tokens.ts'

test('a token that nothing names goes, and with it the ones that only it has named', () => {
  const css = ':root{--ink:#111;--pale:#eee;--card:var(--paper);--paper:#fff;--tw-ring:0;--last:1px}.a{color:var(--ink)}.b{border:var( --pale ,1px)}'
  expect(withoutUnused(css, [])).toBe(':root{--ink:#111;--pale:#eee;--tw-ring:0;}.a{color:var(--ink)}.b{border:var( --pale ,1px)}')
})

test('one that the code names stays, also where it puts the end of the name there only when it runs', () => {
  const css = ':root{--took-run:red;--took-wait:blue;--height:2px;--other:3px}'
  expect(withoutUnused(css, ['color:`var(--took-${kind})`', 'style.getPropertyValue("--height")'])).toBe(':root{--took-run:red;--took-wait:blue;--height:2px;}')
})
