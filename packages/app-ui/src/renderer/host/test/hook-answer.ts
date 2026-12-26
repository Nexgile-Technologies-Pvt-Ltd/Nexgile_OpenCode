import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

// `bun test` runs every file in one process: where a file loaded React's production build first, React DOM's
// development server renderer fails on it, so the renderer of the same build is used (host-consumers.test.tsx).
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

/** What a hook answers inside a component, for tests. */
export function answerOf<T>(hook: () => T): T {
  const answers: T[] = []
  const Probe = () => {
    answers.push(hook())
    return null
  }
  renderToStaticMarkup(React.createElement(Probe))
  return answers[0]!
}
