/**
 * #1261: under a message of a shared workspace each person reads who reacted, and only their own
 * reaction is drawn as theirs.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { TooltipProvider } from '@nexgile/ui'
import type { MessageReaction } from '@nexgile/core/types'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { installAppHost, resetAppHostForTests } from '../../../host'
import { createConsoleLogger } from '../../../host/console'
import { createTestHost } from '../../../host/test'
import { ReactionBar } from '../Reactions'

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
const quiet = createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} })
const DORA = { id: 'user_dora', name: 'Dora Decker' }
const EMIL = { id: 'user_emil', name: 'Emil Ek' }

function chipOf(reactions: MessageReaction[], memberId: string | undefined): { label: string | undefined; pressed: string | undefined } {
  installAppHost({ ...createTestHost({ logger: quiet }), memberId })
  const html = renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <TooltipProvider><ReactionBar reactions={reactions} onToggle={() => {}} otherName="Agent" /></TooltipProvider>
    </I18nextProvider>,
  )
  resetAppHostForTests()
  return { label: /aria-label="([^"]* reacted [^"]*)"/.exec(html)?.[1], pressed: /aria-pressed="([^"]*)"/.exec(html)?.[1] }
}

describe('ReactionBar', () => {
  afterEach(() => resetAppHostForTests())

  test('names the person who reacted to everybody else, and says "You" only to that person', () => {
    const list: MessageReaction[] = [{ emoji: '🚀', by: 'person', person: DORA, at: 1 }]
    expect(chipOf(list, DORA.id)).toEqual({ label: 'You reacted with 🚀', pressed: 'true' })
    expect(chipOf(list, EMIL.id)).toEqual({ label: 'Dora Decker reacted with 🚀', pressed: 'false' })
  })

  test('names several people and the agent on one chip', () => {
    const list: MessageReaction[] = [{ emoji: '🚀', by: 'person', person: DORA, at: 1 }, { emoji: '🚀', by: 'agent', at: 2 }, { emoji: '🚀', by: 'person', person: EMIL, at: 3 }]
    expect(chipOf(list, EMIL.id)).toEqual({ label: 'You, Dora Decker, and Agent reacted with 🚀', pressed: 'true' })
  })

  test('on the desktop, where nobody is named, the person\'s is their own', () => {
    expect(chipOf([{ emoji: '🎉', by: 'person', at: 1 }, { emoji: '🎉', by: 'agent', at: 2 }], undefined)).toEqual({ label: 'You and Agent reacted with 🎉', pressed: 'true' })
  })
})
