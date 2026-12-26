/** The approval of a spec's document: not of the empty template (dev172, #1120). */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { createWorkflowState } from '@nexgile/shared/specs/flows'
import { I18nextProvider } from 'react-i18next'
import { earsCount } from '../ears-count'
import { SpecWorkflowBar } from '../SpecWorkflowBar'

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
const html = (node: React.ReactElement) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>).replaceAll('&lt;', '<').replaceAll('&gt;', '>')
const nothing = () => {}
const bar = (unfinished: boolean) => html(
  <SpecWorkflowBar workflow={createWorkflowState('requirements-first')} docExists={() => true} docUnfinished={() => unfinished} onApprove={nothing} onReopen={nothing} />,
)
/** The Approve button of the page. */
const approve = (page: string) => page.match(/<button[^>]*>(?:(?!<\/button>).)*Approve(?:(?!<\/button>).)*<\/button>/)?.[0] ?? ''

describe('the approval of a document', () => {
  test('waits for the approval of what is written', () => {
    expect(bar(false)).toContain('Waiting for your approval of requirements.md')
    expect(approve(bar(false))).not.toBe('')
    expect(approve(bar(false))).not.toContain('disabled=""')
  })

  test('the empty template cannot be approved, and says why', () => {
    expect(bar(true)).not.toContain('Waiting for your approval')
    expect(approve(bar(true))).toContain('disabled=""')
    expect(approve(bar(true))).toContain('requirements.md is not written yet: blanks of the template are still in it')
  })
})

describe('the EARS check', () => {
  const doc = (...criteria: string[]) => `# X\n\n## Requirements\n\n### Requirement 1: Print\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`
  const written = 'WHEN a shift ends THEN THE printer SHALL print one line.'

  test('a blank of the template is not a criterion in EARS form', () => {
    expect(earsCount(doc(written, 'WHILE <state> THE <system> SHALL <response>.'))).toMatchObject({ total: 2, ears: 1, blanks: 1, issues: [] })
    expect(earsCount(doc(written, 'The printer prints.'))).toMatchObject({ total: 2, ears: 1, blanks: 0 })
    expect(earsCount(doc(written))).toMatchObject({ total: 1, ears: 1, blanks: 0, issues: [] })
  })
})
