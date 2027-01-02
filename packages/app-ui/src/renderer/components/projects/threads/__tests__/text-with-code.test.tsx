/** What a thread's report or a suggested thread says on its card: words in backticks are code, the rest stays as written. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { TextWithCode } from '../TextWithCode'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

/** The markup without the attributes of the code elements. */
const shown = (text: string) => renderToStaticMarkup(<TextWithCode text={text} />).replace(/<code[^>]*>/g, '<code>')

describe('TextWithCode', () => {
  test('words in backticks are code', () => {
    expect(shown('PR #3 is merged into `main` (merge commit `54e91039`).')).toBe('PR #3 is merged into <code>main</code> (merge commit <code>54e91039</code>).')
    expect(shown('`<b>`')).toBe('<code>&lt;b&gt;</code>')
  })

  test('a second pair of backticks holds code that has some of its own, as in Markdown', () => {
    expect(shown('Tried `` echo `date` `` twice, then `date`.')).toBe('Tried <code>echo `date`</code> twice, then <code>date</code>.')
    expect(shown('`` ` ``')).toBe('<code>`</code>')
    expect(shown('Empty `` and `` again')).toBe('Empty <code>and</code> again')
  })

  test('words between two stars are bold and a list has dots: a thread\'s last message can be its report', () => {
    expect(shown('Committed as:\n\n- **Hash:** `9663d4c`\n- **Files:** two')).toBe('Committed as:\n\n• <strong class="font-semibold">Hash:</strong> <code>9663d4c</code>\n• <strong class="font-semibold">Files:</strong> two')
    expect(shown('**Run `make` first**, then go.')).toBe('<strong class="font-semibold">Run <code>make</code> first</strong>, then go.')
  })

  test('a link is shown as its words, not as Markdown', () => {
    expect(shown('Done on `main`, with PR [#5](https://git.example.test/acme/shop/pull/5) open.')).toBe('Done on <code>main</code>, with PR #5 open.')
    expect(shown('[`a.ts`](http://localhost:3000/a) and **[PR](https://x.test/1)**')).toBe('<code>a.ts</code> and <strong class="font-semibold">PR</strong>')
    expect(shown('list[0](x) and [a](javascript:alert(1))')).toBe('list[0](x) and [a](javascript:alert(1))')
  })

  test('everything else stays as it was written', () => {
    expect(shown('two\nlines, *one star* and a cut `off')).toBe('two\nlines, *one star* and a cut `off')
    expect(shown('src/**/api/** and **/*.ts, 2 ** 3 ** 4, `a` - b')).toBe('src/**/api/** and **/*.ts, 2 ** 3 ** 4, <code>a</code> - b')
    expect(shown('``')).toBe('``')
    expect(shown('')).toBe('')
  })
})
