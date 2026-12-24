/** The side question beside a chat: on a narrow chat page it lies over the transcript instead of squeezing it. */
import { describe, expect, it } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { Provider } from 'jotai'
import { setupI18n } from '@nexgile/shared/i18n'
import { BtwPane } from '../BtwPane'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()

describe('BtwPane', () => {
  it('lies over the transcript of a narrow chat page, as wide as the page, with no edge to drag', () => {
    const html = renderToStaticMarkup(<Provider><BtwPane sessionId="s1" /></Provider>)
    const [pane, edge] = [...html.matchAll(/class="([^"]*)"/g)].map(m => m[1]!.split(/\s+/))
    expect(pane).toEqual(expect.arrayContaining(['@max-[719px]/chatpage:absolute', '@max-[719px]/chatpage:inset-0', '@max-[719px]/chatpage:w-full']))
    expect(edge).toContain('@max-[719px]/chatpage:hidden')
    // An inline width would win over the page's
    expect(html).not.toMatch(/style="[^"]*(^|[";\s])width:/)
  })
})
