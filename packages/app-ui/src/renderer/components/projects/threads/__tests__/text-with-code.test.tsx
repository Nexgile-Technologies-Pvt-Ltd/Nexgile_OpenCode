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

  test('everything else stays as it was written', () => {
    expect(shown('two\nlines, **stars** and a cut `off')).toBe('two\nlines, **stars** and a cut `off')
    expect(shown('``')).toBe('``')
    expect(shown('')).toBe('')
  })
})
