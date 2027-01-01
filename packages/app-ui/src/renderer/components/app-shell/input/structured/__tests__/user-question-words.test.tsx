/** A question of the agent shows the names it writes in backticks as code, in the box and once it is answered. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { AnsweredQuestionCard } from '../../../../../../../../ui/src/components/chat/turn/AnsweredQuestionCard'
import type { UserQuestionRequest as Request } from '@nexgile/shared/protocol'
import { UserQuestionRequest } from '../UserQuestionRequest'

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

const shown = (node: React.ReactElement) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>).replace(/<code[^>]*>/g, '<code>')
const box = (request: Request) => shown(<UserQuestionRequest request={request} onResponse={() => {}} />)

describe('the words of a question', () => {
  test('a question with suggested answers', () => {
    const html = box({ kind: 'followup', requestId: 'r', sessionId: 's', question: 'May I open the pull request from `mira/loans` into `main`?', suggestions: [{ answer: 'Yes, into `main`' }], approval: true })
    expect(html).toContain('from <code>mira/loans</code> into <code>main</code>?')
    expect(html).toContain('Yes, into <code>main</code>')
    expect(html).not.toContain('`')
  })

  test('a word with several meanings: the question is the app\'s own, and each answer says what it is', () => {
    const suggestions = ['north', 'south'].map((one) => ({ answer: `Turnover: Of the ${one}.`, title: 'Turnover', about: `Of the ${one}.` }))
    const html = box({ kind: 'followup', requestId: 'r', sessionId: 's', question: '"turnover" means several things in the company map.', word: 'turnover<b>', suggestions })
    expect(html).toContain('What do you mean by “turnover&lt;b&gt;”?')
    expect(html).toContain('your choice is kept')
    expect(html).not.toContain('several things in the company map. Which')
    expect([...html.matchAll(/Of the (north|south)\./g)].map(([, one]) => one)).toEqual(['north', 'south'])
    // any other question is as it was
    const other = box({ kind: 'followup', requestId: 'r', sessionId: 's', question: 'Which one?', suggestions })
    expect(other).toContain('Which one?')
    expect(other).not.toContain('your choice is kept')
  })

  test('questions with options, and markup in them stays text', () => {
    const html = box({ kind: 'questions', requestId: 'r', sessionId: 's', questions: [{ header: '', question: 'Where does `<b>` go?', options: [{ label: 'In `a.ts`', description: 'Next to `b`' }] }] })
    expect(html).toContain('Where does <code>&lt;b&gt;</code> go?')
    expect(html).toContain('In <code>a.ts</code>')
    expect(html).toContain('Next to <code>b</code>')
  })

  test('the question and its answer in the chat', () => {
    const html = shown(<AnsweredQuestionCard entries={[{ question: 'Into `main`?', answer: 'Yes, `main`' }]} />)
    expect(html).toContain('Into <code>main</code>?')
    expect(html).toContain('Yes, <code>main</code>')
  })
})
