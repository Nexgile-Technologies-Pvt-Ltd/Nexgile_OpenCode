/**
 * ACR-3: "How it was worked out" below an answer in a chat, put together as the app does it: what the host can do with answers stands around the whole app, the place where it
 * opens around one page. The button was gone once, because the one looked for the other from outside. What it opens is tried in apps/web/e2e/cowork-across.e2e.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { createStore, Provider } from 'jotai'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { type AnswerCard, makeAnswer } from '@nexgile/shared/databases/answer'
import { DataAnswerWorkedOutContext, TooltipProvider } from '@nexgile/ui'
import { DataAnswerCard } from '@nexgile/ui/data-answer'
import { workedOutAtom } from '../../../atoms/worked-out'
import { installAppHost, resetAppHostForTests } from '../../../host'
import { createConsoleLogger } from '../../../host/console'
import { createTestHost } from '../../../host/test'
import type { HostDatabases } from '../../../host/types'
import { DatabaseAnswers } from '../DatabaseAnswers'
import { WorkedOutPlace } from '../WorkedOutPlace'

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
const g = globalThis as unknown as { window?: unknown }
const originalWindow = g.window
afterEach(() => {
  resetAppHostForTests()
  if (originalWindow === undefined) delete g.window
  else g.window = originalWindow
})

const look = { question: 'What did they buy?', unit: 'EUR', period: '1 October to 2 January', dataUntil: 'today', why: null, valueColumn: null, labelColumn: null, seriesColumn: null }
const made = makeAnswer({
  look: look as unknown as Parameters<typeof makeAnswer>[0]['look'],
  asked: { id: 'aaaaaaaaaaaa', connection: 'Support and ERP', statement: 'select 1', at: '2026-12-31T08:00:00.000Z', tables: [], bytes: 1, usd: null, rows: { columns: [{ name: 'n', type: 'numeric' }], rows: [['5']] }, across: { id: 'q-1' } } as unknown as Parameters<typeof makeAnswer>[0]['asked'],
  checked: null,
  notes: [],
})
if ('problem' in made) throw new Error(made.problem)
const card: AnswerCard = made.card

function draw(isOffered: boolean | null, page: (answer: React.ReactNode) => React.ReactNode, store = createStore()): string {
  resetAppHostForTests()
  const host = createTestHost({ logger: createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} }) })
  g.window = { electronAPI: host.api }
  const databases = { useIsOffered: () => isOffered === true, useMapEntry: () => null, AnswerActions: () => null, KeptPage: () => null } as unknown as HostDatabases
  installAppHost({ ...host, ...(isOffered !== null && { databases }) })
  return renderToStaticMarkup(
    <Provider store={store}><I18nextProvider i18n={i18n}><TooltipProvider><DatabaseAnswers>{page(<DataAnswerCard card={card} />)}</DatabaseAnswers></TooltipProvider></I18nextProvider></Provider>,
  )
}
const inChat = (answer: React.ReactNode) => <WorkedOutPlace dockId="chat-1">{answer}</WorkedOutPlace>

describe('How it was worked out, below an answer', () => {
  test('has its button in a chat, and none where nothing beside the page could show it', () => {
    expect(draw(true, inChat)).toContain('data-worked-out-of="q-1"')
    expect(draw(true, (answer) => answer)).not.toContain('data-worked-out-of')
  })

  test('has none for somebody who has no database to ask, and none in the desktop app', () => {
    expect([draw(false, inChat), draw(null, inChat)].map((html) => [html.includes('data-answer'), html.includes('data-worked-out-of')])).toEqual([[true, false], [true, false]])
  })

  test('opens beside its own chat, after what stood there made room', () => {
    const store = createStore()
    const done: string[] = []
    function Press() {
      const worked = React.useContext(DataAnswerWorkedOutContext)
      worked!.show('q-1')
      return null
    }
    draw(true, () => <WorkedOutPlace dockId="project-1"><WorkedOutPlace dockId="chat-1" onOpen={() => done.push(JSON.stringify(store.get(workedOutAtom)))}><Press /></WorkedOutPlace></WorkedOutPlace>, store)
    expect(done).toEqual(['{}'])
    expect(store.get(workedOutAtom)).toEqual({ 'chat-1': { id: 'q-1', turn: 1 } })
  })
})
